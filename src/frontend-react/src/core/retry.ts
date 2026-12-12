// 取数失败后的自动重试规则——纯函数、无依赖，便于 node --experimental-strip-types 直接单测。
//
// R-WB-123（用户原话 2026-11-09）：「取数超时不会自动重取」——超时直接落成一次错误状态，
// 界面只剩一句「取数超时（15 秒）」，用户只能自己找刷新。
//
// 口径（R-WB-127「同一件事只写一份」）：重试只在 feed 层做一次（core/feed.ts 调这里），
// 面板不各写一份；退避参数与上限在这里定，回执里写明理由。

/** 界面用的重试进度：第几次、上限几次、下次还有多久、是否已用尽。 */
export interface RetryState {
  /** 本轮已经重试了几次（1 起） */
  attempt: number
  /** 本轮上限 */
  max: number
  /** 下一次自动重试还有多久（毫秒）；null = 正在重试，或已耗尽 */
  nextInMs: number | null
  /** true = 本轮短重试次数用尽。已有数据的订阅继续常规轮询。 */
  exhausted: boolean
}

/** 一轮最多短重试 3 次，用于覆盖偶发抖动与短暂断流。 */
export const RETRY_MAX = 3
/** 第一次重试等 2 秒：偶发抖动基本在这个量级内恢复，又不会把真正挂掉的源当成正常来打。 */
export const RETRY_BASE_MS = 2000
/** 单次间隔上限 8 秒：翻倍到这里就够，再久界面上的重试提示会显得比「已失败」还漫长。 */
export const RETRY_CAP_MS = 8000

/** 第 attempt 次重试前等多久：2s → 4s → 8s（封顶 8s）。额外的总等待封在 14 秒。 */
export function retryDelayMs(attempt: number): number {
  const n = Number.isFinite(attempt) ? Math.floor(attempt) : 1
  const step = Math.max(1, n)
  return Math.min(RETRY_BASE_MS * 2 ** (step - 1), RETRY_CAP_MS)
}

// —— 单次取数的上限（R-WB-160）——
//
// 「多久算失败」和「失败后等多久」是同一条判断的两半，所以和重试规则放在一起。
// 上限不是一刀切：全市场快照类接口冷启动要同步建快照，实测 25.4～33.6 秒（2026-11-09 现场），
// 用 15 秒必然把它判死；普通接口沿用 15 秒，别把所有 feed 一起放宽。

/** 缺省单次上限 15 秒。 */
export const FEED_TIMEOUT_MS = 15000
/** 常规上游查询类（板块排行/成分股/分时/龙虎榜/自选/公告/研报等）单次上限 30 秒：
 *  后端单次尝试 8s + 1 次瞬断重试 + 备源回退约 16-24s，留足桥与并发余量，避免在后端成功前被前端提前掐断。 */
export const QUERY_TIMEOUT_MS = 30000
/** 全市场快照与多池聚合类（涨跌分布 / 榜单 / 大盘走势 / 四池快照 / 连板天梯 / 板块上下文）单次上限 60 秒：
 *  实测最慢 33.6 秒的约 1.8 倍，慢机器与网络抖动有余量；Wails 桥真挂住时仍在一分钟内报错。 */
export const SNAPSHOT_TIMEOUT_MS = 60000
/** 快照还在建时的界面文案（涨跌分布与榜单共用一句，R-WB-127 同一件事只写一份）。 */
export const SNAPSHOT_BUILDING_TEXT = '正在建全市场快照，首次约 30 秒'

/** 这条 feed 的单次上限：验收开关（`?wb_feed_timeout`）> 调用方给的值 > 缺省 15 秒。 */
export function timeoutForFeed(perFeedMs?: number | null, overrideMs?: number | null): number {
  if (overrideMs != null && Number.isFinite(overrideMs) && overrideMs >= 1) return overrideMs
  if (perFeedMs != null && Number.isFinite(perFeedMs) && perFeedMs >= 1) return perFeedMs
  return FEED_TIMEOUT_MS
}

/** 超时的说法：界面与测试共用一份。 */
export function timeoutText(ms: number): string {
  return `取数超时（${ms / 1000} 秒）`
}

/** 给一次取数套上限：桥挂住（首个调用永不返回）时也要在有限时间内落成错误，不能让 inflight 卡死轮询。 */
export function withTimeout<T>(p: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const finish = () => { clearTimeout(t); signal?.removeEventListener('abort', abort) }
    const abort = () => { finish(); reject(new Error('本次取数已被刷新或取消')) }
    const t = setTimeout(() => { finish(); reject(new Error(timeoutText(ms))) }, ms)
    signal?.addEventListener('abort', abort, {once: true})
    if (signal?.aborted) abort()
    p.then(v => { finish(); resolve(v) }, err => { finish(); reject(err) })
  })
}

