import {createContext, useCallback, useContext, useEffect, useSyncExternalStore} from 'react'
import {QueryObserver} from '@tanstack/react-query'
import {queryClient} from './queryClient.ts'
import {localStamp, shortError} from '../lib/format.ts'
import type {PacketStatus} from './panels'
import {okState} from './feedState.ts'
import {
  RETRY_MAX,
  isBuildingError,
  isRetryableError,
  retryDelayMs,
  timeoutForFeed,
  withTimeout,
  type RetryState,
} from './retry.ts'

// 共享投影：同一 key 只有一个轮询源，组件视图与 snapshot() 读同一份已派生的结果（派生量只算一次）。
// 刷新失败时保留上一份数据并标出错误（「有缓存失败」），不清空成空白。

export type Quality = 'loading' | 'ok' | 'partial' | 'error'

/** 质量 → 包状态（契约 §4 / C06 五态）：本次失败但手里有上一份算 stale，什么都没有才算 unavailable；
 *  上游成功、但目标集合真实为空（0 条）算 empty——「空」与「没取到」不互换。
 *  empty 只在 ok 上生效：partial 表示还有一路失败，不能替它宣称「干净的空」；stale 是旧数据，
 *  旧数据即便为空也仍要标出「这不是本轮」。 */
export function packetStatus(q: Quality, hasData: boolean, empty = false): PacketStatus {
  if (q === 'ok') return empty && hasData ? 'empty' : 'ok'
  if (q === 'partial') return 'partial'
  if (q === 'error' && hasData) return 'stale'
  return 'unavailable'
}

export interface FeedState<T> {
  data: T | null
  /** 行情时点：供应商给的行情时间。取不到就是 null，不拿取数时刻顶替。 */
  asOf: string | null
  /** 该份数据的取数时刻：源已给则保留；新包无源时刻时可补本机收包时间，永远不当行情时点用。 */
  fetchedAt: string | null
  quality: Quality
  error: string | null
  /** 最近一次抛出的错误，供投影读取结构化失败详情。 */
  errorCause?: unknown
  /** 这条投影的共享 key：界面上的「刷新」按钮据此只重取这一条（合成态可能没有）。 */
  key?: string
  /** 自动重试进度（R-WB-123）：不在重试时为 null。 */
  retry?: RetryState | null
  /** 正在建全市场快照时的进度说明（不是错误）：只有一次都没取到过才走这条路（R-WB-160）。 */
  building?: string | null
  /** 包括手动刷新；质量与旧数据保持原样，取数中不冒充已经成功。 */
  refreshing?: boolean
}

export interface FeedResult<T> {
  data: T
  partial?: string | null
  asOf?: string | null
  /** 后端本轮失败但带回旧缓存；仍显示该包，统一转换成 error + 有数据（C06 stale）。 */
  stale?: boolean
  /** 上游原始取数时刻；旧包不以当前浏览器收包时刻覆盖。未提供的旧时刻保持未知。 */
  fetchedAt?: string | null
  /** 明确的来源失败才重试；普通 partial（历史缺项、固定不支持）不自动重取。 */
  retryError?: string | null
}

/** PanelFrame 提供作用域；任何使用 useFeed 的子组件自动登记，不维护面板类型到 key 的第二张表。 */
export const FeedScope = createContext<((key: string) => () => void) | null>(null)

type FeedLoader<T> = () => Promise<FeedResult<T>>
type FeedKey = readonly ['feed', string]

interface SubscriberConfig<T> {
  load: FeedLoader<T>
  intervalMs: () => number
  timeoutMs: number
}

interface Entry<T> {
  queryKey: FeedKey
  configs: SubscriberConfig<T>[]
  lastConfig: SubscriberConfig<T>
  release?: ReturnType<typeof setTimeout>
  observer?: FeedObserver<T>
  stop?: () => void
  pendingLoads: number
  loads: number
  manual: boolean
  again: 'manual' | 'automatic' | null
}

type FeedObserver<T> = QueryObserver<FeedState<T>, FeedFailure<T>, FeedState<T>, FeedState<T>, FeedKey>

