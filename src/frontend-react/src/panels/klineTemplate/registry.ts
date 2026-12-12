// TradingView 风格「两级显隐」指标插件注册表（纯逻辑，零 React/DOM 依赖）：
//   第一级（插件级）：底座只管画裸 K 线与管理「主图叠加列表 + 副图有序栈」；
//   第二级（子图例级）：每个插件内部的每条线 / 每层柱 / 每类节点都作为独立可点图例项，
//   单击即切换显隐（兼容观澜老日K 单点 MA60/成交量/均量MA5 的交互体验，无需二级设置弹窗）。
//   第一阶段严守「源码一样，名词一样」。

export type OverlayId = 'ma' | 'boll' | 'tdSignal' | 'boxZ'
export type PaneId = 'vol' | 'perfectVol' | 'fish' | 'macd' | 'kdj'
export type TemplatePresetId = 'naked' | 'classic' | 'source5'

export interface SeriesItemDef {
  key: string
  label: string
  defaultOn: boolean
}

export interface OverlaySpec {
  id: OverlayId
  name: string
  shortName: string
  category: 'overlay'
  paintsCandles?: boolean
  desc: string
  series: readonly SeriesItemDef[]
}

export interface PaneSpec {
  id: PaneId
  name: string
  shortName: string
  category: 'basicPane' | 'sourcePane'
  desc: string
  series: readonly SeriesItemDef[]
}

export interface OverlayInstance {
  id: OverlayId
  visible: boolean
  /** 子序列级显隐开关（如 ma5/ma10/ma20/ma30/ma60、yellow/orange/marks/weakRec） */
  series: Record<string, boolean>
}

export interface PaneInstance {
  id: PaneId
  visible: boolean
  /** 子序列级显隐开关（如 vol/ma5/ma10、bars/wma5/ref2x、xys0/tier/xys1/xys2） */
  series: Record<string, boolean>
}

export interface ChartStudyState {
  overlays: OverlayInstance[]
  panes: PaneInstance[]
}

export const OVERLAY_SPECS: readonly OverlaySpec[] = [
  {
    id: 'ma',
    name: 'MA 均线',
    shortName: 'MA',
    category: 'overlay',
    desc: 'MA5 / MA10 / MA20 / MA30 / MA60 五线均价，可单击任一条单独开关',
    series: [
      {key: 'ma5', label: 'MA5', defaultOn: true},
      {key: 'ma10', label: 'MA10', defaultOn: true},
      {key: 'ma20', label: 'MA20', defaultOn: true},
      {key: 'ma30', label: 'MA30', defaultOn: true},
      {key: 'ma60', label: 'MA60', defaultOn: true},
    ],
  },
  {
    id: 'boll',
    name: 'BOLL 布林带',
    shortName: 'BOLL',
    category: 'overlay',
    desc: '20 日中轨与 ±2 倍标准差上下轨',
    series: [
      {key: 'upper', label: 'BOLL·上', defaultOn: true},
      {key: 'mid', label: 'BOLL·中', defaultOn: true},
      {key: 'lower', label: 'BOLL·下', defaultOn: true},
    ],
  },
  {
    id: 'tdSignal',
    name: '顶/底信号',
    shortName: '顶/底信号',
    category: 'overlay',
    paintsCandles: true,
    desc: '原式顶·黄K（多头锁存）/ 底·蓝K（空头锁存）互斥 + 底确认 / 黄转出 / 弱反抽节点标',
    series: [
      {key: 'yellow', label: '顶·黄K', defaultOn: true},
      {key: 'orange', label: '底·蓝K', defaultOn: true},
      {key: 'confirm', label: '底确认', defaultOn: true},
      {key: 'yellowOut', label: '黄转出', defaultOn: true},
      {key: 'weakRec', label: '弱反抽', defaultOn: false},
    ],
  },
  {
    id: 'boxZ',
    name: '横盘突破 Z',
    shortName: '横盘突破Z',
    category: 'overlay',
    desc: '15 日箱幅≤20% 放量过顶节点（◆共振 / ☆突破）与冻结上轨虚线',
    series: [
      {key: 'resonance', label: '◆共振', defaultOn: true},
      {key: 'breakout', label: '☆突破', defaultOn: true},
      {key: 'frozen', label: '冻结上轨', defaultOn: false},
    ],
  },
] as const

