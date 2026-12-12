import type {FeedResult, FeedState} from './feed'
import {shortError} from '../lib/format.ts'

// 投影收到数据包后的唯一状态转换，含后端失败时随包返回的旧缓存。纯函数、零运行时依赖。
//
// 为什么要有这一处：成功那一轮要**明确**清掉上一轮留下的痕迹——尤其是「正在建全市场快照」
// 的 building 文案（R-WB-160）。当前消费点都以「没有数据」为前提才读 building，所以带着它
// 也看不出来；但状态本身错了，往后谁按 building 判断就会踩到。写在这里，transition 只有一条路。
export function okState<T>(
  prev: FeedState<T>,
  got: FeedResult<T>,
  fetchedAt: string,
): FeedState<T> {
  const rawErr = got.partial || got.retryError || (got.stale ? '本轮未更新，沿用源缓存' : null)
  const err = rawErr ? shortError(rawErr) : null
  return {
    ...prev,
    data: got.data,
    asOf: got.asOf ?? null,
    fetchedAt: got.fetchedAt !== undefined ? got.fetchedAt : got.stale ? null : fetchedAt,
    quality: got.stale ? 'error' : err ? 'partial' : 'ok',
    error: err,
    errorCause: rawErr ?? undefined,
    retry: null,
    building: null,
  }
}
