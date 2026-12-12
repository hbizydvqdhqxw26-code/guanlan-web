import type {KlineTemplateBar} from '../klineTemplate/projection.ts'
import type {Period} from '../dayk/period.ts'

// 超级图表 24 个内置指标注册表。下方 calc* 仅供原版跨语言夹具复验，实际图表消费 Go series。
// 原版计算引擎与注册表（纯函数，零 React/DOM 依赖）：
//  - 10 主图叠加：MA / EMA / BOLL / VWAP / SAR / Supertrend / BBI / Donchian + 观澜原式（顶底信号 / 横盘突破Z）
//  - 14 副图指标：VOL / MACD / KDJ / RSI / WR / CCI / ATR / OBV / DMI / BIAS / ROC / VR + 观澜原式（完美量能 / 捕捞季节）
//  - 全部支持单指标参数自定义、子线独立显隐、按周期可见性与组合保存；
//  - 含 Heikin Ashi 平均 K 线算法与 A 股交易时段收盘倒计时。

export type CandleStyle = 'candle' | 'hollow' | 'line' | 'heikin'
export type PriceScaleModeId = 'normal' | 'percent' | 'log'

export type ProOverlayId =
  | 'ma'
  | 'ema'
  | 'boll'
  | 'vwap'
  | 'sar'
  | 'supertrend'
  | 'bbi'
  | 'donchian'
  | 'tdSignal'
  | 'boxZ'

export type ProPaneId =
  | 'vol'
  | 'macd'
  | 'kdj'
  | 'rsi'
  | 'wr'
  | 'cci'
  | 'atr'
  | 'obv'
  | 'dmi'
  | 'bias'
  | 'roc'
  | 'vr'
  | 'perfectVol'
  | 'fish'

export type ProStudyId = ProOverlayId | ProPaneId
export type ProCategoryId = 'trend' | 'momentum' | 'volume' | 'volatility' | 'guanlan'

export interface ParamFieldDef {
  key: string
  label: string
  defaultVal: number
  min: number
  max: number
  step?: number
}

export interface SeriesItemDef {
  key: string
  label: string
  defaultOn: boolean
  colorToken: string
}

export interface ProStudySpec {
  id: ProStudyId
  kind: 'overlay' | 'pane'
  name: string
  abbr: string
  desc: string
  category: ProCategoryId
  dotColor: string
  paintsCandles?: boolean
  params: readonly ParamFieldDef[]
  series: readonly SeriesItemDef[]
}

export interface ProStudyInstance<TId extends ProStudyId = ProStudyId> {
  id: TId
  visible: boolean
  series: Record<string, boolean>
  params: Record<string, number>
}

export interface ProChartStudyState {
  overlays: ProStudyInstance<ProOverlayId>[]
  panes: ProStudyInstance<ProPaneId>[]
}

export const PRO_CATEGORIES: readonly {id: ProCategoryId; label: string}[] = [
  {id: 'trend', label: '趋势跟踪'},
  {id: 'momentum', label: '动量震荡'},
  {id: 'volume', label: '成交量'},
  {id: 'volatility', label: '波动率'},
  {id: 'guanlan', label: '观澜原式'},
]