export const PANE_SPECS: readonly PaneSpec[] = [
  {
    id: 'vol',
    name: '成交量 VOL',
    shortName: '成交量',
    category: 'basicPane',
    desc: '标准红涨绿跌量柱 + 均量 MA5 / MA10（可单独关柱子只看均量线）',
    series: [
      {key: 'vol', label: '成交量', defaultOn: true},
      {key: 'ma5', label: '均量MA5', defaultOn: true},
      {key: 'ma10', label: '均量MA10', defaultOn: true},
    ],
  },
  {
    id: 'macd',
    name: 'MACD (12,26,9)',
    shortName: 'MACD',
    category: 'basicPane',
    desc: '国内口径 DIF / DEA 与 2×(DIF−DEA) 红绿柱',
    series: [
      {key: 'hist', label: 'MACD柱', defaultOn: true},
      {key: 'dif', label: 'DIF', defaultOn: true},
      {key: 'dea', label: 'DEA', defaultOn: true},
    ],
  },
  {
    id: 'kdj',
    name: 'KDJ (9,3,3)',
    shortName: 'KDJ',
    category: 'basicPane',
    desc: '随机摆动指标 K / D / J 与 20/80 虚线',
    series: [
      {key: 'k', label: 'K', defaultOn: true},
      {key: 'd', label: 'D', defaultOn: true},
      {key: 'j', label: 'J', defaultOn: true},
    ],
  },
  {
    id: 'perfectVol',
    name: '完美量能 + WMA5堆量',
    shortName: '完美量能',
    category: 'sourcePane',
    desc: '红绿量柱 + 顶部事件轨 + 独立倍数轴的 WMA5 连续堆量曲线（2.0× 阈值以上区分上行和退坡）',
    series: [
      {key: 'bars', label: '量能柱', defaultOn: true},
      {key: 'marks', label: '事件轨', defaultOn: true},
      {key: 'wma5', label: 'WMA5堆量', defaultOn: true},
    ],
  },
  {
    id: 'fish',
    name: '捕捞季节',
    shortName: '捕捞季节',
    category: 'sourcePane',
    desc: '动量柱 XYS0 + CYS13>5 四档定高叠柱（0.5 / 1 / 1.5 / 2）+ XYS1 / XYS2',
    series: [
      {key: 'xys0', label: '动量柱', defaultOn: true},
      {key: 'tier', label: '四档叠柱', defaultOn: true},
      {key: 'xys1', label: 'XYS1', defaultOn: true},
      {key: 'xys2', label: 'XYS2', defaultOn: true},
    ],
  },
] as const

export const OVERLAY_BY_ID: Readonly<Record<OverlayId, OverlaySpec>> = Object.fromEntries(
  OVERLAY_SPECS.map(s => [s.id, s]),
) as Record<OverlayId, OverlaySpec>

export const PANE_BY_ID: Readonly<Record<PaneId, PaneSpec>> = Object.fromEntries(
  PANE_SPECS.map(s => [s.id, s]),
) as Record<PaneId, PaneSpec>

export interface TemplatePresetSpec {
  id: TemplatePresetId
  label: string
  hint: string
}

export const TEMPLATE_PRESETS: readonly TemplatePresetSpec[] = [
  {id: 'classic', label: '标准经典', hint: '红涨绿跌标准 K 线 + 五条 MA + 成交量 VOL（均量MA5/10）'},
  {id: 'naked', label: '纯裸K', hint: '零叠加、零副图，纯粹看价格形态'},
  {id: 'source5', label: '4组原式', hint: '顶底、横盘Z、完美量能、捕捞，附可关闭的 MA'},
] as const

function defaultSeriesMap(defs: readonly SeriesItemDef[]): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  for (const d of defs) out[d.key] = d.defaultOn
  return out
}

export function isSeriesOn(inst: {visible: boolean; series: Record<string, boolean>} | undefined, key: string): boolean {
  if (!inst || !inst.visible) return false
  return inst.series[key] !== false
}

export function applyPreset(preset: TemplatePresetId): ChartStudyState {
  if (preset === 'naked') {
    return {overlays: [], panes: []}
  }
  if (preset === 'source5') {
    return {
      overlays: [
        {id: 'ma', visible: true, series: {ma5: true, ma10: true, ma20: true, ma30: false, ma60: false}},
        {id: 'tdSignal', visible: true, series: defaultSeriesMap(OVERLAY_BY_ID.tdSignal.series)},
        {id: 'boxZ', visible: true, series: defaultSeriesMap(OVERLAY_BY_ID.boxZ.series)},
      ],
      panes: [
        {id: 'perfectVol', visible: true, series: defaultSeriesMap(PANE_BY_ID.perfectVol.series)},
        {id: 'fish', visible: true, series: defaultSeriesMap(PANE_BY_ID.fish.series)},
      ],
    }
  }
  return {
    overlays: [{id: 'ma', visible: true, series: defaultSeriesMap(OVERLAY_BY_ID.ma.series)}],
    panes: [{id: 'vol', visible: true, series: defaultSeriesMap(PANE_BY_ID.vol.series)}],
  }
}