const feeds = new Map<string, Entry<unknown>>()
const listeners = new Map<string, Set<() => void>>()
const EMPTY: FeedState<never> = {data: null, asOf: null, fetchedAt: null, quality: 'loading', error: null}
/** 单次取数上限的验收开关：`?wb_feed_timeout=300` 压到几百毫秒（同 `?wb_kline_fail` 的既有约定，
 *  不带参数不生效），用来验「超时 → 自动重取」与「桥挂住也要报错」两条路径。
 *  设了就盖住每条 feed 自己的上限，60 秒的快照类也一起压。 */
const OVERRIDE_TIMEOUT_MS = (() => {
  const raw = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('wb_feed_timeout') : null
  const n = raw == null ? NaN : Number(raw)
  return Number.isFinite(n) && n >= 1 ? n : null
})()

// 全局版本号：只要有任何一份投影更新就 +1。组件库/引用菜单这类「读 snapshot 但自己不订阅 feed」
// 的地方靠它重算，否则时点会停在首次渲染那一刻。
let version = 0
const versionSubs = new Set<() => void>()

// Query owns both the latest usable packet and its presentation state. Selectors and
// non-React consumers read that same object, including stale data during a failed retry.
queryClient.getQueryCache().subscribe(event => {
  if (event.type !== 'updated' || event.query.queryKey[0] !== 'feed') return
  const key = event.query.queryKey[1]
  if (typeof key !== 'string') return
  const e = feeds.get(key)
  if (!e) return
  if (event.query.state.fetchStatus === 'idle') e.manual = false
  if (event.action.type === 'success') {
    version += 1
    listeners.get(key)?.forEach(fn => fn())
    versionSubs.forEach(fn => fn())
  }
  if (event.query.state.fetchStatus === 'idle' && e.again) {
    // Start after Query has finished publishing the current result.
    queueMicrotask(() => {
      if (e.configs.length && e.again && queryClient.getQueryState(e.queryKey)?.fetchStatus === 'idle') {
        start(e, e.again === 'manual')
      }
    })
  }
})

/** 订阅全局投影版本，供只读 snapshot 的组件重算。 */
export function useFeedTick(): number {
  const subscribe = useCallback((fn: () => void) => {
    versionSubs.add(fn)
    return () => { versionSubs.delete(fn) }
  }, [])
  const get = useCallback(() => version, [])
  return useSyncExternalStore(subscribe, get, get)
}

function read<T>(e: Entry<T>): FeedState<T> {
  return queryClient.getQueryData<FeedState<T>>(e.queryKey) ?? EMPTY
}

function publish<T>(e: Entry<T>, next: FeedState<T>) {
  queryClient.setQueryData(e.queryKey, next)
}

function hiddenWithData<T>(e: Entry<T>): boolean {
  return typeof document !== 'undefined' && document.hidden && read(e).data != null
}

class FeedFailure<T> extends Error {
  state: FeedState<T>
  retryable: boolean

  constructor(state: FeedState<T>, retryable: boolean) {
    super(state.error ?? undefined)
    this.state = state
    this.retryable = retryable
  }
}

async function loadFeed<T>(e: Entry<T>, signal: AbortSignal): Promise<FeedState<T>> {
  const prev = read(e)
  if (hiddenWithData(e)) return prev
  const retry = prev.retry
  const backingOff = retry && !retry.exhausted && retry.nextInMs != null
  if (backingOff) e.manual = false
  const current = {...prev, refreshing: true, retry: backingOff ? {...retry, nextInMs: null} : retry}
  const config = e.configs.at(-1) ?? e.lastConfig
  const timeout = e.configs.reduce((max, cfg) => Math.max(max, cfg.timeoutMs), config.timeoutMs)
  e.loads += 1
  e.pendingLoads += 1
  publish(e, current)

  try {
    const got = await withTimeout(config.load(), timeout, signal)
    const next = {...okState(current, got, localStamp()), refreshing: false}
    if (got.retryError || got.stale) throw new FeedFailure({...next, retry: current.retry}, true)
    return next
  } catch (err) {
    if (err instanceof FeedFailure) throw err
    const msg = shortError(err)
    if (isBuildingError(err) && current.data == null) {
      return {...current, quality: 'loading', error: null, errorCause: undefined, building: msg, retry: null, refreshing: false}
    }
    throw new FeedFailure({...current, quality: 'error', error: msg, errorCause: err, building: null, refreshing: false}, isRetryableError(err))
  } finally {
    e.pendingLoads -= 1
  }
}