export const PRO_STUDY_CATALOG: readonly ProStudySpec[] = [
  // ── 10 个主图叠加 ──
  {
    id: 'ma',
    kind: 'overlay',
    name: 'MA 移动平均线',
    abbr: 'MA',
    desc: '五条简单移动平均线，支持自定义任意周期（如 5/13/21/55/144）',
    category: 'trend',
    dotColor: 'var(--chart-sc-ma5)',
    params: [
      {key: 'p1', label: '线1', defaultVal: 5, min: 2, max: 300},
      {key: 'p2', label: '线2', defaultVal: 10, min: 2, max: 300},
      {key: 'p3', label: '线3', defaultVal: 20, min: 2, max: 300},
      {key: 'p4', label: '线4', defaultVal: 30, min: 2, max: 300},
      {key: 'p5', label: '线5', defaultVal: 60, min: 2, max: 500},
    ],
    series: [
      {key: 's1', label: 'MA1', defaultOn: true, colorToken: '--chart-sc-ma5'},
      {key: 's2', label: 'MA2', defaultOn: true, colorToken: '--chart-sc-ma10'},
      {key: 's3', label: 'MA3', defaultOn: true, colorToken: '--chart-sc-ma20'},
      {key: 's4', label: 'MA4', defaultOn: false, colorToken: '--chart-sc-ma30'},
      {key: 's5', label: 'MA5', defaultOn: true, colorToken: '--chart-sc-ma60'},
    ],
  },
  {
    id: 'ema',
    kind: 'overlay',
    name: 'EMA 指数移动平均',
    abbr: 'EMA',
    desc: '对近期价格赋予更高权重的平滑均线（默认 12/26/55/144）',
    category: 'trend',
    dotColor: 'var(--chart-sc-ma10)',
    params: [
      {key: 'p1', label: '线1', defaultVal: 12, min: 2, max: 300},
      {key: 'p2', label: '线2', defaultVal: 26, min: 2, max: 300},
      {key: 'p3', label: '线3', defaultVal: 55, min: 2, max: 300},
      {key: 'p4', label: '线4', defaultVal: 144, min: 2, max: 500},
    ],
    series: [
      {key: 's1', label: 'EMA1', defaultOn: true, colorToken: '--chart-sc-ma5'},
      {key: 's2', label: 'EMA2', defaultOn: true, colorToken: '--chart-sc-ma10'},
      {key: 's3', label: 'EMA3', defaultOn: true, colorToken: '--chart-sc-ma20'},
      {key: 's4', label: 'EMA4', defaultOn: true, colorToken: '--chart-sc-ma60'},
    ],
  },
  {
    id: 'boll',
    kind: 'overlay',
    name: 'BOLL 布林带',
    abbr: 'BOLL',
    desc: 'N 日中轨与 ±K 倍标准差上下轨，衡量波动收口与扩张',
    category: 'volatility',
    dotColor: 'var(--chart-sc-ma10)',
    params: [
      {key: 'period', label: '周期', defaultVal: 20, min: 5, max: 120},
      {key: 'mult', label: '倍数', defaultVal: 2, min: 0.5, max: 5, step: 0.5},
    ],
    series: [
      {key: 'upper', label: '上轨', defaultOn: true, colorToken: '--chart-sc-ma10'},
      {key: 'mid', label: '中轨', defaultOn: true, colorToken: '--chart-sc-ma5'},
      {key: 'lower', label: '下轨', defaultOn: true, colorToken: '--chart-sc-ma10'},
    ],
  },
  {
    id: 'vwap',
    kind: 'overlay',
    name: 'VWAP 成交量加权均价',
    abbr: 'VWAP',
    desc: '按成交额与成交量加权的滚动机构成本均线',
    category: 'volume',
    dotColor: 'var(--chart-k-anomaly)',
    params: [
      {key: 'period', label: '滚动周期', defaultVal: 20, min: 5, max: 120},
    ],
    series: [
      {key: 'vwap', label: 'VWAP', defaultOn: true, colorToken: '--chart-k-anomaly'},
    ],
  },
  {
    id: 'supertrend',
    kind: 'overlay',
    name: 'Supertrend 超级趋势',
    abbr: 'ST',
    desc: '基于 ATR 动态止损翻转线的多空趋势跟踪指标',
    category: 'trend',
    dotColor: 'var(--up)',
    params: [
      {key: 'period', label: 'ATR周期', defaultVal: 10, min: 3, max: 60},
      {key: 'mult', label: '倍数', defaultVal: 3, min: 1, max: 8, step: 0.5},
    ],
    series: [
      {key: 'up', label: '多头轨', defaultOn: true, colorToken: '--up'},
      {key: 'down', label: '空头轨', defaultOn: true, colorToken: '--down'},
    ],
  },
  {
    id: 'sar',
    kind: 'overlay',
    name: 'SAR 抛物线转向',
    abbr: 'SAR',
    desc: '经典加速因子止损转向线，追踪趋势反转位',
    category: 'trend',
    dotColor: 'var(--chart-k-bull-fill)',
    params: [
      {key: 'step', label: '步长', defaultVal: 0.02, min: 0.01, max: 0.1, step: 0.01},
      {key: 'maxStep', label: '上限', defaultVal: 0.2, min: 0.05, max: 0.5, step: 0.05},
    ],
    series: [
      {key: 'sar', label: 'SAR', defaultOn: true, colorToken: '--chart-k-bull-fill'},
    ],
  },
  {
    id: 'bbi',
    kind: 'overlay',
    name: 'BBI 多空指标',
    abbr: 'BBI',
    desc: '四条不同周期均线加权平均而成的单线多空分水岭',
    category: 'trend',
    dotColor: 'var(--accent)',
    params: [
      {key: 'p1', label: '周期1', defaultVal: 3, min: 2, max: 60},
      {key: 'p2', label: '周期2', defaultVal: 6, min: 2, max: 120},
      {key: 'p3', label: '周期3', defaultVal: 12, min: 2, max: 200},
      {key: 'p4', label: '周期4', defaultVal: 24, min: 2, max: 300},
    ],
    series: [
      {key: 'bbi', label: 'BBI', defaultOn: true, colorToken: '--accent'},
    ],
  },
  {
    id: 'donchian',
    kind: 'overlay',
    name: 'Donchian 唐奇安通道',
    abbr: 'DC',
    desc: 'N 日最高价上轨与最低价下轨，海龟交易法突破通道',
    category: 'volatility',
    dotColor: 'var(--chart-k-sky)',
    params: [
      {key: 'period', label: '周期', defaultVal: 20, min: 5, max: 120},
    ],
    series: [
      {key: 'upper', label: '上轨', defaultOn: true, colorToken: '--chart-k-sky'},
      {key: 'mid', label: '中轨', defaultOn: true, colorToken: '--muted'},
      {key: 'lower', label: '下轨', defaultOn: true, colorToken: '--chart-k-sky'},
    ],
  },
  {
    id: 'tdSignal',
    kind: 'overlay',
    name: '顶/底信号',
    abbr: 'TD',
    desc: '观澜原式：顶·黄K（多头锁存）/ 底·蓝K（空头锁存）互斥 + 底确认 / 黄转出 / 弱反抽节点标',
    category: 'guanlan',
    dotColor: 'var(--chart-k-bull-fill)',
    paintsCandles: true,
    params: [],
    series: [
      {key: 'yellow', label: '顶·黄K', defaultOn: true, colorToken: '--chart-k-bull-fill'},
      {key: 'orange', label: '底·蓝K', defaultOn: true, colorToken: '--chart-k-bear-fill'},
      {key: 'confirm', label: '底确认', defaultOn: true, colorToken: '--chart-k-confirm'},
      {key: 'yellowOut', label: '黄转出', defaultOn: true, colorToken: '--chart-k-exit'},
      {key: 'weakRec', label: '弱反抽', defaultOn: false, colorToken: '--faint'},
    ],
  },
  {
    id: 'boxZ',
    kind: 'overlay',
    name: '横盘突破 Z',
    abbr: 'BOX-Z',
    desc: '观澜原式：15 日箱幅≤20% 放量过顶节点（◆共振 / ☆突破）与冻结上轨虚线',
    category: 'guanlan',
    dotColor: 'var(--chart-k-bear-ink)',
    params: [],
    series: [
      {key: 'resonance', label: '◆共振', defaultOn: true, colorToken: '--up'},
      {key: 'breakout', label: '☆突破', defaultOn: true, colorToken: '--chart-k-bull-fill'},
      {key: 'frozen', label: '冻结上轨', defaultOn: false, colorToken: '--chart-k-bear-ink'},
    ],
  },

  // ── 14 个副图指标 ──
  {
    id: 'vol',
    kind: 'pane',
    name: '成交量 VOL',
    abbr: 'VOL',
    desc: '随主题涨跌配色的成交量柱 + 双均量线',
    category: 'volume',
    dotColor: 'var(--up)',
    params: [
      {key: 'ma1', label: '均量1', defaultVal: 5, min: 2, max: 60},
      {key: 'ma2', label: '均量2', defaultVal: 10, min: 2, max: 120},
    ],
    series: [
      {key: 'vol', label: '成交量', defaultOn: true, colorToken: '--up'},
      {key: 'ma1', label: '均量1', defaultOn: true, colorToken: '--chart-sc-ma5'},
      {key: 'ma2', label: '均量2', defaultOn: true, colorToken: '--chart-sc-ma10'},
    ],
  },
  {
    id: 'macd',
    kind: 'pane',
    name: 'MACD 指数平滑异同',
    abbr: 'MACD',
    desc: '国内口径 DIF / DEA 与 2×(DIF−DEA) 红绿动能柱',
    category: 'momentum',
    dotColor: 'var(--accent)',
    params: [
      {key: 'fast', label: '快线', defaultVal: 12, min: 2, max: 60},
      {key: 'slow', label: '慢线', defaultVal: 26, min: 5, max: 120},
      {key: 'signal', label: '平滑', defaultVal: 9, min: 2, max: 60},
    ],
    series: [
      {key: 'hist', label: 'MACD柱', defaultOn: true, colorToken: '--up'},
      {key: 'dif', label: 'DIF', defaultOn: true, colorToken: '--fg'},
      {key: 'dea', label: 'DEA', defaultOn: true, colorToken: '--chart-k-slow'},
    ],
  },
  {
    id: 'kdj',
    kind: 'pane',
    name: 'KDJ 随机指标',
    abbr: 'KDJ',
    desc: '随机摆动指标 K / D / J 附 20 / 80 超买超卖参考线',
    category: 'momentum',
    dotColor: 'var(--chart-sc-ma20)',
    params: [
      {key: 'n', label: 'N', defaultVal: 9, min: 2, max: 60},
      {key: 'm1', label: 'M1', defaultVal: 3, min: 2, max: 20},
      {key: 'm2', label: 'M2', defaultVal: 3, min: 2, max: 20},
    ],
    series: [
      {key: 'k', label: 'K', defaultOn: true, colorToken: '--fg'},
      {key: 'd', label: 'D', defaultOn: true, colorToken: '--chart-sc-ma5'},
      {key: 'j', label: 'J', defaultOn: true, colorToken: '--chart-sc-ma20'},
    ],
  },
  {
    id: 'rsi',
    kind: 'pane',
    name: 'RSI 相对强弱指数',
    abbr: 'RSI',
    desc: '三周期强弱震荡线（默认 6/12/24），附 30 / 70 警戒线',
    category: 'momentum',
    dotColor: 'var(--chart-sc-ma10)',
    params: [
      {key: 'p1', label: '短', defaultVal: 6, min: 2, max: 60},
      {key: 'p2', label: '中', defaultVal: 12, min: 2, max: 100},
      {key: 'p3', label: '长', defaultVal: 24, min: 2, max: 200},
    ],
    series: [
      {key: 'r1', label: 'RSI1', defaultOn: true, colorToken: '--chart-sc-ma5'},
      {key: 'r2', label: 'RSI2', defaultOn: true, colorToken: '--chart-sc-ma10'},
      {key: 'r3', label: 'RSI3', defaultOn: true, colorToken: '--chart-sc-ma20'},
    ],
  },
  {
    id: 'wr',
    kind: 'pane',
    name: 'WR 威廉指标',
    abbr: 'WR',
    desc: '衡量收盘价在近期高低区间中的超买/超卖位置（0~-100）',
    category: 'momentum',
    dotColor: 'var(--chart-k-sky)',
    params: [
      {key: 'p1', label: '周期1', defaultVal: 10, min: 2, max: 60},
      {key: 'p2', label: '周期2', defaultVal: 6, min: 2, max: 60},
    ],
    series: [
      {key: 'w1', label: 'WR1', defaultOn: true, colorToken: '--chart-k-sky'},
      {key: 'w2', label: 'WR2', defaultOn: true, colorToken: '--chart-k-bull-fill'},
    ],
  },
  {
    id: 'cci',
    kind: 'pane',
    name: 'CCI 顺势指标',
    abbr: 'CCI',
    desc: '典型价偏离均值的常态分布震荡，±100 突破信号',
    category: 'momentum',
    dotColor: 'var(--chart-k-bull-fill)',
    params: [
      {key: 'period', label: '周期', defaultVal: 14, min: 5, max: 100},
    ],
    series: [
      {key: 'cci', label: 'CCI', defaultOn: true, colorToken: '--chart-k-bull-fill'},
    ],
  },
  {
    id: 'atr',
    kind: 'pane',
    name: 'ATR 真实波幅',
    abbr: 'ATR',
    desc: '衡量单根 K 线真实波动幅度，常用于止损与仓位测算',
    category: 'volatility',
    dotColor: 'var(--chart-k-anomaly)',
    params: [
      {key: 'period', label: '周期', defaultVal: 14, min: 2, max: 100},
    ],
    series: [
      {key: 'atr', label: 'ATR', defaultOn: true, colorToken: '--chart-k-anomaly'},
    ],
  },
  {
    id: 'obv',
    kind: 'pane',
    name: 'OBV 能量潮',
    abbr: 'OBV',
    desc: '按涨跌方向累计成交量，配合均线识别量价背离',
    category: 'volume',
    dotColor: 'var(--chart-k-bear-fill)',
    params: [
      {key: 'maPeriod', label: '均线', defaultVal: 30, min: 5, max: 120},
    ],
    series: [
      {key: 'obv', label: 'OBV', defaultOn: true, colorToken: '--chart-sc-ma10'},
      {key: 'ma', label: 'MAOBV', defaultOn: true, colorToken: '--chart-sc-ma5'},
    ],
  },
  {
    id: 'dmi',
    kind: 'pane',
    name: 'DMI / ADX 动向指标',
    abbr: 'DMI',
    desc: '+DI / -DI 多空力量与 ADX 趋势强度（>25 为强趋势）',
    category: 'trend',
    dotColor: 'var(--up)',
    params: [
      {key: 'period', label: '周期', defaultVal: 14, min: 5, max: 60},
    ],
    series: [
      {key: 'pdi', label: '+DI', defaultOn: true, colorToken: '--up'},
      {key: 'mdi', label: '-DI', defaultOn: true, colorToken: '--down'},
      {key: 'adx', label: 'ADX', defaultOn: true, colorToken: '--chart-k-bull-fill'},
    ],
  },
  {
    id: 'bias',
    kind: 'pane',
    name: 'BIAS 乖离率',
    abbr: 'BIAS',
    desc: '收盘价偏离均线的百分比，捕捉短线超涨超跌回归',
    category: 'momentum',
    dotColor: 'var(--chart-sc-ma30)',
    params: [
      {key: 'p1', label: '短', defaultVal: 6, min: 2, max: 60},
      {key: 'p2', label: '中', defaultVal: 12, min: 2, max: 100},
      {key: 'p3', label: '长', defaultVal: 24, min: 2, max: 200},
    ],
    series: [
      {key: 'b1', label: 'BIAS1', defaultOn: true, colorToken: '--chart-sc-ma5'},
      {key: 'b2', label: 'BIAS2', defaultOn: true, colorToken: '--chart-sc-ma10'},
      {key: 'b3', label: 'BIAS3', defaultOn: true, colorToken: '--chart-sc-ma20'},
    ],
  },
  {
    id: 'roc',
    kind: 'pane',
    name: 'ROC 变动率指标',
    abbr: 'ROC',
    desc: 'N 日价格动量变化率及平滑均线',
    category: 'momentum',
    dotColor: 'var(--accent)',
    params: [
      {key: 'period', label: '周期', defaultVal: 12, min: 2, max: 100},
      {key: 'maPeriod', label: '均线', defaultVal: 6, min: 2, max: 60},
    ],
    series: [
      {key: 'roc', label: 'ROC', defaultOn: true, colorToken: '--accent'},
      {key: 'maroc', label: 'MAROC', defaultOn: true, colorToken: '--chart-k-slow'},
    ],
  },
  {
    id: 'vr',
    kind: 'pane',
    name: 'VR 成交量比率',
    abbr: 'VR',
    desc: '上涨日与下跌日成交量比值（<70 低迷吸筹，>160 活跃）',
    category: 'volume',
    dotColor: 'var(--chart-k-sky)',
    params: [
      {key: 'period', label: '周期', defaultVal: 26, min: 5, max: 100},
    ],
    series: [
      {key: 'vr', label: 'VR', defaultOn: true, colorToken: '--chart-k-sky'},
    ],
  },
  {
    id: 'perfectVol',
    kind: 'pane',
    name: '完美量能 + WMA5堆量',
    abbr: 'PVOL',
    desc: '观澜原式：倍量/假阴/250日量王量柱 + 盘中虚量预估 + 独立倍数轴 WMA5 连续堆量曲线',
    category: 'guanlan',
    dotColor: 'var(--chart-k-bull-fill)',
    params: [],
    series: [
      {key: 'bars', label: '量能柱', defaultOn: true, colorToken: '--up'},
      {key: 'marks', label: '事件标', defaultOn: true, colorToken: '--muted'},
      {key: 'wma5', label: 'WMA5堆量', defaultOn: true, colorToken: '--chart-k-bull-fill'},
    ],
  },
  {
    id: 'fish',
    kind: 'pane',
    name: '捕捞季节',
    abbr: 'FISH',
    desc: '观澜原式：动量柱 XYS0 + CYS13 四档叠柱 + XYS1 / XYS2 趋势线',
    category: 'guanlan',
    dotColor: 'var(--chart-k-sky)',
    params: [],
    series: [
      {key: 'xys0', label: '动量柱', defaultOn: true, colorToken: '--up'},
      {key: 'tier', label: '四档叠柱', defaultOn: true, colorToken: '--chart-k-sky'},
      {key: 'xys1', label: 'XYS1', defaultOn: true, colorToken: '--fg'},
      {key: 'xys2', label: 'XYS2', defaultOn: true, colorToken: '--chart-k-slow'},
    ],
  },
]

