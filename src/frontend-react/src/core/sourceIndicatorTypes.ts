// 基础 K 线与超级图表共用的指标契约。

export interface SourceIndicatorBar {
  open: number
  high: number
  low: number
  close: number
  /** 原价开高低收与昨收（用于假阴真阳、放量阴线）；未提供时回落到前复权价与前根收盘 */
  rawOpen?: number | null
  rawHigh?: number | null
  rawLow?: number | null
  rawClose?: number | null
  preClose?: number | null
  /** 成交量（手） */
  volume: number | null
  /** 成交额（元或千元均可） */
  amount: number | null
  /** 换手率（%） */
  turnover: number | null
  /** 与本柱 OHLC 同复权口径的成交均价，缺失时 CYS 留空。 */
  avgPrice?: number | null
  avgPriceEstimated?: boolean
}

export type VolumeBarCode =
  | 'norm'
  | 'v2_up'
  | 'v2_dn'
  | 'v5_up'
  | 'v5_dn'
  | 'shrink'
  | 'fake_yin'
  | 'vol_yin'
  | 'vol_yin_y'

export type ChartNodeMark = '◆共振' | '☆突破' | '底确认' | '黄转出'
export type SourceIndicatorStatus = 'ok' | 'warming' | 'missing' | 'not-applicable'

export interface QuoteWindowSummary {
  ytd: number | null
  ytdAnchorDate: string
  windowBars: number
  windowTargetBars: number
  windowComplete: boolean
  windowLow: number | null
  windowHigh: number | null
  windowPosPct: number | null
  distFromHighPct: number | null
  perf1w: number | null
  perf1m: number | null
  perf3m: number | null
  perf6m: number | null
  perf1y: number | null
  avgVol: number | null
  volRatio: number | null
  prevClose: number | null
  changeVal: number | null
  dayLow: number | null
  dayHigh: number | null
  dayPosPct: number | null
}
export interface SourceIndicatorRow {
  overview?: QuoteWindowSummary
  // 均线骨架
  ma5: number | null
  ma10: number | null
  ma20: number | null
  // ① 顶底信号
  isYellow: boolean
  yellowOut: boolean
  isOrange: boolean
  bottomRec: boolean
  orangeToRec: boolean
  bottomConfirm: boolean
  weakRec: boolean
  tdText: string
  // ② 横盘突破 Z
  boxUpper: number | null
  boxLower: number | null
  boxWidthPct: number | null
  volRatio5: number | null
  frozenUpper: number | null
  isFlat: boolean
  isTight: boolean
  isBreakout: boolean
  isResonance: boolean
  boxText: string
  // ③ 完美量能 + WMA5 堆量
  volCode: VolumeBarCode
  isV5Dn: boolean
  isV2Dn: boolean
  isVolYin: boolean
  isVolYinY: boolean
  heapWma5: number | null
  heapWma5Up: boolean
  isHeapWma5: boolean
  heapMa5: number | null
  heapStatus: SourceIndicatorStatus
  isLiangWang: boolean
  liangWangStatus?: SourceIndicatorStatus
  isAmoNewHigh: boolean
  predictedVolume?: number | null
  volText: string
  // ④ 捕捞季节
  xys0: number | null
  xys1: number | null
  xys2: number | null
  fishGold: boolean
  cys13: number | null
  cysEstimated: boolean
  cysStatus: SourceIndicatorStatus
  xyshsl: number | null
  fishLevel: 0 | 1 | 2 | 3 | 4
  fishTierStatus: SourceIndicatorStatus
  fishText: string
  // 主图 4 类极简节点标
  marks: ChartNodeMark[]
}

/** 离线模拟 / 板块 / 仅展示场景未附带 Go `sourceIndicators` 时的安全空骨架行（不伪造信号）。 */
export function emptySourceIndicatorRow(opts?: {
  heapStatus?: SourceIndicatorStatus
  liangWangStatus?: SourceIndicatorStatus
  cysStatus?: SourceIndicatorStatus
  fishTierStatus?: SourceIndicatorStatus
  fishText?: string
}): SourceIndicatorRow {
  return {
    ma5: null,
    ma10: null,
    ma20: null,
    isYellow: false,
    yellowOut: false,
    isOrange: false,
    bottomRec: false,
    orangeToRec: false,
    bottomConfirm: false,
    weakRec: false,
    tdText: '—',
    boxUpper: null,
    boxLower: null,
    boxWidthPct: null,
    volRatio5: null,
    frozenUpper: null,
    isFlat: false,
    isTight: false,
    isBreakout: false,
    isResonance: false,
    boxText: '—',
    volCode: 'norm',
    isV5Dn: false,
    isV2Dn: false,
    isVolYin: false,
    isVolYinY: false,
    heapWma5: null,
    heapWma5Up: false,
    isHeapWma5: false,
    heapMa5: null,
    heapStatus: opts?.heapStatus ?? 'not-applicable',
    isLiangWang: false,
    liangWangStatus: opts?.liangWangStatus ?? 'not-applicable',
    isAmoNewHigh: false,
    predictedVolume: null,
    volText: '—',
    xys0: null,
    xys1: null,
    xys2: null,
    fishGold: false,
    cys13: null,
    cysEstimated: false,
    cysStatus: opts?.cysStatus ?? 'not-applicable',
    xyshsl: null,
    fishLevel: 0,
    fishTierStatus: opts?.fishTierStatus ?? 'not-applicable',
    fishText: opts?.fishText ?? '—',
    marks: [],
  }
}
