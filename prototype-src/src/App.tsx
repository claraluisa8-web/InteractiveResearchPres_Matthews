import { useCallback, useEffect, useRef, useState } from 'react';
import { AddMenu } from './components/AddMenu';
import { AgentPopover } from './components/AgentPopover';
import { BuildCard, Legend, RecommendationCard, ReviewerCard } from './components/BuildCards';
import { Canvas } from './components/Canvas';
import { ConfigurePanel } from './components/ConfigurePanel';
import { Constellation, type LineHover } from './components/Constellation';
import { Composer } from './components/Composer';
import { Dialog } from './components/Dialog';
import { FloatingEditor } from './components/FloatingEditor';
import { AllClearPopup, CommentCard, PRPanel, PRStatusCard, ReceiptPanel, RecapPanel } from './components/ReviewPanels';
import { SectionEditor } from './components/SectionEditor';
import { SectionsPanel, issueOpen, walkOrder } from './components/SectionsPanel';
import { LineCard } from './components/LineCard';
import { Replies } from './components/Replies';
import { SpecViewer } from './components/SpecViewer';
import { StatusPill } from './components/StatusPill';
import { TeamRail } from './components/TeamRail';
import { TitleBar } from './components/TitleBar';
import { Toast, type ToastAction, type ToastState } from './components/Toast';
import { Tooltip } from './components/Tooltip';
import { copy, t } from './lib/copy';
import { useFlow, useIssueFlow, useReviewFlow } from './lib/flow';
import { computeGeometry, countOpen } from './lib/geometry';
import { ISSUE_SECTION_IDS, sectionById, topSections } from './lib/sections';
import { useFocusRescue, useIdleHints } from './lib/hints';
import { LOGGING, PARTICIPANT, exportAllLogs, exportLog, log, resetLog } from './lib/log';
import { SaveTeamHost } from './components/SessionHistory';
import { startOver } from './lib/reset';
import { statusPill } from './lib/status';
import { useScenario } from './lib/store';
import { STAGE_H, useStageScale } from './lib/useStageScale';
import { fitView, isIdentity } from './lib/useView';

const TOAST_MS = 3000;
const TOAST_ACTION_MS = 8000;