export const PRO_STUDY_BY_ID: Readonly<Record<ProStudyId, ProStudySpec>> = Object.fromEntries(
  PRO_STUDY_CATALOG.map(s => [s.id, s]),
) as Record<ProStudyId, ProStudySpec>

/** 清理历史持久化存档里已下线的指标 ID（避免打开旧自定义组合时读到未定义规格）。 */
export function sanitizeProStudyState(state: ProChartStudyState): ProChartStudyState {
  return {
    overlays: (state.overlays ?? []).filter(o => o && o.id in PRO_STUDY_BY_ID && PRO_STUDY_BY_ID[o.id].kind === 'overlay'),
    panes: (state.panes ?? []).filter(p => p && p.id in PRO_STUDY_BY_ID && PRO_STUDY_BY_ID[p.id].kind === 'pane'),
  }
}

export function defaultParamsOf(id: ProStudyId): Record<string, number> {
  const out: Record<string, number> = {}
  for (const p of PRO_STUDY_BY_ID[id].params) out[p.key] = p.defaultVal
  return out
}

export function defaultSeriesOf(id: ProStudyId): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  for (const s of PRO_STUDY_BY_ID[id].series) out[s.key] = s.defaultOn
  return out
}

export function makeStudyInstance<T extends ProStudyId>(id: T): ProStudyInstance<T> {
  return {
    id,
    visible: true,
    series: defaultSeriesOf(id),
    params: defaultParamsOf(id),
  }
}

