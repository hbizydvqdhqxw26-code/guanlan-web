// 涨跌分布的纯逻辑：内容块清单、未知与 0 的分界、占比/条宽、近十日合并。
// 不碰 DOM/React；跨零点、缺字段、total=0 都能直接跑单测。
// 数值与日期统一走 lib（零运行时依赖，Node 的 --experimental-strip-types 同样能跑）。

import type {BlockSpec} from '../../core/tier'
import {normalizeAsOf} from '../../lib/contract.ts'
import {num, shortDate} from '../../lib/format.ts'
import {shanghaiClock} from '../../lib/tradingWindow.ts'
import type {BreadthHeatDay} from '../../views/BreadthHeatStrip'
import type {DistributionBin} from '../../views/DistributionStrip'

export interface BinIn {
  key: string
  label: string
  direction: 'up' | 'down' | 'flat'
  count: number | null
}

/** 当日快照（已从 Go 的数字键转成视图用的 camelCase）。 */
export interface OverviewIn {
  up: number | null
  down: number | null
  flat: number | null
  sample: number | null
  limitUp: number | null
  limitDown: number | null
  median: number | null
  bins: BinIn[]
  date: string | null
  asOf: string | null
  stale: boolean
  error: string | null
  quoted: number | null
  universe: number | null
}

/** 历史一行；live 表示这行是当日实时快照合并进来的。 */
export interface DayIn {
  share?:number|null
  date: string
  up: number | null
  down: number | null
  flat: number | null
  sample: number | null
  source: string
  status: string
  asOf?: string | null
  fetchedAt?: string | null
  universe?: number | null
  quoted?: number | null
  note?: string | null
  phase?: 'close' | 'intraday' | 'mixed' | null
  live?: boolean
  label?: string
}

export interface Counts {
  up: number | null
  down: number | null
  flat: number | null
  /** 三者都取到才算已知；任一缺失就不能拿部分和冒充 */
  known: boolean
}

// —— 内容块清单（规范 v2.1 §7.2）——
// 尺寸行为都在这份声明里：BreadthView 用 core/tier.ts 的 fitBlocks 按当前内容盒实时判定，
// 不再写 tierOf / showHistory 这类档阈值；「宽 / 中 / 窄」只留给截图命名。
// 每块先试首选形态，放不下依次试 variants：**先缩小**（字号降一档、条变细、行高降一档），
// **再换排版**（一行只留涨/跌、四列改三列、一行拆两行），都放不下才退摘要 / 整块不画。
// 高度按浏览器实测（src 里的样式一改就要重量）：
//   行高 18（h-[18px]）· 小节标题 20.94（11px 行 + pt-1）· 列头 15.94（11px 一行）
//   · 来源分隔 17.94（1px 虚线 + pt-px + 11px 一行）· 段底 4（pb-1）· 摘要区下边框 1
//   · 核心数 20px 一行 29、16px 一行 23.19、16px 两行 48.38 · 正文 11px 一行 15.94。
// 每块的最小高度取实测值的上取整；块与块之间的间距（mt-1 = 4）算进下一块。
// 顺序即优先级：指标格 → 占比条 → 涨停/跌停/样本 → 当日 11 档 → 近十日 → 页脚。
export const ROW_H = 18
export const TITLE_H = 21
export const COLHEAD_H = 16
export const SEP_H = 18
export const PAD_B = 4

/** 核心指标格：上涨/平盘/下跌家数 + 涨跌中位数四个 MetricCell。
 *  首选一行四格（标签 11 + 大字 20 + 昨值 10.5 + 分位行 13 ≈ 65 高）；宽度不够换两列两行，再窄换一项一行。
 *  高度不足 71 时整块让位：放不下「标签 + 今日 + 昨值 + 分位」四行，不再保留旧的 40 高缩小档
 *  （占比条与涨停/跌停仍在）。宽高按浏览器实测（样式一改就要重量）：2026-11-14 加分位行后
 *  单格由 57 实测为 70，四格一行 58 → 71、两列两行 122 → 148；一项一行用单行形态，不含分位，不变。 */