export function toggleOverlay(state: ChartStudyState, id: OverlayId): ChartStudyState {
  if (state.overlays.some(o => o.id === id)) {
    return {...state, overlays: state.overlays.filter(o => o.id !== id)}
  }
  return {
    ...state,
    overlays: [...state.overlays, {id, visible: true, series: defaultSeriesMap(OVERLAY_BY_ID[id].series)}],
  }
}

export function setOverlayVisible(state: ChartStudyState, id: OverlayId, visible: boolean): ChartStudyState {
  return {...state, overlays: state.overlays.map(o => (o.id === id ? {...o, visible} : o))}
}

export function toggleOverlaySeries(state: ChartStudyState, id: OverlayId, key: string): ChartStudyState {
  return {
    ...state,
    overlays: state.overlays.map(o =>
      o.id === id ? {...o, visible: true, series: {...o.series, [key]: !(o.series[key] !== false)}} : o,
    ),
  }
}

export function removeOverlay(state: ChartStudyState, id: OverlayId): ChartStudyState {
  return {...state, overlays: state.overlays.filter(o => o.id !== id)}
}

export function togglePane(state: ChartStudyState, id: PaneId): ChartStudyState {
  if (state.panes.some(p => p.id === id)) {
    return {...state, panes: state.panes.filter(p => p.id !== id)}
  }
  return {
    ...state,
    panes: [...state.panes, {id, visible: true, series: defaultSeriesMap(PANE_BY_ID[id].series)}],
  }
}

export function setPaneVisible(state: ChartStudyState, id: PaneId, visible: boolean): ChartStudyState {
  return {...state, panes: state.panes.map(p => (p.id === id ? {...p, visible} : p))}
}

export function togglePaneSeries(state: ChartStudyState, id: PaneId, key: string): ChartStudyState {
  return {
    ...state,
    panes: state.panes.map(p =>
      p.id === id ? {...p, visible: true, series: {...p.series, [key]: !(p.series[key] !== false)}} : p,
    ),
  }
}

export function removePane(state: ChartStudyState, id: PaneId): ChartStudyState {
  return {...state, panes: state.panes.filter(p => p.id !== id)}
}

export function movePane(state: ChartStudyState, id: PaneId, dir: -1 | 1): ChartStudyState {
  const idx = state.panes.findIndex(p => p.id === id)
  const target = idx + dir
  if (idx < 0 || target < 0 || target >= state.panes.length) return state
  const next = state.panes.slice()
  const [item] = next.splice(idx, 1)
  next.splice(target, 0, item)
  return {...state, panes: next}
}

export function detectActivePreset(state: ChartStudyState): TemplatePresetId | 'custom' {
  const oIds = state.overlays.filter(o => o.visible).map(o => o.id).join(',')
  const pIds = state.panes.filter(p => p.visible).map(p => p.id).join(',')
  if (state.overlays.length === 0 && state.panes.length === 0) return 'naked'
  if (oIds === 'ma' && pIds === 'vol' && state.overlays.length === 1 && state.panes.length === 1) {
    return 'classic'
  }
  if (
    oIds === 'ma,tdSignal,boxZ' &&
    pIds === 'perfectVol,fish' &&
    state.overlays.length === 3 &&
    state.panes.length === 2
  ) {
    return 'source5'
  }
  return 'custom'
}

export function hasSourceStudyMounted(state: ChartStudyState): boolean {
  return (
    state.overlays.some(o => o.id === 'tdSignal' || o.id === 'boxZ') ||
    state.panes.some(p => p.id === 'perfectVol' || p.id === 'fish')
  )
}

const VALID_OVERLAY_IDS = new Set<string>(OVERLAY_SPECS.map(s => s.id))
const VALID_PANE_IDS = new Set<string>(PANE_SPECS.map(s => s.id))

/** 校验并还原持久化在 PanelInstance.params.studies 里的叠加与多副图状态（非法存档安全回退）。 */
export function parseStudyState(raw: unknown): ChartStudyState | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as {overlays?: unknown; panes?: unknown}
  if (!Array.isArray(obj.overlays) || !Array.isArray(obj.panes)) return null
  const overlays: OverlayInstance[] = []
  const seenOv = new Set<string>()
  for (const item of obj.overlays) {
    if (!item || typeof item !== 'object') continue
    const rec = item as {id?: unknown; visible?: unknown; series?: unknown}
    if (typeof rec.id !== 'string' || !VALID_OVERLAY_IDS.has(rec.id) || seenOv.has(rec.id)) continue
    seenOv.add(rec.id)
    const spec = OVERLAY_BY_ID[rec.id as OverlayId]
    const baseSeries = defaultSeriesMap(spec.series)
    const rawSeries = rec.series && typeof rec.series === 'object' ? (rec.series as Record<string, unknown>) : {}
    for (const d of spec.series) {
      if (typeof rawSeries[d.key] === 'boolean') baseSeries[d.key] = rawSeries[d.key] as boolean
    }
    overlays.push({id: rec.id as OverlayId, visible: rec.visible !== false, series: baseSeries})
  }
  const panes: PaneInstance[] = []
  const seenPane = new Set<string>()
  for (const item of obj.panes) {
    if (!item || typeof item !== 'object') continue
    const rec = item as {id?: unknown; visible?: unknown; series?: unknown}
    if (typeof rec.id !== 'string' || !VALID_PANE_IDS.has(rec.id) || seenPane.has(rec.id)) continue
    seenPane.add(rec.id)
    const spec = PANE_BY_ID[rec.id as PaneId]
    const baseSeries = defaultSeriesMap(spec.series)
    const rawSeries = rec.series && typeof rec.series === 'object' ? (rec.series as Record<string, unknown>) : {}
    for (const d of spec.series) {
      if (typeof rawSeries[d.key] === 'boolean') baseSeries[d.key] = rawSeries[d.key] as boolean
    }
    panes.push({id: rec.id as PaneId, visible: rec.visible !== false, series: baseSeries})
  }
  return {overlays, panes}
}