function publishFailure<T>(e: Entry<T>, failures: number, failure: FeedFailure<T>): boolean {
  const exhausted = failure.retryable && (failures >= RETRY_MAX || !!failure.state.retry?.exhausted)
  const attempt = Math.min(failures + 1, RETRY_MAX)
  const retry = failure.retryable
    ? {attempt: exhausted ? RETRY_MAX : attempt, max: RETRY_MAX, nextInMs: exhausted ? null : retryDelayMs(attempt), exhausted}
    : null
  if (retry && e.again === 'manual') e.again = null
  e.manual = false
  publish(e, {...failure.state, retry})
  // A dataset commit ends this retry cycle after the current bridge read has settled.
  return failure.retryable && !exhausted && e.again !== 'automatic'
}

function pollInterval<T>(e: Entry<T>, state: FeedState<T> | undefined, fetchStatus: string): number | false {
  if (!e.configs.length || fetchStatus !== 'idle') return false
  if (state?.retry?.exhausted && state.data === null && state.quality !== 'partial') return false
  const delays = e.configs.map(cfg => cfg.intervalMs()).filter(ms => Number.isFinite(ms) && ms > 0)
  return delays.length ? Math.min(...delays) : false
}

function observerFor<T>(e: Entry<T>): FeedObserver<T> {
  return e.observer ??= new QueryObserver(queryClient, {
    queryKey: e.queryKey,
    queryFn: ({signal}) => loadFeed(e, signal),
    retry: (failures, error) => publishFailure(e, failures, error),
    retryDelay: failures => retryDelayMs(failures + 1),
    refetchInterval: query => pollInterval(e, query.state.data, query.state.fetchStatus),
  })
}

function start<T>(e: Entry<T>, manual: boolean, clearRecovery = true) {
  e.again = null
  if (hiddenWithData(e)) return
  if (clearRecovery) {
    // Cancelling the local wait also revokes the old bridge call's ability to commit.
    // An HTTP response may still arrive asynchronously.
    void queryClient.cancelQueries({queryKey: e.queryKey, exact: true})
    const current = read(e)
    publish(e, {...current, retry: null, building: manual ? null : current.building, refreshing: false})
  }
  e.manual = manual
  void observerFor(e).refetch({cancelRefetch: false})
}

/** 只读诊断，供验收脚本观察订阅与重试。 */
export function feedStats(): {key: string; users: number; inflight: boolean; attempt: number; retryPending: boolean; loads: number; pendingLoads: number}[] {
  return [...feeds].map(([key, e]) => {
    const state = read(e)
    return {key, users: e.configs.length, inflight: !!state.refreshing, attempt: state.retry?.attempt ?? 0,
      retryPending: state.retry?.nextInMs != null, loads: e.loads, pendingLoads: e.pendingLoads}
  })
}

/** 只读当前值，给 snapshot() 用；冷 key 返回 loading 空态。 */
export function peekFeed<T>(key: string): FeedState<T> {
  return queryClient.getQueryData<FeedState<T>>(['feed', key]) ?? EMPTY
}

export function refreshFeed(key: string): void {
  const e = feeds.get(key)
  if (!e) return
  // Repeated clicks share the manual read, with at most one follow-up.
  if (e.manual && read(e).refreshing) { e.again ??= 'manual'; return }
  start(e, true)
}

export function refreshActiveFeed(key: string): void {
  const e = feeds.get(key)
  if (!e?.configs.length) return
  if (read(e).refreshing) { e.again ??= 'manual'; return }
  refreshFeed(key)
}