export const METRICS_BLOCK: BlockSpec = {
  id: 'metrics',
  minW: 344,
  minH: 71,
  // lean / compact-lean：高度只够旧版三行时不画分位行（说明仍进悬停）
  variants: [
    {id: 'lean', minW: 344, minH: 58},
    {id: 'compact', minW: 176, minH: 148},
    {id: 'compact-lean', minW: 176, minH: 122},
    {id: 'stack', minW: 92, minH: 120},
  ],
}
/** 占比条：4px 上间距 + 6px 条。高度不够时缩成 4px 条（仍是一整条，不是残片）。 */
export const RATIO_BLOCK: BlockSpec = {
  id: 'ratio',
  minW: 80,
  minH: 10,
  variants: [{id: 'compact', minW: 80, minH: 8}],
}
/** 涨停 / 跌停 / 样本一行 11px：4 + 16.94，取 21（中位数已移到指标格，不再占这一行）。
 *  变体：lean 去掉样本；wrapped 一项一行（窄到 60 也读得下）。 */
export const META_BLOCK: BlockSpec = {
  id: 'meta',
  minW: 170,
  minH: 21,
  variants: [
    {id: 'lean', minW: 108, minH: 21},
    {id: 'wrapped', minW: 60, minH: 40},
  ],
}
/** 当日 11 档：标题 20.94 + 段底 4 + 11×18 = 222.94，取 223；分布少一档就不完整，全有全无。
 *  高度不够时缩小行高 18→16（11px 文字实测 15.94，16px 行放得下）→ 201。 */
export const BINS_BLOCK: BlockSpec = {
  id: 'bins',
  minW: 210,
  rows: {headH: TITLE_H + PAD_B, rowH: ROW_H, minRows: 11, maxRows: 11},
  variants: [{id: 'compact', minW: 210, rows: {headH: TITLE_H + PAD_B, rowH: 16, minRows: 11, maxRows: 11}}],
}
/** 近十日：标题 20.94 + 列头 15.94 + 段底 4 + 至少一条来源分隔 17.94 + 至少 3 行 18 = 112.8，
 *  再加上与上方块之间的 1px 分隔线，取 114；
 *  首选四列（日期 / 样本 / 条 / 涨平跌）要 280 宽，换排版成三列（日期 / 条 / 涨跌）只要 170；
 *  只剩一行的高度时退摘要「近十日 · 共 N 日」，一行都不完整就不画。 */
export const HISTORY_HEAD_H = TITLE_H + COLHEAD_H + PAD_B + SEP_H + 1
export const HISTORY_BLOCK: BlockSpec = {
  id: 'history',
  minW: 280,
  rows: {headH: HISTORY_HEAD_H, rowH: ROW_H, minRows: 3, maxRows: 10},
  variants: [{id: 'narrow', minW: 170}],
  summary: {minW: 170, minH: TITLE_H + 1},
}
/** 近十日四列（含样本列）需要的最小宽度：日期 44 + 样本 48 + 条 ≥40 + 涨平跌 108 + 间距/内距。 */
export const HISTORY_WIDE_MIN_W = HISTORY_BLOCK.minW
/** 页脚：两槽位一行 11px + 上边框，实测 28；宽 180 以下放不下（旧实现 tiny 不出页脚）。 */
export const FOOT_BLOCK: BlockSpec = {id: 'foot', minW: 180, minH: 28}

export const BLOCKS: readonly BlockSpec[] = [
  METRICS_BLOCK,
  RATIO_BLOCK,
  META_BLOCK,
  BINS_BLOCK,
  HISTORY_BLOCK,
  FOOT_BLOCK,
]

/** 正文分栏：左列 11 档、右列四列近十日，比例与 BreadthView 的 grid（1.05fr : 1fr）一致；
 *  rightW 扣掉两列之间的 1px 竖线。两列都达到各自最小宽度才并排（two），否则竖向叠放。 */
export function columns(w: number): {leftW: number; rightW: number; two: boolean} {
  const leftW = Math.max(0, Math.floor((w * 105) / 205))
  const rightW = Math.max(0, w - leftW - 1)
  return {leftW, rightW, two: w > 0 && leftW >= BINS_BLOCK.minW && rightW >= HISTORY_WIDE_MIN_W}
}

/** 近十日在 allocH 高度里能完整显示几行（至少 minRows）。
 *  来源分隔行按实际数据算；放不下时从最旧的一行减，绝不留半行。
 *  返回 0 表示连最小行数都放不下，调用方退摘要或整块不画。 */
export function historyRows(allocH: number, wanted: number, days: readonly DayIn[]): number {
  const {minRows, maxRows, rowH} = HISTORY_BLOCK.rows!
  const cap = Math.min(Math.max(0, wanted), maxRows, days.length)
  for (let show = cap; show >= minRows; show--) {
    const slice = days.slice(days.length - show)
    const seps = slice.reduce((s, _, i) => s + (segBefore(slice, i) ? 1 : 0), 0)
    if (HISTORY_HEAD_H + show * rowH + seps * SEP_H <= allocH) return show
  }
  return 0
}