export function resolveKlineTemplateStudies(params?: Record<string, unknown>): ChartStudyState {
  const saved = parseStudyState(params?.studies)
  if (saved) return saved
  const preset = params?.preset
  return applyPreset(preset === 'naked' || preset === 'source5' ? preset : 'classic')
}

/** 将旧版 DayK 的 params.indicators ({main: ['MA'|'BOLL'], sub: 'VOL'|'MACD'|'KDJ'|null}) 映射到新 ChartStudyState。 */
export function studiesFromLegacyIndicators(raw: unknown): ChartStudyState {
  if (!raw || typeof raw !== 'object') return applyPreset('classic')
  const obj = raw as {main?: unknown; sub?: unknown}
  const main = Array.isArray(obj.main) ? obj.main : ['MA']
  const overlays: OverlayInstance[] = []
  if (main.includes('MA')) {
    overlays.push({id: 'ma', visible: true, series: defaultSeriesMap(OVERLAY_BY_ID.ma.series)})
  }
  if (main.includes('BOLL')) {
    overlays.push({id: 'boll', visible: true, series: defaultSeriesMap(OVERLAY_BY_ID.boll.series)})
  }
  const panes: PaneInstance[] = []
  const sub = obj.sub === undefined ? 'VOL' : obj.sub
  if (sub === 'VOL') panes.push({id: 'vol', visible: true, series: defaultSeriesMap(PANE_BY_ID.vol.series)})
  else if (sub === 'MACD') panes.push({id: 'macd', visible: true, series: defaultSeriesMap(PANE_BY_ID.macd.series)})
  else if (sub === 'KDJ') panes.push({id: 'kdj', visible: true, series: defaultSeriesMap(PANE_BY_ID.kdj.series)})
  return {overlays, panes}
}

/** 反向映射常规主/副图到旧 indicators 形态，保证 AI chart.setIndicators 与 snapshot().data.indicators 始终同步。 */
export function legacyIndicatorsFromStudies(state: ChartStudyState): {main: ('MA' | 'BOLL')[]; sub: 'VOL' | 'MACD' | 'KDJ' | null} {
  const main: ('MA' | 'BOLL')[] = []
  if (state.overlays.some(o => o.id === 'ma' && o.visible)) main.push('MA')
  if (state.overlays.some(o => o.id === 'boll' && o.visible)) main.push('BOLL')
  const firstStdPane = state.panes.find(p => p.visible && (p.id === 'vol' || p.id === 'macd' || p.id === 'kdj'))
  const sub =
    firstStdPane?.id === 'vol'
      ? 'VOL'
      : firstStdPane?.id === 'macd'
        ? 'MACD'
        : firstStdPane?.id === 'kdj'
          ? 'KDJ'
          : null
  return {main, sub}
}

/** 解析桌面端日K容器的指标状态：优先新 params.studies，其次兼容旧 params.indicators，默认「标准经典」。 */
export function resolveDaykStudies(params: Record<string, unknown> | undefined): ChartStudyState {
  const parsed = parseStudyState(params?.studies)
  if (parsed) return parsed
  if (params && 'indicators' in params && params.indicators != null) {
    return studiesFromLegacyIndicators(params.indicators)
  }
  return applyPreset('classic')
}

export function paneStretchFactors(visibleSubCount: number): number[] {
  if (visibleSubCount <= 0) return [1]
  if (visibleSubCount === 1) return [0.70, 0.30]
  if (visibleSubCount === 2) return [0.54, 0.23, 0.23]
  if (visibleSubCount === 3) return [0.46, 0.18, 0.18, 0.18]
  const main = 0.4
  const each = (1 - main) / visibleSubCount
  return [main, ...Array.from({length: visibleSubCount}, () => each)]
}