export type ProPresetId = 'classic' | 'naked' | 'source5' | 'trendPro'

export const PRO_BUILTIN_COMBOS: readonly {
  id: string
  presetId: ProPresetId
  name: string
  desc: string
  builtIn: true
  studies: ProChartStudyState
}[] = [
  {
    id: 'preset_classic',
    presetId: 'classic',
    name: '标准经典',
    desc: '标准 K 线 + MA 均线 + 成交量 VOL',
    builtIn: true,
    studies: {
      overlays: [makeStudyInstance('ma')],
      panes: [makeStudyInstance('vol')],
    },
  },
  {
    id: 'preset_naked',
    presetId: 'naked',
    name: '纯裸K',
    desc: '零叠加、零副图，纯粹看价格形态与画线',
    builtIn: true,
    studies: {overlays: [], panes: []},
  },
  {
    id: 'preset_trendPro',
    presetId: 'trendPro',
    name: '趋势交易',
    desc: 'EMA 均线 + Supertrend 超级趋势 + 成交量 + MACD + RSI',
    builtIn: true,
    studies: {
      overlays: [makeStudyInstance('ema'), makeStudyInstance('supertrend')],
      panes: [makeStudyInstance('vol'), makeStudyInstance('macd'), makeStudyInstance('rsi')],
    },
  },
  {
    id: 'preset_source5',
    presetId: 'source5',
    name: '4组原式',
    desc: '观澜原式：顶底信号、横盘Z、完美量能、捕捞季节',
    builtIn: true,
    studies: {
      overlays: [
        {...makeStudyInstance('ma'), series: {s1: true, s2: true, s3: true, s4: false, s5: false}},
        makeStudyInstance('tdSignal'),
        makeStudyInstance('boxZ'),
      ],
      panes: [
        makeStudyInstance('perfectVol'),
        makeStudyInstance('fish'),
      ],
    },
  },
]

