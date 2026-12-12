// 日K 组件的周期与复权口径（R-WB-062 / 卡 WB-PORT-12）：纯逻辑，不 import React/DOM/取数，
// `node --experimental-strip-types` 可直接单测（period.test.mjs）。
//
// 复权口径按实际命中源写（卡面第 5 条），不默认标前复权：
// - tdx-mac（A股）/ tdx / eastmoney：请求里带前复权参数 → 前复权；
// - tencent：按实际返回的分支判定；旧回包缺少分支信息时口径未知；
// - sina：K 线接口没有复权参数，2026-11-08 实测返回不复权（同日收盘与东财 fqt=0 完全相等、
//   与 fqt=1 不同）→ 不复权；
// - 港美股/中证指数/海外指数：回退链先走 ExKLine2（协议不支持复权，固定不复权），
//   东财降级源才支持 fqt → 同一个 source 名要结合代码才判得准（tdx-mac 在两类市场口径不同）；
// - 认不出的新源 → 口径未知。
// 周/月档与日档共用同一组复权请求参数，口径结论按源沿用（端点实测记录见本卡回执）。

import {normalizeAsOf, normalizeCode, thsBoardID} from '../../lib/contract.ts'
import {isIndexCode} from '../../lib/minuteSeries.ts'

export type MinutePeriod = '1' | '5' | '15' | '30' | '60'
export type Period = '101' | '102' | '103' | MinutePeriod

/** 结果侧的复权口径：unknown 只用于展示，绝不冒充 qfq。 */
export type AdjustResult = 'qfq' | 'hfq' | 'none' | 'unknown'

export interface PeriodOption {
  klt: Period
  /** 页脚/弹窗里的周期名 */
  name: string
  short: string
  title: string
}

export const MINUTE_PERIODS: readonly MinutePeriod[] = ['1', '5', '15', '30', '60']
export const isMinutePeriod = (klt: Period): klt is MinutePeriod => (MINUTE_PERIODS as readonly Period[]).includes(klt)

export const PERIODS: readonly PeriodOption[] = [
  {klt: '101', name: '日线', short: '日', title: '日K'},
  {klt: '102', name: '周线', short: '周', title: '周K'},
  {klt: '103', name: '月线', short: '月', title: '月K'},
  ...MINUTE_PERIODS.map(klt => ({klt, name: `${klt}分钟线`, short: `${klt}分钟`, title: `${klt}分钟K线`})),
]

export const DEFAULT_PERIOD: Period = '101'

export function isPeriod(v: unknown): v is Period {
  return PERIODS.some(p => p.klt === v)
}

/** params.klt → 周期，老存档缺省或非法值按日线。 */
export function periodOf(v: unknown): Period {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : ''
  return isPeriod(s) ? s : DEFAULT_PERIOD
}

export function periodOption(klt: Period): PeriodOption {
  return PERIODS.find(p => p.klt === klt) ?? PERIODS[0]
}

export const periodName = (klt: Period): PeriodOption['name'] => periodOption(klt).name
export const periodTitle = (klt: Period): PeriodOption['title'] => periodOption(klt).title

/** 普通分钟线目前用已验的沪深证券原生链。其他标的保留日、周、月。 */
export function supportsLivePeriod(code: string, klt: Period): boolean {
  if (thsBoardID(code)) return klt === '101'
  const exchange = isMinutePeriod(klt) ? normalizeCode(code)?.slice(0, 2) : null
  return !isMinutePeriod(klt) || exchange === 'sh' || exchange === 'sz' || exchange === 'bj'
}

export function liveBarTime(raw: unknown, klt: Period): {day: string; time?: string} | null {
  const asOf = normalizeAsOf(raw)
  if (!asOf) return null
  const day = asOf.slice(0, 10)
  if (!isMinutePeriod(klt)) return {day}
  const time = asOf.slice(11, 16)
  return time ? {day, time} : null
}

export const barCategory = (bar: {day: string; time?: string}) => bar.time ? `${bar.day} ${bar.time}` : bar.day

const SOURCE_LABEL: Record<string, string> = {
  'tdx-mac': '通达信', 'tdx-mac-ex': '通达信', tdx: '通达信',
  'tdx-cache': '通达信本地日线',
  'tdx-online': '通达信在线历史日线',
  'tdx-index-cache': '通达信本地指数日线',
  'tdx-index-online': '通达信在线指数日线',
  eastmoney: '东财', sina: '新浪', tencent: '腾讯', tickflow: 'TickFlow', fuyao: '扶摇', mock: '合成行情（样板）',
  'sample-aligned': '本地行情归档',
  'sample-adjust-simulated': '复权演示（样板）',
  'sample-minute-simulated': '合成分钟线（样板）',
  'sample-sector-simulated': '模拟板块 K 线（样板）',
  'sample-sina-missing-fields': '缺字段场景（样板）',
}
export const sourceLabel = (source: string) => SOURCE_LABEL[source] ?? (source || '未知来源')

export function klineSourceStatusLabel(source: string, cached?: boolean, provisional?: boolean): string {
  return [sourceLabel(source), cached ? '缓存' : '', provisional ? '末根暂定' : ''].filter(Boolean).join(' · ')
}

export function isTDXDailyHistorySource(source: string): boolean {
  return source === 'tdx-cache' || source === 'tdx-online'
}

export function isDomesticIndex(code: string): boolean {
  const normalized = normalizeCode(code)
  return normalized !== null && isIndexCode(normalized)
}

