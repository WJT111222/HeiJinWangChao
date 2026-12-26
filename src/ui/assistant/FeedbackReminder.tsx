import { createContext, useEffect, useRef } from 'react';
import type { PendingFeedback, PresentFeedback } from '../../assistant/feedbackDelivery';

// A reminder opened inside chat must honor the same draft and cancellation controls.
export const FeedbackComposer = createContext<{ present: PresentFeedback; busy: boolean } | null>(null);

// Start only after the reminder is rendered. Hidden tabs do not consume the player's time to cancel.
export function FeedbackReminder({ pending }: { pending: PendingFeedback }) {
  const { tick, cancel, seconds, includeContent, paused, attachments, count } = pending;
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const visible = () => {
      if (document.hidden || !panel.current) return false;
      const { left, top, width, height } = panel.current.getBoundingClientRect();
      return panel.current.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    };
    const timer = setInterval(() => tick(visible), 1000);
    window.addEventListener('pagehide', cancel);
    return () => {
      window.removeEventListener('pagehide', cancel);
      clearInterval(timer);
    };
  }, [tick, cancel]);
  return <div className="feedback-reminder" ref={panel} role="region" aria-label="待发送反馈">
    <p role="status">{!includeContent ? '好，这次只发错误诊断，不附带原文。'
      : attachments ? `我会把错误信息和对应的模型原文一起发给作者，方便排查。原文可能包含剧情和角色信息。${attachments < count ? '部分记录没有可用原文。' : ''}`
        : '这次没有可用的模型原文，我会只把错误诊断发给作者。'}</p>
    <div>
      <span>{paused ? '输入中 · 已暂停' : `${seconds} 秒后发送`}</span>
      {includeContent && <button type="button" onClick={pending.omit}>不附带原文</button>}
      <button type="button" onClick={cancel}>取消反馈</button>
    </div>
  </div>;
}