/** Read committed data without interrupting an in-flight load. */
export function wakeActiveFeeds(match: (key: string) => boolean): void {
  feeds.forEach((e, key) => {
    if (!e.configs.length || !match(key)) return
    if (read(e).refreshing) e.again = 'automatic'
    else start(e, false)
  })
}

export function refreshAllFeeds(): void {
  feeds.forEach((e, key) => {
    if (e.configs.length) refreshFeed(key)
  })
}

/** 交易时段切换后让 observer 重算定时轮询；当前请求与退避不受影响。 */
export function rescheduleFeeds(key?: string): void {
  feeds.forEach((e, id) => {
    if (key && key !== id) return
    if (e.stop && e.observer) e.observer.setOptions(e.observer.options)
  })
}

/** 状态订阅可以在首次取数前注册，也可以独立于取数订阅释放。 */
export function subscribeFeed(key: string, listener: () => void): () => void {
  const subs = listeners.get(key) ?? new Set<() => void>()
  listeners.set(key, subs)
  subs.add(listener)
  return () => {
    subs.delete(listener)
    if (!subs.size && listeners.get(key) === subs) listeners.delete(key)
  }
}

export function retainFeed<T>(key: string, load: FeedLoader<T>, intervalMs: () => number, timeoutMs?: number): () => void {
  const config = {load, intervalMs, timeoutMs: timeoutForFeed(timeoutMs, OVERRIDE_TIMEOUT_MS)}
  let e = feeds.get(key) as Entry<T> | undefined
  if (!e) {
    e = {queryKey: ['feed', key], configs: [], lastConfig: config, pendingLoads: 0, loads: 0, manual: false, again: null}
    publish(e, {...EMPTY, key})
    feeds.set(key, e as Entry<unknown>)
  }
  const entry = e
  clearTimeout(entry.release)
  entry.release=undefined
  entry.configs.push(config)
  entry.lastConfig = config
  const observer = observerFor(entry)
  if (!entry.stop) {
    entry.stop = observer.subscribe(() => {})
    start(entry, false, false)
  } else {
    observer.setOptions(observer.options)
  }
  return () => {
    const index = entry.configs.indexOf(config)
    if (index < 0) return
    entry.configs.splice(index, 1)
    if (entry.configs.length) {
      entry.lastConfig = entry.configs.at(-1)!
      observer.setOptions(observer.options)
      return
    }
    function release(){
      if(entry.configs.length || feeds.get(key)!==entry)return
      entry.again = null
      entry.manual = false
      entry.stop?.()
      entry.stop = undefined
      void queryClient.cancelQueries({queryKey: entry.queryKey, exact: true})
      publish(entry, {...read(entry), retry: null, refreshing: false})
      if (/^(web:|sparks:|cons-sparks:|anomaly:hist:|news-policy:)/.test(key) && !listeners.has(key)) {
        feeds.delete(key)
        queryClient.removeQueries({queryKey: entry.queryKey, exact: true})
      }
    }
    // Tab switches remount panels. Keep the same dated observer briefly so
    // both pending and completed requests survive a round trip.
    if(key.startsWith('web:desk:') || key.startsWith('web:chart:'))entry.release=setTimeout(release,45000)
    else release()
  }
}

export function useFeed<T>(key: string | null, load: FeedLoader<T>, intervalMs: () => number, timeoutMs?: number): FeedState<T> {
  const scope = useContext(FeedScope)
  useEffect(() => key && scope ? scope(key) : undefined, [key, scope])
  useEffect(() => {
    if (!key) return
    return retainFeed(key, load, intervalMs, timeoutMs)
    // load / intervalMs / timeoutMs 由调用方按 key 决定，key 变化才重建订阅
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const subscribe = useCallback((fn: () => void) => {
    if (!key) return () => {}
    return subscribeFeed(key, fn)
  }, [key])
  const get = useCallback(() => (key ? peekFeed<T>(key) : (EMPTY as FeedState<T>)), [key])
  return useSyncExternalStore(subscribe, get, get)
}

// The app refreshes the snapshot first. Children subscribe to its as-of key.