export function App() {
  const { scale, width: stageWidth } = useStageScale();
  const [activeTab, setActiveTab] = useState<'constellation' | 'code'>('constellation');
  const [dialog, setDialog] = useState<'startOver' | 'about' | 'export' | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [repliesHeight, setRepliesHeight] = useState(0);
  const [lineHover, setLineHover] = useState<LineHover | null>(null);
  const [fitting, setFitting] = useState(false);
  const toastTimer = useRef<number>();
  const lineLeaveTimer = useRef<number>();
  const onLineHover = (h: LineHover | null) => {
    window.clearTimeout(lineLeaveTimer.current);
    if (h) return setLineHover((cur) => (cur?.pinned && !h.pinned && cur.line.id !== h.line.id ? cur : h));
    // Leaving the line: give the pointer a moment to reach the card.
    lineLeaveTimer.current = window.setTimeout(() => setLineHover((cur) => (cur?.pinned ? cur : null)), 250);
  };

  const collaborators = useScenario((s) => s.collaborators);
  const addMenu = useScenario((s) => s.addMenu);
  const configure = useScenario((s) => s.configure);
  const popover = useScenario((s) => s.popover);
  const specOpen = useScenario((s) => s.specOpen);
  const view = useScenario((s) => s.view);
  const setView = useScenario((s) => s.setView);
  const openAddMenu = useScenario((s) => s.openAddMenu);
  const milestones = useScenario((s) => s.milestones);
  const recommendation = useScenario((s) => s.recommendation);
  const recCardOpen = useScenario((s) => s.recCardOpen);
  const floatingFile = useScenario((s) => s.floatingFile);
  const readyVisible = useScenario((s) => s.readyVisible);
  const setRecCardOpen = useScenario((s) => s.setRecCardOpen);
  const setUpdateCardOpen = useScenario((s) => s.setUpdateCardOpen);
  const sectionsLine = useScenario((s) => s.sectionsLine);
  const editor = useScenario((s) => s.editor);
  const sections = useScenario((s) => s.sections);
  const issues = useScenario((s) => s.issues);
  const openSections = useScenario((s) => s.openSections);
  const openSection = useScenario((s) => s.openSection);
  const closeEditor = useScenario((s) => s.closeEditor);
  const openFile = useScenario((s) => s.openFile);
  const rightPanel = useScenario((s) => s.rightPanel);
  const commentOpen = useScenario((s) => s.commentOpen);
  const allClearOpen = useScenario((s) => s.allClearOpen);
  const setRightPanel = useScenario((s) => s.setRightPanel);
  const setCommentOpen = useScenario((s) => s.setCommentOpen);
  const collaboratorsAll = collaborators;
  useIdleHints();
  useFocusRescue();
  useFlow();
  useIssueFlow();
  useReviewFlow();

  const showToast = useCallback((message: string, opts?: { action?: ToastAction; ms?: number }) => {
    log('toast', { target: message });
    window.clearTimeout(toastTimer.current);
    setToast({ text: message, action: opts?.action });
    toastTimer.current = window.setTimeout(() => setToast(null), opts?.ms ?? (opts?.action ? TOAST_ACTION_MS : TOAST_MS));
  }, []);
  const clearToast = useCallback(() => { window.clearTimeout(toastTimer.current); setToast(null); }, []);

  // P1/P5: the issue is raised only once nothing is open (useIssueFlow), then announced with its next step.
  const wasRaised = useRef(milestones.issueRaised);
  useEffect(() => {
    if (milestones.issueRaised && !wasRaised.current) {
      const s = useScenario.getState();
      const b = s.collaborators.find((c) => c.role === 'builder' && c.status === 'active');
      const r = s.collaborators.find((c) => c.role === 'reviewer' && c.status === 'active');
      showToast(t(copy.issueLine.raisedToast, { reviewer: r?.name, builder: b?.name }), {
        action: { label: t(copy.issueLine.raisedToastAction), run: () => { log('click', { target: 'toast:seeSections' }); useScenario.getState().openSections(); } },
      });
    }
    wasRaised.current = milestones.issueRaised;
  }, [milestones.issueRaised, showToast]);
  const closeDialog = useCallback(() => setDialog(null), []);

  // Feedback round 4: the merge happens on its own; say so as the recap opens.
  const wasMerged = useRef(milestones.merged);
  useEffect(() => {
    if (milestones.merged && !wasMerged.current) showToast(t(copy.teammateReview.mergedToast));
    wasMerged.current = milestones.merged;
  }, [milestones.merged, showToast]);

  // P1/P5: with ?test set, reaching the recap asks once whether to export the session log.
  useEffect(() => {
    if (!LOGGING || rightPanel !== 'recap' || !milestones.merged) return;
    const key = `pmr:export-prompted:${PARTICIPANT}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch {
      return;
    }
    const id = window.setTimeout(() => setDialog('export'), 1200);
    return () => window.clearTimeout(id);
  }, [rightPanel, milestones.merged]);

  // Hidden reset: Ctrl/Cmd+Shift+R handled in-app so it clears pmr: state, not just reloads.
  useEffect(() => {
    // A held Enter or Space repeats; without this, the repeats press whatever button takes focus next
    // (Apply fix, then Verify, then Next section). One press, one action.
    const onRepeat = (e: KeyboardEvent) => {
      if (e.repeat && (e.key === 'Enter' || e.key === ' ') && (e.target as Element).closest?.('button, [role="button"], [role="menuitem"]')) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onRepeat, true);
    return () => window.removeEventListener('keydown', onRepeat, true);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        startOver();
      }
      // Ctrl/Cmd+Shift+E: export the session log (docs/logging.md).
      if (LOGGING && (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        if (exportLog()) showToast(t(copy.chrome.exported));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // A line card for a line that no longer exists (agent removed) closes itself.
  useEffect(() => {
    if (!lineHover) return;
    const ids = new Set(['you', ...collaborators.map((c) => c.id)]);
    if (!ids.has(lineHover.line.a) || !ids.has(lineHover.line.b)) setLineHover(null);
  }, [collaborators, lineHover]);

  // The Code tab opens the section editor; Constellation closes it (flow-and-milestones: Code tab).
  const onTab = (tab: 'constellation' | 'code') => {
    if (tab === 'constellation') {
      if (editor) closeEditor();
      return;
    }
    if (editor) return;
    if (milestones.issueRaised) {
      const next = walkOrder(collaborators, issues).find((u) => sections[u.id]?.status !== 'verified');
      return openSection(next?.id ?? 'idempotencyKey');
    }
    if (milestones.buildStarted) return openFile('PlanController.java');
    showToast(t(copy.editor.codeTabEmpty));
  };
  useEffect(() => setActiveTab(editor ? 'code' : 'constellation'), [editor]);

  // The section editor is modal (frame 07's scrim): everything behind it leaves the tab order,
  // except the title bar, composer, replies and status pill, which frame 07 keeps live.
  useEffect(() => {
    if (!editor) return;
    const keep = '.titlebar, .composer, .replies, .toast-region, .status-pill-wrap, .scrim, .tooltip, .prompt-chip-row';
    const stage = document.querySelector('.stage');
    const hidden = [...(stage?.children ?? [])].filter((el) => !el.matches(keep)) as HTMLElement[];
    hidden.forEach((el) => el.setAttribute('inert', ''));
    return () => hidden.forEach((el) => el.removeAttribute('inert'));
  }, [editor]);

  // "Show whole team": the only camera move, and only on request; eases over 200 ms.
  const fitTeam = () => {
    const g = computeGeometry(collaborators, null, undefined, stageWidth);
    setFitting(true);
    setView(fitView([g.you.point, ...g.nodes.map((n) => n.point)].map((p) => ({ x: p.x + g.dx, y: p.y })), stageWidth));
    window.setTimeout(() => setFitting(false), 220);
  };

  const sc = copy.chrome.startOverConfirm;
  const suggestion = recommendation === 'shown' || recommendation === 'dismissed';
  const tops = topSections(collaborators);
  const editorIssue = editor && sectionById(editor.section).issue && issueOpen(issues[sectionById(editor.section).issue!])
    ? { n: ISSUE_SECTION_IDS.indexOf(editor.section) + 1, total: ISSUE_SECTION_IDS.length }
    : undefined;
  const pill = statusPill(collaborators, milestones, recommendation, {
    open: countOpen(issues),
    verified: tops.filter((d) => sections[d.id]?.status === 'verified').length,
    total: tops.length,
    editorIssue,
  });
  const repliesRaised = pill.target === 'ready' && readyVisible;
  const issueLineVisible = milestones.issueRaised && countOpen(issues) > 0;
  const tr = copy.teammateReview;
  const reviewPending = milestones.prCreated && !milestones.teammateApproved && collaboratorsAll.some((c) => c.review === 'pending');
  // Clicking the pill goes to the thing it describes.
  const onPill = (() => {
    switch (pill.target) {
      case 'add': return addMenu ? undefined : () => openAddMenu('plus');
      case 'ready': return () => document.querySelector<HTMLElement>('[data-start-build]')?.focus();
      case 'build': return () => setUpdateCardOpen(true);
      case 'suggestion': return () => setRecCardOpen(true);
      case 'sections': return () => (editor ? undefined : openSections());
      case 'receipt': return () => useScenario.getState().setAllClearOpen(true);
      case 'recap': return () => setRightPanel('recap');
      case 'comment': return () => {
        // The pill opens the comment that's waiting on you.
        const s = useScenario.getState();
        const waiting = s.collaborators.find((c) => c.role === 'teammate' && c.reviewStage === 'commented');
        if (waiting) s.openThread(waiting.id);
        else setCommentOpen(true);
      };
      default: return undefined;
    }
  })();

  return (
    <div className="viewport">
      <div
        className={`stage${fitting ? ' is-fitting' : ''}`}
        style={{ width: stageWidth, height: STAGE_H, transform: `translate(-50%, -50%) scale(${scale})` }}
      >
        <Canvas />
        <Constellation scale={scale} onLineHover={onLineHover} />
        <TeamRail showFit={!isIdentity(view)} onFit={fitTeam} />
        {/* Builder and reviewer update cards stack top right, 12px apart (Clara: the reviewer's sat far below). */}
        <div className="card-stack">
          <BuildCard />
          <ReviewerCard />
        </div>
        {suggestion && recCardOpen && <RecommendationCard />}
        {sectionsLine && <SectionsPanel />}
        {rightPanel === 'receipt' && <ReceiptPanel onToast={showToast} />}
        {rightPanel === 'pr' && <PRPanel />}
        {rightPanel === 'recap' && <RecapPanel />}
        {milestones.prCreated && !milestones.merged && !rightPanel && <PRStatusCard />}
        {/* Round 7: an open conversation stays through approval and merge until the user closes it. */}
        {commentOpen && <CommentCard />}
        {allClearOpen && milestones.allSectionsVerified && !milestones.prOpened && <AllClearPopup />}
        {floatingFile && <FloatingEditor onToast={showToast} />}
        {lineHover && (
          <LineCard
            hover={lineHover}
            onClose={() => setLineHover(null)}
            onStay={() => window.clearTimeout(lineLeaveTimer.current)}
            onLeave={() => onLineHover(null)}
          />
        )}
        {popover && <AgentPopover />}
        {addMenu && <AddMenu onLoaded={showToast} />}
        {configure && <ConfigurePanel key={`${configure.id}-${configure.mode}`} />}
        <TitleBar
          activeTab={activeTab}
          onTab={onTab}
          onStartOver={() => setDialog('startOver')}
          onExport={() => exportLog() && showToast(t(copy.chrome.exported))}
          onExportAll={() => { log('click', { target: 'exportAll' }); if (exportAllLogs()) showToast(t(copy.chrome.exportedAll)); }}
          onAbout={() => setDialog('about')}
        />
        <Replies raised={repliesRaised} onHeight={setRepliesHeight} />
        {/* A toast never covers a reply bubble: it sits above the stack (8px gap) and slides up into place. */}
        <Toast toast={toast} onAction={clearToast} bottom={repliesHeight > 0 ? (repliesRaised ? 126 : 84) + repliesHeight + 8 : undefined} />
        <Composer onToast={showToast} />
        <Legend
          items={[
            ...(suggestion ? [{ kind: 'ring' as const, text: copy.recommendation.legend }] : []),
            ...(issueLineVisible ? [{ kind: 'issue' as const, text: copy.issueLine.legend }] : []),
            ...(reviewPending ? [{ kind: 'ring' as const, text: tr.legends[0] }, { kind: 'dashed' as const, text: tr.legends[1] }] : []),
          ]}
        />
        <StatusPill text={pill.text} tone={pill.tone} onClick={onPill} />
        {editor && <SectionEditor onToast={showToast} />}
        {specOpen && <SpecViewer />}
        <SaveTeamHost onToast={showToast} />
        <Tooltip scale={scale} />
        {dialog === 'startOver' && (
          <Dialog
            title={t(sc.title)}
            onClose={closeDialog}
            actions={
              LOGGING ? (
                <>
                  <button type="button" className="pmr-button pmr-button--secondary" onClick={closeDialog}>{t(sc.cancel)}</button>
                  <button type="button" className="pmr-button pmr-button--secondary" onClick={() => { resetLog(false); startOver(true); }}>{t(sc.clearLog)}</button>
                  <button type="button" className="pmr-button" onClick={() => { resetLog(true); startOver(true); }}>{t(sc.keepLog)}</button>
                </>
              ) : (
                <>
                  <button type="button" className="pmr-button pmr-button--secondary" onClick={closeDialog}>{t(sc.cancel)}</button>
                  <button type="button" className="pmr-button" onClick={() => startOver()}>{t(sc.confirm)}</button>
                </>
              )
            }
          >
            {LOGGING ? t(sc.bodyLogging) : t(sc.body)}
          </Dialog>
        )}
        {dialog === 'export' && (
          <Dialog
            title={t(copy.recap.exportPrompt.title)}
            onClose={() => { log('click', { target: 'exportPrompt:dismiss' }); closeDialog(); }}
            actions={
              <>
                <button type="button" className="pmr-button pmr-button--secondary" onClick={() => { log('click', { target: 'exportPrompt:notNow' }); closeDialog(); }}>{t(copy.recap.exportPrompt.notNow)}</button>
                <button type="button" className="pmr-button" onClick={() => { log('click', { target: 'exportPrompt:export' }); closeDialog(); if (exportLog()) showToast(t(copy.chrome.exported)); }}>{t(copy.recap.exportPrompt.export)}</button>
              </>
            }
          >
            {t(copy.recap.exportPrompt.body)}
          </Dialog>
        )}
        {dialog === 'about' && (
          <Dialog
            title={t(copy.chrome.about.title)}
            onClose={closeDialog}
            actions={<button type="button" className="pmr-button" onClick={closeDialog}>{t(copy.chrome.about.close)}</button>}
          >
            {t(copy.chrome.about.body)}
          </Dialog>
        )}
      </div>
    </div>
  );
}