export function isDomesticEtf(code: string): boolean {
  const normalized = normalizeCode(code)
  return normalized !== null && /^(sh(?:51|56|58)|sz15)\d{4}$/.test(normalized)
}

export function isBoardCode(code: string): boolean {
  const raw = String(code ?? '').trim()
  if (!raw) return false
  if (thsBoardID(raw)) return true
  return /^(?:90\.)?bk\d{4}$/i.test(raw)
}

export function canCompareMinuteSources(klt: Period, stock: string, index: string, adjust: AdjustResult, indexAdjust?: AdjustResult): boolean {
  if (!stock || !index || adjust !== 'none' || indexAdjust !== 'none') return false
  if (stock === index) return true
  // Verified native Shanghai bar clocks for Sina and Tencent on 5/15/30/60 minute data.
  return klt !== '1' && ((stock === 'sina' && index === 'tencent') || (stock === 'tencent' && index === 'sina'))
}

/** 「周期 · 口径」：adjustText 为空时只写周期（页脚、区间统计页脚共用）。 */
export function periodText(klt: Period, adjustText: string): string {
  return adjustText ? `${periodName(klt)} · ${adjustText}` : periodName(klt)
}

/** 首次取数未回来时的文案：正在取日K… / 正在取周K… / 正在取月K… */
export function loadingText(klt: Period): string {
  return `正在取${periodTitle(klt)}…`
}

/** 港美股/中证指数/海外指数的代码判定，逐条对齐 Go 的 IsHKStockCode/IsUSStockCode/
 *  IsCSIIndexCode/IsGlobalIndexCode（backend/data/tool_eastmoney_kline.go）：
 *  这类市场回退链先走 ExKLine2（不复权），口径与 A股走 MAC 主客户端的情形不同。 */
export function isExMarketCode(code: string): boolean {
  const u = String(code ?? '').trim().toUpperCase()
  if (!u) return false
  if (u.endsWith('.HK') || u.startsWith('HK')) return true
  if (u.endsWith('.US') || u.startsWith('US') || u.startsWith('GB_')) return true
  if (u.endsWith('.CSI')) return true
  // 海外指数：100. + 纯字母后缀（对齐 IsGlobalIndexCode，排除 100.000001 这类纯数字）
  if (u.startsWith('100.')) {
    const suffix = u.slice(4)
    return suffix.length > 0 && !/[0-9]/.test(suffix)
  }
  return false
}

/** 命中源 → 实际复权口径（结果侧；请求侧见 projection.requestedAdjust）。
 *  code 用来区分同一个 source 名在两类市场的口径：Go 的 ExKLine2（港美股/中证/海外指数）
 *  不支持复权参数、固定不复权，但回退链早期早退时 source 仍写 tdx-mac。
 *  认不出就 unknown——不默认标前复权。 */
export function adjustOfSource(
  source: string, code = '', adjustment?: unknown, klt: Period = DEFAULT_PERIOD,
  requested: 'qfq' | 'hfq' | 'none' = 'qfq',
): AdjustResult {
  if (isDomesticIndex(code) || thsBoardID(code)) return 'none'
  if (adjustment === 'qfq' || adjustment === 'hfq' || adjustment === 'none') return adjustment
  const s = String(source ?? '').trim().toLowerCase()
  const ex = isExMarketCode(code)
  if (isMinutePeriod(klt)) {
    return s === 'sina' ? 'none' : 'unknown'
  }
  switch (s) {
    case 'tdx-mac':
      // A股走 MAC 主客户端（AdjustQFQ）；港美股/中证走 ExKLine2（不复权）
      return ex ? 'none' : requested
    case 'tdx-mac-ex':
      // 只出现在 ExKLine2 分支（港美股/中证指数/海外指数）
      return 'none'
    case 'tdx':
    case 'eastmoney':
      return requested
    case 'mock':
      return 'qfq'
    case 'tencent':
    case 'tencent(场内)':
      return 'unknown'
    case 'sina':
      return 'none'
    default:
      return 'unknown'
  }
}

/** 共享投影键：口径与周期都在键里，互不覆盖（切周期不能复用另一周期的缓存，
 *  否则会把日线画在周线标题下）。 */
export function daykFeedKey(code: string, adjust: 'qfq' | 'hfq' | 'none' = 'qfq', klt: Period = DEFAULT_PERIOD): string {
  const canonical = klt === '101' || klt === '102' || klt === '103'
    ? thsBoardID(code) ?? normalizeCode(code) ?? code : code
  return `dayk:${adjust}:${klt}:${canonical}`
}

/** 同一周期内的对齐键：分钟含日期与时刻，日是当天，周是该周周一，月是 YYYY-MM。
 *  不同源标周K的习惯可能不同（周初/周末），按周键对齐才不会错位；
 *  月K各源都标当月最后交易日，按年月对齐同样稳。非法日期原样返回。 */
export function alignKey(day: string, klt: Period): string {
  const s = String(day ?? '').trim()
  if (isMinutePeriod(klt) || klt === '101' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  if (klt === '103') return s.slice(0, 7)
  const [y, m, d] = s.split('-').map(Number)
  const t = Date.UTC(y, m - 1, d)
  const dow = new Date(t).getUTCDay() // 0 = 周日
  const md = new Date(t - ((dow + 6) % 7) * 86400000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${md.getUTCFullYear()}-${p(md.getUTCMonth() + 1)}-${p(md.getUTCDate())}`
}