export function applyProPreset(preset: ProPresetId): ProChartStudyState {
  const found = PRO_BUILTIN_COMBOS.find(c => c.presetId === preset) ?? PRO_BUILTIN_COMBOS[0]!
  return JSON.parse(JSON.stringify(found.studies)) as ProChartStudyState
}

export function toggleProStudy(state: ProChartStudyState, id: ProStudyId): ProChartStudyState {
  const spec = PRO_STUDY_BY_ID[id]
  if (spec.kind === 'overlay') {
    const oid = id as ProOverlayId
    if (state.overlays.some(o => o.id === oid)) {
      return {...state, overlays: state.overlays.filter(o => o.id !== oid)}
    }
    return {...state, overlays: [...state.overlays, makeStudyInstance(oid)]}
  }
  const pid = id as ProPaneId
  if (state.panes.some(p => p.id === pid)) {
    return {...state, panes: state.panes.filter(p => p.id !== pid)}
  }
  return {...state, panes: [...state.panes, makeStudyInstance(pid)]}
}

export function updateProStudyParam(
  state: ProChartStudyState,
  id: ProStudyId,
  key: string,
  val: number,
): ProChartStudyState {
  const spec = PRO_STUDY_BY_ID[id]
  const field = spec.params.find(p => p.key === key)
  if (!field || !Number.isFinite(val)) return state
  const clamped = Math.max(field.min, Math.min(field.max, val))
  if (spec.kind === 'overlay') {
    return {
      ...state,
      overlays: state.overlays.map(o => (o.id === id ? {...o, params: {...o.params, [key]: clamped}} : o)),
    }
  }
  return {
    ...state,
    panes: state.panes.map(p => (p.id === id ? {...p, params: {...p.params, [key]: clamped}} : p)),
  }
}

export function resetProStudyParams(state: ProChartStudyState, id: ProStudyId): ProChartStudyState {
  const spec = PRO_STUDY_BY_ID[id]
  const defs = defaultParamsOf(id)
  if (spec.kind === 'overlay') {
    return {
      ...state,
      overlays: state.overlays.map(o => (o.id === id ? {...o, params: defs} : o)),
    }
  }
  return {
    ...state,
    panes: state.panes.map(p => (p.id === id ? {...p, params: defs} : p)),
  }
}

export function setProOverlayVisible(
  state: ProChartStudyState,
  id: ProOverlayId,
  visible: boolean,
): ProChartStudyState {
  return {
    ...state,
    overlays: state.overlays.map(o => (o.id === id ? {...o, visible} : o)),
  }
}

export function toggleProOverlaySeries(
  state: ProChartStudyState,
  id: ProOverlayId,
  key: string,
): ProChartStudyState {
  return {
    ...state,
    overlays: state.overlays.map(o =>
      o.id === id ? {...o, series: {...o.series, [key]: o.series[key] === false}} : o,
    ),
  }
}

export function removeProOverlay(state: ProChartStudyState, id: ProOverlayId): ProChartStudyState {
  return {...state, overlays: state.overlays.filter(o => o.id !== id)}
}

export function setProPaneVisible(
  state: ProChartStudyState,
  id: ProPaneId,
  visible: boolean,
): ProChartStudyState {
  return {
    ...state,
    panes: state.panes.map(p => (p.id === id ? {...p, visible} : p)),
  }
}

export function toggleProPaneSeries(
  state: ProChartStudyState,
  id: ProPaneId,
  key: string,
): ProChartStudyState {
  return {
    ...state,
    panes: state.panes.map(p =>
      p.id === id ? {...p, series: {...p.series, [key]: p.series[key] === false}} : p,
    ),
  }
}

export function moveProPane(
  state: ProChartStudyState,
  id: ProPaneId,
  dir: -1 | 1,
): ProChartStudyState {
  const idx = state.panes.findIndex(p => p.id === id)
  if (idx < 0) return state
  const target = idx + dir
  if (target < 0 || target >= state.panes.length) return state
  const next = [...state.panes]
  const [item] = next.splice(idx, 1)
  next.splice(target, 0, item!)
  return {...state, panes: next}
}

export function removeProPane(state: ProChartStudyState, id: ProPaneId): ProChartStudyState {
  return {...state, panes: state.panes.filter(p => p.id !== id)}
}

// ── 纯数学指标计算库（遇 NaN/非有限缺口柱断开并重新预热，绝不跨缺口静默拼接） ──

export function calcSma(values: readonly number[], period: number): (number | null)[] {
  const p = Math.max(1, Math.round(period))
  const out: (number | null)[] = new Array(values.length).fill(null)
  let sum = 0
  let run = 0
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!
    if (!Number.isFinite(v)) {
      sum = 0
      run = 0
      continue
    }
    sum += v
    run += 1
    if (run > p) sum -= values[i - p]!
    if (run >= p) out[i] = sum / p
  }
  return out
}

export function calcEma(values: readonly number[], period: number): (number | null)[] {
  const p = Math.max(1, Math.round(period))
  const out: (number | null)[] = new Array(values.length).fill(null)
  if (values.length === 0) return out
  const k = 2 / (p + 1)
  let ema = 0
  let started = false
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!
    if (!Number.isFinite(v)) {
      started = false
      continue
    }
    ema = started ? v * k + ema * (1 - k) : v
    started = true
    out[i] = ema
  }
  return out
}

export function calcBoll(closes: readonly number[], period = 20, mult = 2) {
  const p = Math.max(2, Math.round(period))
  const mid = calcSma(closes, p)
  const upper: (number | null)[] = new Array(closes.length).fill(null)
  const lower: (number | null)[] = new Array(closes.length).fill(null)
  for (let i = p - 1; i < closes.length; i++) {
    const m = mid[i]
    if (m == null) continue
    let sq = 0
    for (let j = i - p + 1; j <= i; j++) {
      const d = closes[j]! - m
      sq += d * d
    }
    const sd = Math.sqrt(sq / p)
    upper[i] = m + mult * sd
    lower[i] = m - mult * sd
  }
  return {upper, mid, lower}
}

export function calcRollingVwap(bars: readonly KlineTemplateBar[], period = 20): (number | null)[] {
  const p = Math.max(1, Math.round(period))
  const out: (number | null)[] = new Array(bars.length).fill(null)
  for (let i = 0; i < bars.length; i++) {
    const from = Math.max(0, i - p + 1)
    let sumPV = 0
    let sumV = 0
    let missing = false
    for (let j = from; j <= i; j++) {
      const b = bars[j]!
      if (
        b.volume == null ||
        !Number.isFinite(b.volume) ||
        b.volume < 0 ||
        !Number.isFinite(b.high) ||
        !Number.isFinite(b.low) ||
        !Number.isFinite(b.close)
      ) {
        missing = true
        break
      }
      if (b.volume > 0) {
        const tp = (b.high + b.low + b.close) / 3
        sumPV += tp * b.volume
        sumV += b.volume
      }
    }
    out[i] = !missing && sumV > 0 ? sumPV / sumV : null
  }
  return out
}