export function countsOf(ov: OverviewIn | null): Counts {
  const up = num(ov?.up)
  const down = num(ov?.down)
  const flat = num(ov?.flat)
  return {up, down, flat, known: up != null && down != null && flat != null}
}

/** 样本数优先用后端给的；为 0/缺失时才退回三者之和，三者不全就是 null。 */
export function sampleOf(ov: OverviewIn | null, c: Counts): number | null {
  const s = num(ov?.sample)
  if (s != null && s > 0) return s
  return c.known ? (c.up as number) + (c.down as number) + (c.flat as number) : null
}

/** 占比分母；计数未知时是 null（不画占比条）。 */
export function totalOf(c: Counts): number | null {
  return c.known ? (c.up as number) + (c.down as number) + (c.flat as number) : null
}

/** total 为 0/未知时返回 0，不做除零。 */
export function pctOf(v: number | null, total: number | null): number {
  if (v == null || total == null || total <= 0) return 0
  return (v / total) * 100
}

export function binMax(bins: readonly BinIn[]): number {
  return Math.max(1, ...bins.map(b => num(b.count) ?? 0))
}

export function dayMax(days: readonly DayIn[]): number {
  return Math.max(1, ...days.map(d => num(d.sample) ?? 0))
}

function dateOf(ov: OverviewIn | null): string | null {
  const sourceDate = normalizeAsOf(ov?.date) ?? normalizeAsOf(ov?.asOf)
  return sourceDate?.split(' ')[0] ?? null
}

/**
 * 当日实时快照追加/替换历史里的同一天，按日期升序只留最近 10 行。
 * 跨零点后快照仍是上一交易日：只有 date 等于今天才写「今日」。
 * 计数未知（缺字段）时不合并当日，宁可少一行也不写 0。
 */
export function mergeDays(
  hist: readonly DayIn[],
  ov: OverviewIn | null,
  c: Counts,
  sample: number | null,
  now = new Date(),
): DayIn[] {
  const list = hist.slice()
  const date = dateOf(ov)
  if (ov && c.known && date && sample != null && sample > 0) {
    const today = shanghaiClock(now).date
    const live: DayIn = {
      date,
      up: c.up,
      down: c.down,
      flat: c.flat,
      sample,
      source: '实时快照',
      status: ov.stale ? 'partial' : 'ok',
      live: true,
      label: date === today ? '今日' : shortDate(date),
    }
    const i = list.findIndex(x => x.date === date)
    if (i >= 0 && list[i].phase !== 'close') list[i] = live
    else if (i < 0) list.push(live)
  }
  list.sort((a, b) => String(a.date).localeCompare(String(b.date)))
  return list.slice(-10)
}

export function historyCount(days: readonly DayIn[]): number {
  return days.filter(d => !d.live).length
}

/** 保留日线历史与按日线重建两种来源的区别。 */
export function historySourceName(source: string): string {
  switch (source) {
    case 'tickflow_daily_history': return 'TickFlow 历史日线'
    case 'tickflow_daily_reconstruction': return 'TickFlow 日线重建'
    case 'tushare_daily': return 'Tushare 日线'
    case 'sina_hs_a': return '新浪沪深 A 股行情'
    default: return source
  }
}

/** 来源变化处插一条分隔标签（本地批次 vs 实时快照）。 */
export function segBefore(days: readonly DayIn[], i: number): boolean {
  const d = days[i]
  if (!d || d.live) return false
  if (i === 0) return true
  return days[i - 1].source !== d.source
}

// —— 盘中对比（《现有组件换画法》·涨跌分布）——
// 这两块是「余量块」：只在正文（11 档 / 近十日）的最小高度之外还有空余时才出，排在头部与正文之间；
// 不进 BLOCKS（BLOCKS 是缩容的必选清单），窄格、矮格的画法完全不变。

/** 上涨家数今天 vs 昨日同期：标题行 16 + 图 44 + 时间轴 14 + 上下内距与边框，2026-11-15 浏览器实测 90，取 92。 */
export const UPLINE_BLOCK: BlockSpec = {id: 'upline', minW: 200, minH: 92}
/** 分市场上涨占比 + 两端家数：标题一行 + 四格条，实测 53，取 54；宽 360 以下标题行会折成两行，不出。 */
export const MARKETS_BLOCK: BlockSpec = {id: 'markets', minW: 360, minH: 54}

