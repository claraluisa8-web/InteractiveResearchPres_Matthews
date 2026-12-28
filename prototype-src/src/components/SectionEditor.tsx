import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { sectionExtensions, type LineInfo } from '../lib/cmSection';
import { copy, t } from '../lib/copy';
import { useEscape } from '../lib/escape';
import { scheduleRecheck } from '../lib/flow';
import { log } from '../lib/log';
import {
  ISSUE_SECTION_IDS, applyFix, changedLines, diffLines, issueById, originalFile, safeRange, sectionById, specChanges, specRows, specText, topSections, type SectionRole,
} from '../lib/sections';
import { firstOf, useScenario } from '../lib/store';
import type { Collaborator, IssueState } from '../lib/types';
import { CodeEditor } from './CodeEditor';
import { Icon } from './Icon';
import { Orb } from './Orb';
import { SaveButton } from './SaveButton';
import { issueOpen, lineIds, walkOrder } from './SectionsPanel';
import { UrgencyProgress, remainingOverview } from './UrgencyProgress';

const ed = copy.editor;
const SPEC = 'recurring-investments.yaml';
const CODE_SIZE = { font: 13, line: 23 };

/** "{builder} and {reviewer}" with the Codicon instead of the glyph (scenario.json $description). */
// The copy marks a line between two people with the arrow-both glyph; it's drawn as the Codicon, never as text.
const LINK_MARK = '\u2194';
function WithLinkIcon({ text }: { text: string }) {
  const parts = text.split(LINK_MARK);
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>
          {i > 0 && <Icon name="arrow-both" size={14} label="and" />}
          {p}
        </Fragment>
      ))}
    </>
  );
}

