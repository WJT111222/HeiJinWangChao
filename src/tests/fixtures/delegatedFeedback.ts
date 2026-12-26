import type { PresentFeedback } from '../../assistant/feedbackDelivery';

// Drive the same 15 UI ticks without wall-clock waits. The production presenter lives in FeedbackReminder.
export const presentFeedback: PresentFeedback = pending => {
  if (pending?.seconds === 15) {
    for (let second = 0; second < 15; second++) pending.tick();
  }
};