/** 「数据还在建」不是失败：Go 在建全市场快照期间给的是空包而不是错误。
 *  这类错误不占自动重试次数、不显示成超时，界面走加载态（只有一次都没取到过时）。 */
export interface BuildingError extends Error {
  building: true
}

export function buildingError(text: string = SNAPSHOT_BUILDING_TEXT): BuildingError {
  const err = new Error(text) as BuildingError
  err.building = true
  return err
}

export function isBuildingError(err: unknown): boolean {
  return (err as {building?: boolean} | null | undefined)?.building === true
}

/** 可重试判定：取数失败默认重试；只有显式标了 `retryable === false` 的错误不重试。
 *  Wails/Go 边界只回字符串，没有「瞬时 vs 业务」的类型信息，宁可多试几次（有上限、有退避），
 *  也不要在前端猜哪一类不该试；真要否决，由抛错方打标。 */
export function isRetryableError(err: unknown): boolean {
  return (err as {retryable?: boolean} | null | undefined)?.retryable !== false
}

/** 还在倒计时的那个间隔（供界面做秒级倒计时）；不等待时返回 null。 */
export function pendingRetryMs(retry: RetryState | null | undefined): number | null {
  return retry && !retry.exhausted && retry.nextInMs != null ? retry.nextInMs : null
}

/** 重试状态的界面文案（纯函数）。leftSeconds 是倒计时剩下的秒数，没算出来时退回计划间隔。 */
export function retryText(retry: RetryState, leftSeconds?: number | null): string {
  if (retry.exhausted) return `已自动重试 ${retry.max} 次，仍未成功`
  if (retry.nextInMs == null) return `第 ${retry.attempt} 次自动重试进行中…`
  const left = typeof leftSeconds === 'number' && leftSeconds >= 0
    ? leftSeconds
    : Math.ceil(retry.nextInMs / 1000)
  return `第 ${retry.attempt} 次自动重试 · ${left} 秒后`
}

// —— 对话一轮失败后的手动重发（R-WB-225）——
//
// 上面那套是**取数**的自动重取：没人等着的后台请求，等得起 2/4/8 秒退避。
// 主对话是用户在等的那一轮，自动重发等于替他花一次模型调用，所以这里只给手动出口：
// 按钮什么时候可点、进行中写什么，都在这一处定；发送本身在 ai/chatClient.ts（retryTurn）。

/** 失败消息上的按钮文案（常态）。 */
export const CHAT_RETRY_LABEL = '重试这一轮'
/** 重发进行中的同一位置写的字：按钮还在、但不可点。 */
export const CHAT_RETRY_BUSY_LABEL = '重试中…'

/** 这条 AI 消息此刻能不能点重试：只有失败的那一轮，且没有别的轮在流式（一次只跑一轮）。 */
export function canRetryTurn(m: {status?: string} | null | undefined, streaming: boolean): boolean {
  return !streaming && m?.status === 'error'
}

/** 重发进行中时气泡头上那一句；没在重试时返回空串（常态由「生成中」那一句接手）。 */
export function chatRetryText(retried?: number | null): string {
  const n = typeof retried === 'number' && retried > 0 ? retried : 0
  return n ? `重试中（第 ${n} 次）` : ''
}

// —— 重发什么：界面与发送共用这一份判定（R-WB-225）——
//
/** 判定要用的字段（结构类型，便于直接单测，不拉整个 appState 进来）。 */
export interface ChatRetryMessage {
  id: string
  role: 'user' | 'ai'
  status?: string
  text: string
  refs: unknown[]
  /** 这一条是「批准计划后的续跑」：前面没有用户新话 */
  resume?: boolean
}

/** 重发要用的东西：发什么话、带哪些引用、上下文取到哪。 */
export interface ChatRetryPlan<M, R> {
  text: string
  refs: R[]
  history: M[]
}

/** 只有「最后一条、失败、没有别的轮在跑」才有得重发。
 *  返回 null 就是不能重发——界面据此不给按钮，发送据此不发请求，两边不会各说各的。 */
export function chatRetryPlan<M extends ChatRetryMessage, R = unknown>(list: M[], aiId: string): ChatRetryPlan<M, R> | null {
  const at = list.findIndex(m => m.id === aiId)
  if (at < 1 || at !== list.length - 1) return null
  const failed = list[at]
  if (!canRetryTurn(failed, list.some(m => m.status === 'streaming'))) return null
  if (failed.resume) return null
  const asked = list[at - 1]
  if (asked?.role !== 'user') return null
  // history 取「那句提问之前」的一段：提问本身由 startChat 拼在末尾，再带进去就重复了一遍
  return {text: asked.text, refs: asked.refs as R[], history: list.slice(0, at - 1)}
}
