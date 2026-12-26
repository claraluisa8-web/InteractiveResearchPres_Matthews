import { useEffect, useRef, useState } from 'react';
import { copy, t } from '../lib/copy';
import { useScenario, type Reply } from '../lib/store';
import { Orb } from './Orb';

// Clara: 12 s felt too long, and a toast arriving meanwhile had nowhere to go.
const FADE_MS = 8000;

/** Message bubbles above the composer: max 3, newest last, fade after 8 s unless hovered.
 *  Reports its height so a toast can stack above the bubbles instead of covering them. */
export function Replies({ raised, onHeight }: { raised: boolean; onHeight?: (h: number) => void }) {
  const replies = useScenario((s) => s.replies);
  const [hovered, setHovered] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !onHeight) return;
    const ro = new ResizeObserver(() => onHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [onHeight]);
  return (
    <div ref={ref} className={`replies${raised ? ' is-raised' : ''}`} aria-live="polite" onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
      {replies.map((r) => <Bubble key={r.id} reply={r} paused={hovered} />)}
    </div>
  );
}

function Bubble({ reply, paused }: { reply: Reply; paused: boolean }) {
  const dismiss = useScenario((s) => s.dismissReply);
  useEffect(() => {
    if (reply.thinking || paused) return;
    const id = window.setTimeout(() => dismiss(reply.id), FADE_MS);
    return () => window.clearTimeout(id);
  }, [reply.thinking, reply.id, paused, dismiss]);

  return (
    <div className={`pmr-glass bubble${reply.thinking ? ' is-thinking' : ''}`}>
      {reply.role === 'bob' ? <span className="bubble__bob" aria-hidden="true" /> : <Orb role={reply.role} size={20} />}
      <div className="bubble__text">
        <span className="bubble__name">{reply.speaker}</span>
        <span className="bubble__body">{reply.thinking ? t(copy.constellation.thinking, { agent: reply.speaker }) : reply.text}</span>
      </div>
    </div>
  );
}
