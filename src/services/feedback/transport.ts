import { nativeFetch } from '../../presets/tavern/fetch';
import { feedbackPath, submissionIdSchema } from './contract';
import type { FeedbackPayload } from './contract';

export class FeedbackRequestError extends Error {
  constructor(readonly retryable: boolean, message = '暂时无法提交，内容已保留，可以重试。') {
    super(message);
  }
}

/** No server error text escapes into game logs, assistant context or follow-up reports. */
export async function postFeedback(submission: { submissionId: string; feedback: FeedbackPayload }, signal?: AbortSignal) {
  try {
    const timeout = AbortSignal.timeout(15_000);
    const response = await nativeFetch(feedbackPath, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      credentials: 'omit', redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      body: JSON.stringify(submission),
    });
    if (!response.ok) {
      if (response.status === 429) throw new FeedbackRequestError(true, '反馈提交较多，请稍后重试。');
      if (response.status === 413) throw new FeedbackRequestError(false, '报告过大，请取消部分附件后重试。');
      throw new FeedbackRequestError(response.status >= 500 || response.status === 408, '提交失败，内容已保留，可以重试。');
    }
    const result = await response.json();
    const parsedId = submissionIdSchema.safeParse(result?.id);
    // The anonymous endpoint returns only { id } for a new report or an idempotent replay.
    if ((response.status === 201 || response.status === 200) && parsedId.success && Object.keys(result).length === 1)
      return { id: parsedId.data };
    throw new FeedbackRequestError(true);
  } catch (error) {
    if (error instanceof FeedbackRequestError) throw error;
    throw new FeedbackRequestError(!signal?.aborted);
  }
}