export function calcAtr(bars: readonly KlineTemplateBar[], period = 14): (number | null)[] {
  const p = Math.max(1, Math.round(period))
  const out: (number | null)[] = new Array(bars.length).fill(null)
  if (bars.length === 0) return out
  let sum = 0
  let run = 0
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!
    const prev = i > 0 ? bars[i - 1]!.close : Number.NaN
    const prevC = Number.isFinite(prev) ? prev : b.open
    const tr = Math.max(b.high - b.low, Math.abs(b.high - prevC), Math.abs(b.low - prevC))
    if (!Number.isFinite(tr) || !Number.isFinite(b.close)) {
      sum = 0
      run = 0
      continue
    }
    run += 1
    if (run <= p) {
      sum += tr
      if (run === p) out[i] = sum / p
    } else {
      out[i] = (out[i - 1]! * (p - 1) + tr) / p
    }
  }
  return out
}

export function calcSupertrend(bars: readonly KlineTemplateBar[], period = 10, mult = 3) {
  const atr = calcAtr(bars, period)
  const up: (number | null)[] = new Array(bars.length).fill(null)
  const down: (number | null)[] = new Array(bars.length).fill(null)
  let finalUpper = 0
  let finalLower = 0
  let dir: 1 | -1 = 1
  for (let i = 0; i < bars.length; i++) {
    const a = atr[i]
    const b = bars[i]!
    if (a == null || !Number.isFinite(b.high) || !Number.isFinite(b.low) || !Number.isFinite(b.close)) continue
    const hl2 = (b.high + b.low) / 2
    const basicUpper = hl2 + mult * a
    const basicLower = hl2 - mult * a
    if (i === 0 || atr[i - 1] == null) {
      finalUpper = basicUpper
      finalLower = basicLower
      dir = b.close >= hl2 ? 1 : -1
    } else {
      const prevC = bars[i - 1]!.close
      finalUpper = basicUpper < finalUpper || prevC > finalUpper ? basicUpper : finalUpper
      finalLower = basicLower > finalLower || prevC < finalLower ? basicLower : finalLower
      if (dir === 1 && b.close < finalLower) dir = -1
      else if (dir === -1 && b.close > finalUpper) dir = 1
    }
    if (dir === 1) up[i] = finalLower
    else down[i] = finalUpper
  }
  return {up, down}
}

export function calcSar(bars: readonly KlineTemplateBar[], step = 0.02, maxStep = 0.2): (number | null)[] {
  const out: (number | null)[] = new Array(bars.length).fill(null)
  if (bars.length < 2) return out
  let bull = true
  let sar = 0
  let ep = 0
  let af = step
  let run = 0
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!
    if (!Number.isFinite(b.high) || !Number.isFinite(b.low) || !Number.isFinite(b.close)) {
      run = 0
      continue
    }
    run += 1
    if (run === 1) continue
    if (run === 2) {
      const prev = bars[i - 1]!
      bull = b.close >= prev.close
      sar = bull ? prev.low : prev.high
      ep = bull ? b.high : b.low
      af = step
      out[i] = sar
      continue
    }
    const prev = bars[i - 1]!
    const prev2 = bars[i - 2]!
    sar = sar + af * (ep - sar)
    if (bull) {
      sar = Math.min(sar, prev.low, prev2.low)
      if (b.low < sar) {
        bull = false
        sar = Math.max(ep, prev.high, b.high)
        ep = b.low
        af = step
      } else if (b.high > ep) {
        ep = b.high
        af = Math.min(maxStep, af + step)
      }
    } else {
      sar = Math.max(sar, prev.high, prev2.high)
      if (b.high > sar) {
        bull = true
        sar = Math.min(ep, prev.low, b.low)
        ep = b.high
        af = step
      } else if (b.low < ep) {
        ep = b.low
        af = Math.min(maxStep, af + step)
      }
    }
    out[i] = sar
  }
  return out
}

export function calcBbi(closes: readonly number[], p1 = 3, p2 = 6, p3 = 12, p4 = 24): (number | null)[] {
  const m1 = calcSma(closes, p1)
  const m2 = calcSma(closes, p2)
  const m3 = calcSma(closes, p3)
  const m4 = calcSma(closes, p4)
  return closes.map((_, i) =>
    m1[i] != null && m2[i] != null && m3[i] != null && m4[i] != null
      ? (m1[i]! + m2[i]! + m3[i]! + m4[i]!) / 4
      : null,
  )
}

export function calcDonchian(bars: readonly KlineTemplateBar[], period = 20) {
  const p = Math.max(2, Math.round(period))
  const upper: (number | null)[] = new Array(bars.length).fill(null)
  const lower: (number | null)[] = new Array(bars.length).fill(null)
  const mid: (number | null)[] = new Array(bars.length).fill(null)
  for (let i = p - 1; i < bars.length; i++) {
    let hi = -Infinity
    let lo = Infinity
    let missing = false
    for (let j = i - p + 1; j <= i; j++) {
      const b = bars[j]!
      if (!Number.isFinite(b.high) || !Number.isFinite(b.low)) {
        missing = true
        break
      }
      if (b.high > hi) hi = b.high
      if (b.low < lo) lo = b.low
    }
    if (missing) continue
    upper[i] = hi
    lower[i] = lo
    mid[i] = (hi + lo) / 2
  }
  return {upper, mid, lower}
}

export function calcMacd(closes: readonly number[], fast = 12, slow = 26, signal = 9) {
  const ef = calcEma(closes, fast)
  const es = calcEma(closes, slow)
  const dif: (number | null)[] = closes.map((_, i) => (ef[i] != null && es[i] != null ? ef[i]! - es[i]! : null))
  const dea = calcEma(dif.map(v => (v == null ? Number.NaN : v)), signal)
  const hist = dif.map((d, i) => (d != null && dea[i] != null ? 2 * (d - dea[i]!) : null))
  return {dif, dea, hist}
}

