import type {Period} from '../dayk/period.ts'
import {
  PRO_BUILTIN_COMBOS,
  PRO_CATEGORIES,
  PRO_STUDY_CATALOG,
  type ProCategoryId,
  type ProChartStudyState,
  type ProOverlayId,
  type ProPaneId,
  type ProStudyId,
} from './extendedIndicators.ts'

// 指标弹窗元数据、收藏、自定义组合、按周期可见性、多图联动预设（纯逻辑，零 React 依赖）

export type StudyId = ProStudyId
export type StudyOverlayId = ProOverlayId
export type StudyPaneId = ProPaneId
export type StudyKind = 'overlay' | 'pane'
export type StudyCategoryId = ProCategoryId

export const STUDY_CATEGORIES = PRO_CATEGORIES
export const STUDY_CATALOG = PRO_STUDY_CATALOG

export interface StudyVisibilityRule {
  minute: boolean
  daily: boolean
  weeklyMonthly: boolean
}

export const DEFAULT_STUDY_VISIBILITY: StudyVisibilityRule = {
  minute: true,
  daily: true,
  weeklyMonthly: true,
}

export type StudyVisibilityMap = Partial<Record<StudyId, StudyVisibilityRule>>

export function periodBucketOf(klt: Period | string): keyof StudyVisibilityRule {
  if (klt === '101') return 'daily'
  if (klt === '102' || klt === '103') return 'weeklyMonthly'
  return 'minute'
}

export function isStudyVisibleForPeriod(
  id: StudyId,
  rules: StudyVisibilityMap,
  klt: Period | string,
): boolean {
  const rule = rules[id]
  if (!rule) return true
  const bucket = periodBucketOf(klt)
  return rule[bucket] !== false
}

/** 根据各指标的「按周期可见性」规则生成实际传给 SuperchartCanvas 的可见态（不移除挂载项，切回周期自动恢复）。 */
export function applyStudyVisibilityForPeriod(
  studies: ProChartStudyState,
  rules: StudyVisibilityMap,
  klt: Period | string,
): ProChartStudyState {
  return {
    overlays: studies.overlays.map(o => ({
      ...o,
      visible: o.visible && isStudyVisibleForPeriod(o.id, rules, klt),
    })),
    panes: studies.panes.map(p => ({
      ...p,
      visible: p.visible && isStudyVisibleForPeriod(p.id, rules, klt),
    })),
  }
}

export interface IndicatorCombo {
  id: string
  name: string
  desc: string
  builtIn?: boolean
  studies: ProChartStudyState
}

export const BUILTIN_COMBOS: readonly IndicatorCombo[] = PRO_BUILTIN_COMBOS.map(c => ({
  id: c.id,
  name: c.name,
  desc: c.desc,
  builtIn: true,
  studies: c.studies,
}))

export const DEFAULT_FAVORITE_STUDIES: readonly StudyId[] = [
  'ma',
  'ema',
  'boll',
  'supertrend',
  'vol',
  'macd',
  'rsi',
  'tdSignal',
  'perfectVol',
]

// ── 多图布局与观潮式 4 种一键联动预设 ──

export type ChartLayoutMode = 'single' | 'split-h' | 'split-v' | 'grid-2x2'

export interface MultiChartSyncConfig {
  syncSymbol: boolean
  syncPeriod: boolean
  syncCrosshair: boolean
}

export type MultiChartLinkPresetId =
  | 'multi-symbol-same-period'
  | 'same-symbol-multi-period'
  | 'full-sync'
  | 'independent'

export interface MultiChartLinkPreset {
  id: MultiChartLinkPresetId
  label: string
  desc: string
  config: MultiChartSyncConfig
}

export const MULTI_CHART_LINK_PRESETS: readonly MultiChartLinkPreset[] = [
  {
    id: 'same-symbol-multi-period',
    label: '同股多周期',
    desc: '同步标的与十字线，各窗格保留独立周期',
    config: {syncSymbol: true, syncPeriod: false, syncCrosshair: true},
  },
  {
    id: 'multi-symbol-same-period',
    label: '多股同周期',
    desc: '各窗格独立标的，统一周期与十字线对照',
    config: {syncSymbol: false, syncPeriod: true, syncCrosshair: true},
  },
  {
    id: 'full-sync',
    label: '完全同步',
    desc: '标的、周期、十字线三项全同步',
    config: {syncSymbol: true, syncPeriod: true, syncCrosshair: true},
  },
  {
    id: 'independent',
    label: '完全独立',
    desc: '各窗格互不干扰，自由组合',
    config: {syncSymbol: false, syncPeriod: false, syncCrosshair: false},
  },
]

export function detectMultiChartLinkPreset(cfg: MultiChartSyncConfig): MultiChartLinkPresetId | 'custom' {
  for (const p of MULTI_CHART_LINK_PRESETS) {
    if (
      p.config.syncSymbol === cfg.syncSymbol &&
      p.config.syncPeriod === cfg.syncPeriod &&
      p.config.syncCrosshair === cfg.syncCrosshair
    ) {
      return p.id
    }
  }
  return 'custom'
}

/** 计算归一化相对涨跌幅序列（用于叠加对比品种条） */
export interface NormalizedCompareSeries {
  code: string
  name: string
  color: string
  points: {day: string; pct: number}[]
  latestPct: number | null
}

export function buildNormalizedCompare(
  baseDays: readonly string[],
  bars: readonly {day: string; time?: string; close: number}[],
  meta: {code: string; name: string; color: string},
): NormalizedCompareSeries {
  if (baseDays.length === 0 || bars.length === 0) {
    return {...meta, points: [], latestPct: null}
  }
  const intraday = baseDays.some(d => d.length > 10)
  const byKey = new Map<string, number>()
  for (const b of bars) {
    const key = intraday
      ? (b.time ? `${b.day} ${b.time}` : b.day)
      : b.day.slice(0, 10)
    byKey.set(key, b.close)
  }
  let baseClose: number | null = null
  const points: {day: string; pct: number}[] = []
  for (const rawDay of baseDays) {
    const key = intraday ? rawDay : rawDay.slice(0, 10)
    const close = byKey.get(key)
    if (close == null || !Number.isFinite(close) || close <= 0) continue
    if (baseClose == null) baseClose = close
    points.push({day: key, pct: ((close - baseClose) / baseClose) * 100})
  }
  return {
    ...meta,
    points,
    latestPct: points.length > 0 ? points[points.length - 1]!.pct : null,
  }
}