export interface PulseRowIn {
  time: string
  up: number | null
  down: number | null
  flat: number | null
  bins?: number[] | null
}

/** 前一交易日与「今天最新一格」同一时刻的留存行：同钟点优先，没有就取不晚于它的最后一格。 */
export function prevAligned(today: readonly PulseRowIn[] | null | undefined, prev: readonly PulseRowIn[] | null | undefined): PulseRowIn | null {
  const last = today?.length ? today[today.length - 1] : null
  if (!last || !prev?.length) return null
  let hit: PulseRowIn | null = null
  for (const r of prev) if (r.time <= last.time) hit = r
  return hit
}

/** 上涨占比（百分数）：涨 ÷（涨 + 平 + 跌）。任一未知或合计为 0 返回 null。 */
export function upShare(up: number | null | undefined, flat: number | null | undefined, down: number | null | undefined): number | null {
  if (up == null || flat == null || down == null) return null
  const t = up + flat + down
  return t > 0 ? (up / t) * 100 : null
}

/** 11 档里「涨超 5%」与「跌超 5%」的家数（按 Go 分档：涨停、>7%、5%~7% / -5%~-7%、<-7%、跌停）。 */
const BIG_UP = new Set(['limit_up', 'gt7', '5_7'])
const BIG_DOWN = new Set(['n5_n7', 'lt_n7', 'limit_down'])
const BIN_KEYS = ['limit_up', 'gt7', '5_7', '2_5', '0_2', 'flat', '0_n2', 'n2_n5', 'n5_n7', 'lt_n7', 'limit_down']

export function bigMoves(bins: readonly {key: string; count: number | null}[], prevBins: readonly number[] | null | undefined): {
  up: number | null; down: number | null; prevUp: number | null; prevDown: number | null
} {
  const sum = (keys: Set<string>) => {
    let t = 0
    for (const b of bins) {
      if (!keys.has(b.key)) continue
      if (b.count == null) return null
      t += b.count
    }
    return bins.length ? t : null
  }
  const prevSum = (keys: Set<string>) => (prevBins && prevBins.length === BIN_KEYS.length
    ? BIN_KEYS.reduce((t, k, i) => (keys.has(k) ? t + prevBins[i] : t), 0)
    : null)
  return {up: sum(BIG_UP), down: sum(BIG_DOWN), prevUp: prevSum(BIG_UP), prevDown: prevSum(BIG_DOWN)}
}

/** 昨日同刻某一档的家数（与今天的 bins 按 key 对齐；留存缺 11 档时为 null）。 */
export function prevBinCount(key: string, prevBins: readonly number[] | null | undefined): number | null {
  const i = BIN_KEYS.indexOf(key)
  return i >= 0 && prevBins && prevBins.length === BIN_KEYS.length ? prevBins[i] : null
}

const SHORT_BIN_LABELS: Record<string, string> = {
  limit_down: '跌停',
  lt_n7: '<-7',
  n5_n7: '-5',
  n2_n5: '-2',
  '0_n2': '-0',
  flat: '0',
  '0_2': '+0',
  '2_5': '+2',
  '5_7': '+5',
  gt7: '>7',
  limit_up: '涨停',
}

/** 将从涨停→跌停排列的 11 档翻转为跌停→涨停（左跌右涨），并对齐昨日同刻分档家数。 */
export function toDistributionBins(
  bins: readonly BinIn[],
  prevBins: readonly number[] | null | undefined,
): DistributionBin[] {
  const ordered = [...bins].reverse()
  return ordered.flatMap(b => b.count == null ? [] : [{
    key: b.key,
    label: b.label,
    shortLabel: SHORT_BIN_LABELS[b.key] ?? b.label,
    count: b.count,
    prevCount: prevBinCount(b.key, prevBins),
    tone: b.direction,
  }])
}

/** 将历史广度记录转为紧凑近 10 日强弱热力块输入。 */
export function toHeatDays(days: readonly DayIn[]): BreadthHeatDay[] {
  return days
    .filter(d => d.up != null && d.down != null && d.flat != null)
    .map(d => ({
      date: d.date,
      label: d.live ? (d.label || shortDate(d.date)) : shortDate(d.date),
      up: d.up as number,
      flat: d.flat as number,
      down: d.down as number,
      sample: d.sample ?? ((d.up as number) + (d.flat as number) + (d.down as number)),
      ...(d.share != null ? { share:d.share } : {}),
      live: d.live,
      partial: d.status === 'partial',
      sourceLabel: historySourceName(d.source),
    }))
}