export function calcKdj(bars: readonly KlineTemplateBar[], n = 9, m1 = 3, m2 = 3) {
  const p = Math.max(2, Math.round(n))
  const kArr: (number | null)[] = new Array(bars.length).fill(null)
  const dArr: (number | null)[] = new Array(bars.length).fill(null)
  const jArr: (number | null)[] = new Array(bars.length).fill(null)
  let k = 50
  let d = 50
  let run = 0
  for (let i = 0; i < bars.length; i++) {
    const cur = bars[i]!
    if (!Number.isFinite(cur.high) || !Number.isFinite(cur.low) || !Number.isFinite(cur.close)) {
      k = 50
      d = 50
      run = 0
      continue
    }
    run += 1
    const from = Math.max(i - run + 1, i - p + 1)
    let hi = -Infinity
    let lo = Infinity
    for (let j = from; j <= i; j++) {
      if (bars[j]!.high > hi) hi = bars[j]!.high
      if (bars[j]!.low < lo) lo = bars[j]!.low
    }
    const rsv = hi > lo ? ((cur.close - lo) / (hi - lo)) * 100 : 50
    k = ((m1 - 1) * k + rsv) / m1
    d = ((m2 - 1) * d + k) / m2
    kArr[i] = k
    dArr[i] = d
    jArr[i] = 3 * k - 2 * d
  }
  return {k: kArr, d: dArr, j: jArr}
}

export function calcRsi(closes: readonly number[], period = 14): (number | null)[] {
  const p = Math.max(2, Math.round(period))
  const out: (number | null)[] = new Array(closes.length).fill(null)
  if (closes.length <= p) return out
  let avgGain = 0
  let avgLoss = 0
  let run = 0
  for (let i = 0; i < closes.length; i++) {
    const c = closes[i]!
    if (!Number.isFinite(c)) {
      avgGain = 0
      avgLoss = 0
      run = 0
      continue
    }
    run += 1
    if (run === 1) continue
    const diff = c - closes[i - 1]!
    const gain = diff > 0 ? diff : 0
    const loss = diff < 0 ? -diff : 0
    if (run <= p + 1) {
      avgGain += gain
      avgLoss += loss
      if (run === p + 1) {
        avgGain /= p
        avgLoss /= p
        out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss)
      }
    } else {
      avgGain = (avgGain * (p - 1) + gain) / p
      avgLoss = (avgLoss * (p - 1) + loss) / p
      out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss)
    }
  }
  return out
}

export function calcWr(bars: readonly KlineTemplateBar[], period = 10): (number | null)[] {
  const p = Math.max(2, Math.round(period))
  const out: (number | null)[] = new Array(bars.length).fill(null)
  for (let i = p - 1; i < bars.length; i++) {
    let hi = -Infinity
    let lo = Infinity
    let missing = false
    for (let j = i - p + 1; j <= i; j++) {
      const b = bars[j]!
      if (!Number.isFinite(b.high) || !Number.isFinite(b.low) || !Number.isFinite(b.close)) {
        missing = true
        break
      }
      if (b.high > hi) hi = b.high
      if (b.low < lo) lo = b.low
    }
    if (missing) continue
    out[i] = hi > lo ? -((hi - bars[i]!.close) / (hi - lo)) * 100 : -50
  }
  return out
}

export function calcCci(bars: readonly KlineTemplateBar[], period = 14): (number | null)[] {
  const p = Math.max(2, Math.round(period))
  const tps = bars.map(b => (b.high + b.low + b.close) / 3)
  const sma = calcSma(tps, p)
  const out: (number | null)[] = new Array(bars.length).fill(null)
  for (let i = p - 1; i < bars.length; i++) {
    const m = sma[i]
    if (m == null) continue
    let md = 0
    for (let j = i - p + 1; j <= i; j++) md += Math.abs(tps[j]! - m)
    md /= p
    out[i] = md > 0 ? (tps[i]! - m) / (0.015 * md) : 0
  }
  return out
}

export function calcObv(bars: readonly KlineTemplateBar[], maPeriod = 30) {
  const obv: (number | null)[] = new Array(bars.length).fill(null)
  let total = 0
  let valid = false
  for (let i = 0; i < bars.length; i++) {
    const c = bars[i]!.close
    if (!Number.isFinite(c)) {
      valid = false
      continue
    }
    if (i === 0) {
      valid = true
      obv[0] = total
      continue
    }
    const prev = bars[i - 1]!.close
    const vol = bars[i]!.volume
    if (!valid || !Number.isFinite(prev) || vol == null || !Number.isFinite(vol) || vol < 0) {
      valid = false
      continue
    }
    if (c > prev) total += vol
    else if (c < prev) total -= vol
    obv[i] = total
  }
  const p = Math.max(1, Math.round(maPeriod))
  const ma: (number | null)[] = new Array(bars.length).fill(null)
  for (let i = p - 1; i < bars.length; i++) {
    let sum = 0
    let ok = true
    for (let j = i - p + 1; j <= i; j++) {
      const v = obv[j]
      if (v == null || !Number.isFinite(v)) {
        ok = false
        break
      }
      sum += v
    }
    if (ok) ma[i] = sum / p
  }
  return {obv, ma}
}

export function calcDmi(bars: readonly KlineTemplateBar[], period = 14) {
  const p = Math.max(2, Math.round(period))
  const pdi: (number | null)[] = new Array(bars.length).fill(null)
  const mdi: (number | null)[] = new Array(bars.length).fill(null)
  const adx: (number | null)[] = new Array(bars.length).fill(null)
  if (bars.length <= p) return {pdi, mdi, adx}
  let smTr = 0
  let smPdm = 0
  let smMdm = 0
  let lastAdx: number | null = null
  let dxList: number[] = []
  let run = 0
  for (let i = 0; i < bars.length; i++) {
    const cur = bars[i]!
    if (!Number.isFinite(cur.high) || !Number.isFinite(cur.low) || !Number.isFinite(cur.close)) {
      smTr = 0
      smPdm = 0
      smMdm = 0
      lastAdx = null
      dxList = []
      run = 0
      continue
    }
    run += 1
    if (run === 1) continue
    const prev = bars[i - 1]!
    const tr = Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close))
    const upMove = cur.high - prev.high
    const dnMove = prev.low - cur.low
    const pdm = upMove > dnMove && upMove > 0 ? upMove : 0
    const mdm = dnMove > upMove && dnMove > 0 ? dnMove : 0
    const step = run - 1
    if (step <= p) {
      smTr += tr
      smPdm += pdm
      smMdm += mdm
    } else {
      smTr = smTr - smTr / p + tr
      smPdm = smPdm - smPdm / p + pdm
      smMdm = smMdm - smMdm / p + mdm
    }
    if (step >= p) {
      const plus = smTr > 0 ? (smPdm / smTr) * 100 : 0
      const minus = smTr > 0 ? (smMdm / smTr) * 100 : 0
      pdi[i] = plus
      mdi[i] = minus
      const denom = plus + minus
      const dx = denom > 0 ? (Math.abs(plus - minus) / denom) * 100 : 0
      dxList.push(dx)
      if (dxList.length === p) {
        lastAdx = dxList.reduce((a, b) => a + b, 0) / p
        adx[i] = lastAdx
      } else if (dxList.length > p && lastAdx != null) {
        lastAdx = (lastAdx * (p - 1) + dx) / p
        adx[i] = lastAdx
      }
    }
  }
  return {pdi, mdi, adx}
}