/** Frame 07: just one section's code, with the agents' positions beside it. */
export function SectionEditor({ onToast }: { onToast: (message: string) => void }) {
  const editor = useScenario((s) => s.editor)!;
  const collaborators = useScenario((s) => s.collaborators);
  const sections = useScenario((s) => s.sections);
  const issues = useScenario((s) => s.issues);
  const files = useScenario((s) => s.files);
  const drafts = useScenario((s) => s.fileDrafts);
  const cardNotes = useScenario((s) => s.cardNotes);
  const st = useScenario.getState;
  const closeEditor = useScenario((s) => s.closeEditor);
  const openSection = useScenario((s) => s.openSection);
  const setEditorMode = useScenario((s) => s.setEditorMode);
  const setEditorTab = useScenario((s) => s.setEditorTab);
  const setFileDraft = useScenario((s) => s.setFileDraft);
  const verifySection = useScenario((s) => s.verifySection);
  const verifyMany = useScenario((s) => s.verifyMany);
  const acceptFix = useScenario((s) => s.acceptFix);
  const rejectIssue = useScenario((s) => s.rejectIssue);
  const approveSpecChange = useScenario((s) => s.approveSpecChange);
  const setCardNote = useScenario((s) => s.setCardNote);
  const ref = useRef<HTMLDivElement>(null);
  // After Save the button reads "Saved" with a check until the next edit (or another section).
  const [justSaved, setJustSaved] = useState(false);
  useEffect(() => setJustSaved(false), [editor.section, editor.tab]);

  const def = sectionById(editor.section);
  const builder = firstOf(collaborators, 'builder');
  const reviewer = firstOf(collaborators, 'reviewer');
  const names = { builder: builder?.name ?? copy.roles.builder.defaultName, reviewer: reviewer?.name ?? copy.roles.reviewer.defaultName };
  const issue = def.issue ? issues[def.issue] : undefined;
  const issueData = def.issue ? issueById(def.issue) : undefined;
  const open = issueOpen(issue);
  const verified = sections[def.id]?.status === 'verified';
  // The proposed spec change is a preview of the spec, so its tab shows as the open one (and Save is hidden).
  const tab = editor.mode === 'spec' ? SPEC : editor.tab;
  // "Show line" from the teammate's comment opens the merged-ready code read-only.
  const isSpec = tab === SPEC;
  const locked = isSpec || !!editor.readOnly;
  const saved = files[tab] ?? '';
  const current = drafts[tab] ?? saved;
  const dirty = !isSpec && drafts[tab] !== undefined && drafts[tab] !== saved;
  // Classmate feedback: a saved edit of your own unlocks Verify, even if the reviewer still flags it.
  // Verifying then records that you verified over the finding.
  const anyDirty = Object.entries(drafts).some(([f, d]) => d !== undefined && d !== files[f]);
  const override = !!def.issue && open && issue?.status === 'open' && (!!issue.note || !!sections[def.id]?.editedByYou) && !anyDirty;
  const canVerify = !verified && (!def.issue || !open || override);
  const original = useMemo(() => originalFile(tab, builder?.name ?? 'Builder'), [tab, builder?.name]);
  const fixCount = Object.values(issues).filter((i) => i.how === 'accepted').length;
  const changes = specChanges(issues);

  // Esc closes the topmost layer: the diff or reject confirm first, then the editor.
  useEscape(() => (editor.mode !== 'edit' ? setEditorMode('edit') : close()));
  useEffect(() => {
    // Keyboard path (feedback round 2): an open issue starts in the code, where the work is. Any other
    // section starts on Verify section (or Next section once verified), so Enter moves things along.
    const s = useScenario.getState();
    const d = sectionById(s.editor?.section ?? def.id);
    const i = d.issue ? s.issues[d.issue] : undefined;
    const needsCode = !!i && i.status !== 'resolved' && i.status !== 'rejected';
    const verifiedNow = s.sections[d.id]?.status === 'verified';
    const target = needsCode ? '.cm-content' : verifiedNow ? '[data-next]' : '[data-verify]';
    // A beat later: switching files remounts CodeMirror, and its content isn't focusable until then.
    // Without a Next section (the last one), focus stays on Verify.
    const id = window.setTimeout(() => (ref.current?.querySelector<HTMLElement>(target) ?? ref.current?.querySelector<HTMLElement>('[data-verify]'))?.focus(), 30);
    return () => window.clearTimeout(id);
  }, [def.id]);
  useEffect(() => {
    if (editor.mode === 'reject') ref.current?.querySelector<HTMLElement>('[data-reject-cancel]')?.focus();
    // Changing the contract is a bigger step than a fix, so Enter alone never approves it.
    if (editor.mode === 'spec') ref.current?.querySelector<HTMLElement>('[data-diff-cancel]')?.focus();
    if (editor.mode === 'diff') ref.current?.querySelector<HTMLElement>('[data-diff-apply]')?.focus();
  }, [editor.mode]);

  function close() {
    closeEditor();
    document.querySelector<HTMLElement>('.sections-panel .section-row')?.focus();
  }

  const save = () => {
    if (isSpec) return;
    setJustSaved(true);
    // P1/P5: only this section's own issue goes back to the agents, and nothing once it's verified.
    // (A save after Verify used to send the other issue in the same file to recheck, and log it.)
    const scope = def.issue && !verified ? [def.issue] : [];
    const waiting = st().saveSectionFile(tab, scope);
    if (waiting.length) {
      onToast(t(ed.afterSaveToast, names));
      scheduleRecheck(waiting, def.id);
    } else {
      log('save', { file: tab, section: def.id, resolved: null });
      onToast(t(ed.savedToast));
    }
  };

  // ---- Prev / next and Next section ------------------------------------------------
  const order = walkOrder(collaborators, issues);
  const anyOpenIssue = ISSUE_SECTION_IDS.some((id) => issueOpen(issues[sectionById(id).issue!]));
  const arrowList = anyOpenIssue ? ISSUE_SECTION_IDS : order.map((u) => u.id);
  const go = (delta: number) => {
    const i = arrowList.indexOf(def.id);
    const next = arrowList[(i + delta + arrowList.length) % arrowList.length] ?? arrowList[0];
    if (next) openSection(next);
  };
  // Feedback round 6: no Next section when nothing else is left to verify, and a progress bar.
  const remaining = order.filter((u) => u.id !== def.id && sections[u.id]?.status !== 'verified');
  const hasNext = remaining.length > 0;
  const openIssues = ISSUE_SECTION_IDS.filter((id) => issueOpen(issues[sectionById(id).issue!])).length;
  // The words count sections like the status pill and sections panel; the bar also moves per subsection.
  const tops = topSections(collaborators);
  const topDone = tops.filter((x) => sections[x.id]?.status === 'verified').length;
  const progressText = !hasNext && !verified
    ? t(ed.progressLast)
    : openIssues === 0 ? t(ed.progressText, { verified: topDone, total: tops.length })
      : t(openIssues === 1 ? ed.progressIssuesOne : ed.progressIssues, { verified: topDone, total: tops.length, issues: openIssues });
  // Round 8: once the errors are verified, the overview-only sections can be verified together.
  const bulk = remainingOverview(collaborators, sections, issues);
  const verifyRest = () => {
    log('click', { target: 'verifyRemaining', n: bulk.length });
    verifyMany(bulk.map((b) => b.id));
    onToast(t(ed.verifyRemainingToast, { n: bulk.length }));
  };
  const nextSection = () => {
    const next = order.find((u) => u.id !== def.id && sections[u.id]?.status !== 'verified');
    if (next) openSection(next.id);
    else {
      close();
      onToast(t(ed.allVerifiedToast));
    }
  };

  // ---- Code decorations --------------------------------------------------------------
  const ext = useMemo(() => {
    if (isSpec) return null;
    const annotate = (text: string) => {
      const map = new Map<number, LineInfo>();
      const lines = text.split('\n');
      const r = def.files.length > 1 || ['contractTests', 'changelog'].includes(def.id)
        ? { start: 1, end: lines.length - (lines[lines.length - 1] === '' ? 1 : 0) }
        : safeRange(def.id, text);
      const mine = changedLines(original, text);
      const unsaved = changedLines(saved, text);
      const yoursAlways = def.wrote.includes('you');
      for (let n = r.start; n <= r.end; n++) {
        map.set(n, { inSection: true, author: yoursAlways || mine.has(n) ? 'you' : 'builder' });
      }
      map.set(r.start, { ...map.get(r.start), marker: t(ed.sectionMarker, { SECTION: def.label.toUpperCase(), start: r.start, end: r.end }) });
      // Flagged rows and notes for this section's open issue.
      if (issueData && open) {
        const scope = safeRange('createPlan', text);
        let flagged = 0;
        for (let n = scope.start; n <= scope.end; n++) {
          const line = lines[n - 1] ?? '';
          if (issueData.flaggedLines.some((f) => line.includes(f.trim()))) { map.set(n, { ...map.get(n), issue: true }); flagged++; }
          for (const [key, note] of Object.entries((issueData as { lineNotes?: Record<string, string> }).lineNotes ?? {})) {
            if (line.includes(key)) map.set(n, { ...map.get(n), note: t(note, names), noteKind: note.startsWith('{reviewer}') ? 'issue' : 'plain' });
          }
        }
        // P3 testing: an edit can remove the flagged lines while the issue is still open. Keep it red
        // until the recheck passes, so the code never looks fixed when it isn't.
        if (flagged === 0) {
          const n = r.start;
          map.set(n, { ...map.get(n), issue: true, note: t((ed.notStillMet as Record<string, { text: string }>)[String(issueData.id)]), noteKind: 'issue' });
        }
      }
      // An accepted fix stays highlighted until the section is verified (feedback round 3).
      if (issueData && issue?.how === 'accepted' && !verified && issue.fixLines) {
        let noted = false;
        for (const { line: n, text } of issue.fixLines) {
          // Only while the line is still the fix's own text (an edit afterwards drops the highlight).
          if (lines[n - 1] !== text) continue;
          map.set(n, { ...map.get(n), fix: true, ...(noted ? {} : { note: t(ed.fixAppliedNote, names), noteKind: 'fix' as const }) });
          noted = true;
        }
      }
      const firstUnsaved = [...unsaved].sort((a, b) => a - b)[0];
      if (firstUnsaved) map.set(firstUnsaved, { ...map.get(firstUnsaved), note: t(ed.yourLineNote), noteKind: 'you' });
      return map;
    };
    return sectionExtensions(annotate);
    // Recompute when the section, its issue state, the saved text or the names change.
  }, [isSpec, def.id, open, saved, original, names.builder, names.reviewer, verified, issue?.how]); // eslint-disable-line react-hooks/exhaustive-deps

  const scrollLine = isSpec
    ? specRows(changes).find((r) => r.orig >= (issueData?.specExcerpt.lines[0] ?? def.specLines?.[0] ?? 1))?.n ?? 1
    : def.files.length > 1 ? 1 : safeRange(def.id, current).start;

  // ---- Header --------------------------------------------------------------------------
  const nIssue = def.issue ? ISSUE_SECTION_IDS.indexOf(def.id) + 1 : 0;
  const lineNames = lineIds(def, collaborators).map((id) => (id === 'you' ? copy.people.you.displayName : collaborators.find((c) => c.id === id)?.name ?? ''));
  const crumb = def.issue
    ? t(ed.breadcrumb, { ...names, section: def.label, n: nIssue, total: ISSUE_SECTION_IDS.length })
    : [lineNames.join(` ${LINK_MARK} `), def.parent ? sectionById(def.parent).label : null, def.label].filter(Boolean).join('  ·  ');
  const writtenBy = changedLines(original, current).size > 0 ? t(ed.meta, names) : t(ed.meta, names).split('·')[0].trim();
  const tabs = [...def.files, SPEC];

  const help = verified
    ? t(ed.verifyHelpVerified)
    : !def.issue ? t(ed.verifyHelpOpen)
      : issue?.status === 'savedAwaitingAgents' ? t(ed.rechecking)
        : override ? t(ed.verifyHelpOverride, names)
        : open ? ed.verifyHelpLocked
          : issue?.status === 'rejected' ? t(ed.afterResolve.reviewerRejected)
            : issue?.how === 'accepted' ? t(ed.fixAppliedHelp, names)
            : issue?.how === 'overridden' ? t(ed.verifyHelpVerified)
            : t(ed.agentsAgree, names);

  return (
    <div className="scrim scrim--editor">
      <div ref={ref} className="popup section-editor" role="dialog" aria-modal="true" aria-labelledby="section-editor-title">
        <header className="section-editor__top">
          {def.issue && open && <span className="issue-dot" aria-hidden="true" />}
          <h2 id="section-editor-title" className="section-editor__title">{issueData && open ? issueData.title : def.label}</h2>
          <span className="section-editor__sep" aria-hidden="true">·</span>
          <p className="section-editor__crumb"><WithLinkIcon text={crumb} /></p>
          <div className="section-editor__nav">
            <button type="button" className="pmr-glass nav-button" aria-label={t(ed.prev)} data-tip={t(ed.prev)} onClick={() => go(-1)}>
              <Icon name="arrow-left" />
            </button>
            <button type="button" className="pmr-glass nav-button" aria-label={t(ed.nextIssue)} data-tip={t(ed.nextIssue)} onClick={() => go(1)}>
              <Icon name="arrow-right" />
            </button>
            <button type="button" className="icon-button" aria-label={t(ed.close)} data-tip={t(ed.close)} onClick={close}>
              <Icon name="close" />
            </button>
          </div>
        </header>

        <div className="section-editor__left">
          <div className="section-editor__progress">
            <p className="section-editor__progress-text">
              <span className="pmr-label">{t(ed.progressLabel)}</span>
              <span aria-live="polite">{progressText}</span>
            </p>
            <UrgencyProgress label={t(ed.progressText, { verified: topDone, total: tops.length })} />
          </div>
          {/* The cards scroll; progress above and Verify below stay put. */}
          <div className="section-editor__cards">
          {issueData && !open && issue ? (
            <>
              {/* P1/P5: once resolved, the agents' argument collapses into one resolved card. */}
              <ResolvedCard issueId={issueData.id} how={issue.how} names={names} fixLines={issue.fixLines} text={current} />
              {issue.how === 'spec'
                ? <SpecCard from={issueData.specChange.excerpt[0]} to={issueData.specChange.excerpt[1]} highlight={1} />
                : <SpecCard from={issueData.specExcerpt.lines[0]} to={issueData.specExcerpt.lines[1]} highlight={2} />}
            </>
          ) : issueData ? (
            <>
              <AgentCard role="builder" label={t(ed.builderSays, names)} text={issueData.builderSays} note={cardNotes.builder} />
              <SpecCard from={issueData.specExcerpt.lines[0]} to={issueData.specExcerpt.lines[1]} highlight={2} />
              <AgentCard
                key={`reviewer-${issueData.id}`}
                role="reviewer"
                why={[
                  [t(ed.whyRisk), issueData.reasoning.risk],
                  [t(ed.whyCounter, names), issueData.reasoning.counter],
                  [t(ed.whyChangeMind), issueData.reasoning.changeMind],
                ]}
                label={t(ed.reviewerSays, names)}
                text={issueData.reviewerSays}
                note={issue?.status === 'savedAwaitingAgents' ? t(ed.rechecking) : cardNotes.reviewer ?? (issue?.note ? t(ed.stillOpenNote, { note: issue.note }) : undefined)}
              >
                {/* P3 testing: "View fix" sat at the bottom corner and was missed. It now sits with the issue it fixes. */}
                {open && editor.mode === 'edit' && (
                  <div className="agent-card__fix">
                    <p className={issue?.note ? 'agent-card__fix-help' : 'pmr-label agent-card__fix-label'}>{issue?.note ? t(ed.stillOpenHelp, names) : t(ed.resolveWithoutManual)}</p>
                    <button type="button" className="pmr-button" data-accept onClick={() => setEditorMode('diff')}>
                      {t(ed.accept, names)}
                    </button>
                    <button type="button" className="pmr-button pmr-button--secondary" data-spec-propose onClick={() => { log('click', { target: 'specPropose', issue: issueData.id }); setEditorMode('spec'); }}>
                      {t(ed.specPropose)}
                    </button>
                  </div>
                )}
              </AgentCard>
            </>
          ) : (
            <>
              <AboutCard sectionId={def.id} cs={collaborators} />
              {def.specLines && <SpecCard from={def.specLines[0]} to={def.specLines[1]} highlight={0} />}
            </>
          )}
          </div>

          <div
            className="section-editor__actions"
            onKeyDown={(e) => {
              // Arrow keys step between Verify, Next section, Accept fix and Reject.
              if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
              const items = [...e.currentTarget.querySelectorAll<HTMLElement>('button')];
              const i = items.indexOf(document.activeElement as HTMLElement);
              if (i < 0) return;
              e.preventDefault();
              const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
              items[(i + step + items.length) % items.length].focus();
            }}
          >
            <p className="pmr-label">{ed.thisSection}</p>
            <div className="section-editor__row">
              <button
                type="button"
                className={`pmr-button${canVerify ? '' : ' pmr-button--locked'}${verified ? ' is-verified' : ''}`}
                aria-disabled={!canVerify}
                data-verify
                onClick={() => {
                  if (!canVerify) return;
                  verifySection(def.id);
                  // Keyboard: Enter verifies, then Enter again goes on: verify the rest if offered, else next section.
                  requestAnimationFrame(() => (ref.current?.querySelector<HTMLElement>('[data-verify-rest]') ?? ref.current?.querySelector<HTMLElement>('[data-next]'))?.focus());
                }}
              >
                {verified ? <Icon name="check" size={14} /> : !canVerify && <Icon name="lock" size={14} />}
                {verified ? t(ed.verified) : ed.verify}
              </button>
              {hasNext && <button type="button" className="pmr-button pmr-button--secondary" data-next onClick={nextSection}>{ed.next}</button>}
            </div>
            <p className="section-editor__help" aria-live="polite">{help}</p>
            {bulk.length > 0 && !(bulk.length === 1 && bulk[0].id === def.id) && (
              <div className="section-editor__bulk">
                <button type="button" className="pmr-button section-editor__bulk-button" data-verify-rest onClick={verifyRest}>
                  <Icon name="check-all" size={14} />
                  {bulk.length === 1 ? t(ed.verifyRemainingOne) : t(ed.verifyRemaining, { n: bulk.length })}
                </button>
                <p className="section-editor__help">{t(ed.verifyRemainingHelp)}</p>
              </div>
            )}

          </div>
        </div>

        <section className="code-panel section-editor__code" aria-label={tab}>
          <div className="code-panel__header">
            <div className="file-tabs" role="tablist">
              {tabs.map((f) => (
                <button key={f} type="button" role="tab" aria-selected={f === tab} className={`file-tab${f === tab ? ' is-active' : ''}`} onClick={() => { if (editor.mode === 'spec') setEditorMode('edit'); setEditorTab(f); }}>
                  {f}
                </button>
              ))}
            </div>
            <span className="code-panel__meta">{locked ? t(ed.readOnly) : writtenBy}</span>
            {dirty && (
              <span className="unsaved">
                <span className="unsaved__dot" aria-hidden="true" />
                {ed.unsaved}
              </span>
            )}
            {/* P1/P5: Apply fix saves the change, so Save stays hidden until the user types again. */}
            {!locked && !(issue?.how === 'accepted' && !dirty && !justSaved) && (
              <SaveButton saved={justSaved && !dirty} label={ed.save} savedLabel={t(ed.savedLabel)} className="code-panel__save" onClick={save} />
            )}
          </div>
          <div className="code-panel__body">
            {editor.mode === 'spec' && issueData ? (
              <DiffPreview
                before={specText(changes)}
                after={specText([...changes, issueData.id])}
                title={t(ed.specTitle, names)}
                meta={t(ed.specMeta)}
                reason={<><p>{issueData.specChange.reason}</p><p>{t(ed.specAfter)}</p></>}
                applyLabel={t(ed.specApprove)}
                onApply={() => {
                  log('click', { target: 'specApprove', issue: issueData.id });
                  approveSpecChange(issueData.id);
                  onToast(t(ed.specApprovedToast, { version: copy.project.spec.nextVersion.text }));
                  setTimeout(() => ref.current?.querySelector<HTMLElement>('[data-verify]')?.focus({ preventScroll: true }), 30);
                }}
                onCancel={() => setEditorMode('edit')}
              />
            ) : (editor.mode === 'diff' || editor.mode === 'reject') && issueData ? (
              <DiffPreview
                before={current}
                after={applyFix(issueData.id, current)}
                title={t(ed.diffTitle, names)}
                onApply={() => {
                  acceptFix(issueData.id);
                  onToast(t(ed.fixAppliedToast, names));
                  // Land on Verify, not past it: the person still checks the fix (feedback round 3).
                  setTimeout(() => ref.current?.querySelector<HTMLElement>('[data-verify]')?.focus({ preventScroll: true }), 30);
                  setCardNote('builder', t(ed.afterResolve.builder));
                  setCardNote('reviewer', t(ed.afterResolve.reviewer));
                }}
                onCancel={() => setEditorMode('edit')}
                confirmingReject={editor.mode === 'reject'}
                rejectText={t(ed.rejectConfirm, names)}
                onReject={() => setEditorMode('reject')}
                onConfirmReject={() => {
                  rejectIssue(def.issue!);
                  setCardNote('builder', t(ed.afterResolve.builderRejected));
                  setCardNote('reviewer', t(ed.afterResolve.reviewerRejected));
                }}
                onCancelReject={() => setEditorMode('diff')}
              />
            ) : (
              <CodeEditor
                key={`${tab}:${isSpec ? changes.length : fixCount}`}
                file={tab}
                doc={isSpec ? specText(changes) : current}
                readOnly={locked}
                size={CODE_SIZE}
                label={tab}
                extensions={ext?.main}
                gutterBefore={ext?.before}
                gutterAfter={ext?.after}
                scrollToLine={scrollLine}
                onChange={(text) => {
                  setFileDraft(tab, text);
                  setJustSaved(false);
                  useScenario.setState((s) => ({ milestones: { ...s.milestones, sectionEdited: true } }));
                }}
                onSave={save}
                onReadOnlyAttempt={isSpec ? () => onToast(t(copy.chrome.specLocked)) : undefined}
              />
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

/** `why` is the agent's fuller case, closed until asked for so the card stays short (IBM symposium feedback). */
function AgentCard({ role, label, text, note, why, children }: { role: 'builder' | 'reviewer'; label: string; text: string; note?: string; why?: [string, string][]; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // Opening "Why?" makes the card taller; bring all of it, with its buttons, into view.
  useEffect(() => { if (open) ref.current?.scrollIntoView({ block: 'nearest' }); }, [open]);
  return (
    <div ref={ref} className={`pmr-glass agent-card agent-card--${role}`}>
      <p className="agent-card__label"><Orb role={role} size={18} /><span className="pmr-label">{label}</span>
        {why && (
          <button type="button" className="link-button agent-card__why" aria-expanded={open} data-why onClick={() => { log('click', { target: 'reviewerWhy', open: !open }); setOpen(!open); }}>
            {t(ed.whyToggle)}<Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} />
          </button>
        )}
      </p>
      <p className="agent-card__text">{text}</p>
      {why && open && <dl className="why-list">{why.map(([q, a]) => <Fragment key={q}><dt>{q}</dt><dd>{a}</dd></Fragment>)}</dl>}
      {note && <p className="agent-card__note" aria-live="polite">{note}</p>}
      {children}
    </div>
  );
}

function ResolvedCard({ issueId, how, names, fixLines, text }: {
  issueId: number; how?: IssueState['how']; names: { builder: string; reviewer: string };
  fixLines?: { line: number; text: string }[]; text: string;
}) {
  if (how === 'spec') {
    return (
      <div className="pmr-glass agent-card agent-card--resolved" data-resolved-card>
        <p className="agent-card__label"><span className="agent-card__check" aria-hidden="true"><Icon name="check" size={12} /></span><span className="pmr-label">{t(ed.specResolvedTitle)}</span></p>
        <p className="agent-card__text">{issueById(issueId).specChange.resolved}</p>
        <p className="agent-card__note">{t(ed.specResolvedHow, names)}</p>
      </div>
    );
  }
  if (how === 'rejected' || how === 'overridden') {
    return (
      <div className="pmr-glass agent-card agent-card--resolved">
        <p className="agent-card__label"><Icon name="circle-slash" size={14} /><span className="pmr-label">{t(how === 'rejected' ? ed.rejectedTitle : ed.overriddenTitle)}</span></p>
        <p className="agent-card__text">{t(how === 'rejected' ? ed.rejectedLine : ed.overriddenLine, names)}</p>
      </div>
    );
  }
  // Where the fix sits: the accepted fix's own lines, else the section's lines in the saved code.
  const sec = copy.issues.find((i) => i.id === issueId)!.section;
  const range = fixLines?.length
    ? { start: Math.min(...fixLines.map((f) => f.line)), end: Math.max(...fixLines.map((f) => f.line)) }
    : safeRange(sec, text);
  const key = String(issueId) as '1' | '2';
  const what = (ed.resolvedWhat as unknown as Record<string, string>)[key];
  const line = (ed.resolvedLine as unknown as Record<string, string>)[key];
  const howText = (ed.resolvedHow as unknown as Record<string, string>)[how === 'accepted' ? 'accepted' : 'edited'];
  return (
    <div className="pmr-glass agent-card agent-card--resolved" data-resolved-card>
      <p className="agent-card__label"><span className="agent-card__check" aria-hidden="true"><Icon name="check" size={12} /></span><span className="pmr-label">{t(ed.resolvedTitle)}</span></p>
      <p className="agent-card__text">{t(line, { what, start: range.start, end: range.end })}</p>
      <p className="agent-card__note">{t(howText, names)}</p>
    </div>
  );
}

function SpecCard({ from, to, highlight }: { from: number; to: number; highlight: number }) {
  // from and to are lines of the original spec; approved changes may have moved them.
  const issues = useScenario((s) => s.issues);
  const rows = specRows(specChanges(issues)).filter((r) => r.orig >= from && r.orig <= to);
  return (
    <div className="pmr-glass spec-excerpt">
      <p className="agent-card__label"><Icon name="files" size={14} /><span className="pmr-label">{t(ed.theSpec)}</span></p>
      <p className="spec-excerpt__file">{`${SPEC}  ·  L${rows[0].n}–${rows[rows.length - 1].n}`}</p>
      <ol className="spec-excerpt__lines">
        {rows.map((r, i) => (
          <li key={r.n} className={i >= rows.length - highlight ? 'is-highlight' : undefined}>
            <span className="spec-excerpt__n" aria-hidden="true">{r.n}</span>
            <code>{r.text.trimStart()}</code>
          </li>
        ))}
      </ol>
    </div>
  );
}

function AboutCard({ sectionId, cs }: { sectionId: string; cs: Collaborator[] }) {
  const def = sectionById(sectionId);
  const edited = useScenario((s) => s.sections[sectionId]?.editedByYou);
  const name = (r: string) => (r === 'you' ? copy.people.you.displayName : firstOf(cs, r as Exclude<SectionRole, 'you'>)?.name);
  const wrote = [...def.wrote.map(name), ...(edited && !def.wrote.includes('you') ? [copy.people.you.displayName] : [])].filter(Boolean).join(' + ');
  const other = (v: string) => (['builder', 'reviewer', 'tester', 'you'].includes(v) ? name(v) ?? '—' : v);
  return (
    <div className="pmr-glass agent-card">
      <p className="agent-card__label"><Icon name="info" size={14} /><span className="pmr-label">{t(ed.aboutSection)}</span></p>
      {def.summary && <p className="agent-card__text">{def.summary}</p>}
      <dl className="about-facts">
        <dt>{t(ed.aboutWrote)}</dt><dd>{wrote}</dd>
        <dt>{t(ed.aboutReviewed)}</dt><dd>{other(def.reviewed)}</dd>
        <dt>{t(ed.aboutTested)}</dt><dd>{other(def.tested)}</dd>
      </dl>
    </div>
  );
}

/** Inline preview of the reviewer's fix, or of its proposed spec change (no reject there; Cancel is enough): added rows mint, removed rows red, three lines of context. */
interface DiffPreviewProps {
  before: string;
  after: string;
  title: string;
  onApply: () => void;
  onCancel: () => void;
  meta?: string;
  reason?: ReactNode;
  applyLabel?: string;
  confirmingReject?: boolean;
  rejectText?: string;
  onReject?: () => void;
  onConfirmReject?: () => void;
  onCancelReject?: () => void;
}

function DiffPreview({ before, after, title, meta, reason, applyLabel, onApply, onCancel, confirmingReject, rejectText, onReject, onConfirmReject, onCancelReject }: DiffPreviewProps) {
  const rows = diffLines(before, after);
  const keep = new Set<number>();
  rows.forEach((r, i) => {
    if (r.kind !== 'same') for (let k = Math.max(0, i - 3); k <= Math.min(rows.length - 1, i + 3); k++) keep.add(k);
  });
  let lastShown = -1;
  return (
    <div className="diff-preview">
      <div className="diff-preview__head">
        <p className="diff-preview__title">{title}</p>
        <p className="diff-preview__meta">{meta ?? t(ed.diffMeta)}</p>
        {reason && <div className="diff-preview__reason">{reason}</div>}
      </div>
      <ol className="diff-preview__rows">
        {rows.map((r, i) => {
          if (!keep.has(i)) return null;
          const gap = lastShown >= 0 && i - lastShown > 1;
          lastShown = i;
          return (
            <Fragment key={i}>
              {gap && <li className="diff-row diff-row--gap" aria-hidden="true" />}
              <li className={`diff-row diff-row--${r.kind}`}>
                <span className="diff-row__n" aria-hidden="true">{r.kind === 'del' ? '' : r.newLine}</span>
                {r.kind !== 'same' && <span className="sr-only">{r.kind === 'add' ? t(ed.diffAdded) : t(ed.diffRemoved)}</span>}
                <code>{r.text || ' '}</code>
              </li>
            </Fragment>
          );
        })}
      </ol>
      {confirmingReject ? (
        <div className="diff-preview__actions reject-confirm" role="alertdialog" aria-labelledby="reject-text">
          <p id="reject-text" className="reject-confirm__text">{rejectText}</p>
          <button type="button" className="pmr-button pmr-button--secondary" onClick={onConfirmReject}>{t(ed.rejectConfirmAction)}</button>
          <button type="button" className="pmr-button pmr-button--secondary" data-reject-cancel onClick={onCancelReject}>{t(ed.cancel)}</button>
        </div>
      ) : (
        <div className="diff-preview__actions">
          <button type="button" className="pmr-button" data-diff-apply onClick={onApply}>{applyLabel ?? t(ed.diffApply)}</button>
          {onReject && <button type="button" className="pmr-button pmr-button--secondary" data-diff-reject onClick={onReject}>{t(ed.diffReject)}</button>}
          <button type="button" className="pmr-button pmr-button--secondary" data-diff-cancel onClick={onCancel}>{t(ed.cancel)}</button>
        </div>
      )}
    </div>
  );
}
