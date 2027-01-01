import { BackendRefusalError } from '../api/BackendRefusal';

/** 网络、HTTP 5xx 和临时性错误的报错里会出现的字样：只有这些值得重试 */
const RETRYABLE =
  /network|timeout|connection|fetch|500|502|503|504|temporarily|rate limit|too many requests/i;

/** 重试工具类：提供通用的重试功能 */
export class RetryUtils {
  /** 判断错误是否值得重试 */
  static shouldRetry(error: Error): boolean {
    // 后端按原因码拒绝（4xx）：同样的请求只会得到同样的回答，不看文案里有什么字
    return !(error instanceof BackendRefusalError) && RETRYABLE.test(error.message);
  }

  /** 智能重试：只对特定错误进行重试，最多 maxRetries 次，每次之前等 delay 毫秒 */
  static async withSmartRetry<T>(
    operation: () => Promise<T>,
    maxRetries = 1,
    delay = 2000,
    onRetry?: (attempt: number, error: Error) => void,
  ): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await operation();
      } catch (caught) {
        const error = caught instanceof Error ? caught : new Error(String(caught));
        if (attempt > maxRetries || !this.shouldRetry(error)) throw error;
        onRetry?.(attempt, error);
        await new Promise((resolve) => window.setTimeout(resolve, delay));
      }
    }
  }
}