export function calcBias(closes: readonly number[], period = 6): (number | null)[] {
  const ma = calcSma(closes, period)
  return closes.map((c, i) => (Number.isFinite(c) && ma[i] != null && ma[i]! > 0 ? ((c - ma[i]!) / ma[i]!) * 100 : null))
}

export function calcRoc(closes: readonly number[], period = 12, maPeriod = 6) {
  const p = Math.max(1, Math.round(period))
  const roc: (number | null)[] = new Array(closes.length).fill(null)
  for (let i = p; i < closes.length; i++) {
    const prev = closes[i - p]!
    const cur = closes[i]!
    roc[i] = Number.isFinite(cur) && Number.isFinite(prev) && prev > 0 ? ((cur - prev) / prev) * 100 : null
  }
  const maroc: (number | null)[] = new Array(closes.length).fill(null)
  const mp = Math.max(1, Math.round(maPeriod))
  for (let i = p + mp - 1; i < closes.length; i++) {
    let sum = 0
    let cnt = 0
    for (let j = i - mp + 1; j <= i; j++) {
      if (roc[j] != null) { sum += roc[j]!; cnt += 1 }
    }
    if (cnt === mp) maroc[i] = sum / mp
  }
  return {roc, maroc}
}

export function calcVr(bars: readonly KlineTemplateBar[], period = 26): (number | null)[] {
  const p = Math.max(2, Math.round(period))
  const out: (number | null)[] = new Array(bars.length).fill(null)
  for (let i = p; i < bars.length; i++) {
    let av = 0
    let bv = 0
    let cv = 0
    let missing = false
    for (let j = i - p + 1; j <= i; j++) {
      const curC = bars[j]!.close
      const prevC = bars[j - 1]!.close
      if (!Number.isFinite(curC) || !Number.isFinite(prevC)) {
        missing = true
        break
      }
      const v = bars[j]!.volume ?? 0
      if (curC > prevC) av += v
      else if (curC < prevC) bv += v
      else cv += v
    }
    if (missing) continue
    const denom = bv + cv * 0.5
    out[i] = denom > 0 ? ((av + cv * 0.5) / denom) * 100 : null
  }
  return out
}

/** Heikin Ashi 平均 K 线计算（平滑短期噪点，便于看趋势延续；遇缺口柱保持缺口并在其后重新起算）。 */
export function computeHeikinAshi(bars: readonly KlineTemplateBar[]): KlineTemplateBar[] {
  const out: KlineTemplateBar[] = []
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!
    if (!Number.isFinite(b.open) || !Number.isFinite(b.high) || !Number.isFinite(b.low) || !Number.isFinite(b.close)) {
      out.push({...b})
      continue
    }
    const prev = i > 0 ? out[i - 1] : undefined
    const prevValid = prev != null && Number.isFinite(prev.open) && Number.isFinite(prev.close)
    const haClose = (b.open + b.high + b.low + b.close) / 4
    const haOpen = prevValid ? (prev!.open + prev!.close) / 2 : (b.open + b.close) / 2
    const haHigh = Math.max(b.high, haOpen, haClose)
    const haLow = Math.min(b.low, haOpen, haClose)
    out.push({...b, open: haOpen, high: haHigh, low: haLow, close: haClose})
  }
  return out
}

/** A 股交易时段 K 线收盘倒计时（北京时间 09:30–11:30 / 13:00–15:00，非交易时段返回 null）。 */
export function computeBarCountdown(klt: Period, now: Date = new Date()): string | null {
  try {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Shanghai',
      weekday: 'short',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    const parts = Object.fromEntries(fmt.formatToParts(now).map(p => [p.type, p.value]))
    const wd = parts.weekday ?? ''
    if (wd === 'Sat' || wd === 'Sun') return null
    const hh = Number(parts.hour)
    const mm = Number(parts.minute)
    const ss = Number(parts.second)
    const totalSec = hh * 3600 + mm * 60 + ss
    const amStart = 9 * 3600 + 30 * 60
    const amEnd = 11 * 3600 + 30 * 60
    const pmStart = 13 * 3600
    const pmEnd = 15 * 3600

    let remSec = 0
    if (klt === '102' || klt === '103') {
      // 周/月线跨多交易日且受节假日影响，不以单日 15:00 冒充本周期收盘倒计时
      return null
    } else if (klt === '101') {
      if (totalSec < amStart || totalSec >= pmEnd) return null
      remSec = totalSec < amEnd ? (amEnd - totalSec) + (pmEnd - pmStart) : totalSec < pmStart ? (pmEnd - pmStart) : pmEnd - totalSec
    } else {
      const stepMin = Number(klt)
      if (!Number.isFinite(stepMin) || stepMin <= 0) return null
      const stepSec = stepMin * 60
      if (totalSec >= amStart && totalSec < amEnd) {
        const elapsed = totalSec - amStart
        remSec = stepSec - (elapsed % stepSec)
      } else if (totalSec >= pmStart && totalSec < pmEnd) {
        const elapsed = totalSec - pmStart
        remSec = stepSec - (elapsed % stepSec)
      } else {
        return null
      }
    }
    const rH = Math.floor(remSec / 3600)
    const rM = Math.floor((remSec % 3600) / 60)
    const rS = remSec % 60
    const pad = (n: number) => String(n).padStart(2, '0')
    return rH > 0 ? `${pad(rH)}:${pad(rM)}:${pad(rS)}` : `${pad(rM)}:${pad(rS)}`
  } catch {
    return null
  }
}
