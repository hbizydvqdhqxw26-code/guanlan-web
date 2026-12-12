import {backend} from '../../core/backend'
import type {
  CustomIndicatorSpecWire as BackendCustomIndicatorSpecWire,
  IndicatorGlossaryEntryWire as BackendGlossaryEntryWire,
  LegendNoteWire as BackendLegendNoteWire,
  TermGlossaryWire as BackendTermGlossaryWire,
} from '../../core/screenerWire'
import {createStore} from '../../core/store'
import {
  CUSTOM_INDICATOR_COLOR_KEYS,
  buildCustomIndicatorLegendGuide,
  type CustomIndicatorColor,
  type CustomIndicatorOutputType,
  type CustomIndicatorSpecWire as EditorCustomIndicatorSpecWire,
  type IndicatorGlossaryEntryWire as TipGlossaryEntryWire,
  type IndicatorGlossarySource,
  type LegendNoteWire as TipLegendNoteWire,
} from './customIndicatorTypes'

export interface IndicatorRegistryState {
  loaded: boolean
  glossary: readonly BackendGlossaryEntryWire[]
  customIndicators: readonly BackendCustomIndicatorSpecWire[]
}

export const indicatorRegistryStore = createStore<IndicatorRegistryState>({
  loaded: false,
  glossary: [],
  customIndicators: [],
})

let inflightLoad: Promise<void> | null = null

const VALID_COLORS = new Set<string>(CUSTOM_INDICATOR_COLOR_KEYS)

function normalizeTone(raw?: string): CustomIndicatorColor {
  const t = (raw ?? '').trim().toLowerCase()
  if (VALID_COLORS.has(t)) return t as CustomIndicatorColor
  if (t === 'purple') return 'accent'
  return 'muted'
}

function normalizeOrigin(origin?: string): IndicatorGlossarySource {
  switch ((origin ?? '').trim().toLowerCase()) {
    case 'strict_source':
    case 'strict':
      return 'strict'
    case 'enhanced':
      return 'enhanced'
    case 'custom':
      return 'custom'
    default:
      return 'standard'
  }
}

function mapLegendGuide(notes?: readonly BackendLegendNoteWire[]): TipLegendNoteWire[] {
  if (!notes?.length) return []
  return notes.map(n => ({
    color: normalizeTone(n.tone),
    label: n.label,
    meaning: n.meaning,
  }))
}

/** 将后端单真源 TermGlossaryWire 适配为 IndicatorGlossaryTip 消费的视图模型。 */
export function termGlossaryToTipEntry(term: string, g: BackendTermGlossaryWire): TipGlossaryEntryWire {
  return {
    term,
    source: normalizeOrigin(g.origin),
    summary: g.summary,
    formulaHint: g.formulaHint,
    caveat: g.caveat,
    legendGuide: mapLegendGuide(g.legendGuide),
  }
}

/** 将后端保存的 CustomIndicatorSpecWire 适配为 CustomIndicatorDialog 编辑态模型。 */
export function backendCustomSpecToEditor(spec: BackendCustomIndicatorSpecWire): EditorCustomIndicatorSpecWire {
  const outputs = (spec.outputs ?? []).map(o => ({
    key: o.key,
    label: o.label,
    expression: o.expression,
    type: (o.type || 'line') as CustomIndicatorOutputType,
    color: o.color ? normalizeTone(o.color) : undefined,
    rules: o.rules?.map(r => ({
      condition: r.condition,
      color: normalizeTone(r.color),
      legend: r.legend,
    })),
  }))
  const legendGuide = spec.glossary?.legendGuide?.length
    ? mapLegendGuide(spec.glossary.legendGuide)
    : buildCustomIndicatorLegendGuide(outputs)
  return {
    id: spec.id,
    name: spec.name,
    abbr: spec.abbr,
    kind: spec.kind === 'overlay' ? 'overlay' : 'pane',
    vars: (spec.vars ?? []).map(v => ({key: v.key, expression: v.expression})),
    outputs,
    glossary: {
      term: spec.name || spec.abbr || spec.id,
      source: 'custom',
      summary: spec.glossary?.summary ?? '',
      formulaHint: spec.glossary?.formulaHint,
      caveat: spec.glossary?.caveat,
      legendGuide,
    },
    rawFormula: spec.rawFormula ?? '',
    createdAt: spec.createdAt,
    updatedAt: spec.updatedAt,
  }
}

/** 将 CustomIndicatorDialog 编辑态模型转回后端 CustomIndicatorSpecWire。 */
export function editorCustomSpecToBackend(spec: EditorCustomIndicatorSpecWire): BackendCustomIndicatorSpecWire {
  return {
    id: spec.id.trim().toLowerCase(),
    name: spec.name.trim(),
    abbr: spec.abbr.trim(),
    kind: spec.kind,
    vars: spec.vars.map(v => ({key: v.key.trim(), expression: v.expression.trim()})),
    outputs: spec.outputs.map(o => ({
      key: o.key.trim(),
      label: o.label.trim() || o.key.trim(),
      expression: o.expression.trim(),
      type: o.type,
      color: o.color,
      rules: o.rules?.map(r => ({
        condition: r.condition.trim(),
        color: r.color,
        legend: r.legend.trim(),
      })),
    })),
    glossary: {
      origin: 'custom',
      summary: spec.glossary.summary.trim(),
      formulaHint: spec.glossary.formulaHint?.trim() || undefined,
      caveat: spec.glossary.caveat?.trim() || undefined,
      legendGuide: (spec.glossary.legendGuide ?? []).map(n => ({
        label: n.label,
        tone: n.color,
        meaning: n.meaning,
      })),
    },
    rawFormula: spec.rawFormula,
    createdAt: spec.createdAt,
    updatedAt: spec.updatedAt,
  }
}

/** 从后端单一真源加载 24 项内置指标词典与自定义指标清单（幂等合并并发请求）。 */
export async function ensureIndicatorRegistry(force = false): Promise<void> {
  if (!force && indicatorRegistryStore.get().loaded) return
  if (inflightLoad && !force) return inflightLoad
  inflightLoad = (async () => {
    try {
      const api = backend()
      const cat = await api.GetScreenerCatalog()
      indicatorRegistryStore.set({loaded:true,glossary:cat.indicatorGlossary,customIndicators:cat.customIndicators})
    } finally {
      inflightLoad = null
    }
  })()
  return inflightLoad
}

/** 保存自定义指标到后端并立即同步前端共享注册表。 */
export async function persistCustomIndicator(
  editorSpec: EditorCustomIndicatorSpecWire,
): Promise<BackendCustomIndicatorSpecWire> {
  const api = backend()
  const payload = editorCustomSpecToBackend(editorSpec)
  const saved = await api.SaveCustomIndicator(payload)
  const cur = indicatorRegistryStore.get()
  const idx = cur.customIndicators.findIndex(c => c.id === saved.id)
  const next =
    idx >= 0
      ? [...cur.customIndicators.slice(0, idx), saved, ...cur.customIndicators.slice(idx + 1)]
      : [...cur.customIndicators, saved]
  indicatorRegistryStore.set({...cur, loaded: true, customIndicators: next})
  return saved
}

/** 删除自定义指标并同步前端共享注册表。 */
export async function removeCustomIndicator(id: string): Promise<void> {
  const api = backend()
  if (api.DeleteCustomIndicator) {
    await api.DeleteCustomIndicator(id)
  }
  const key = id.trim().toLowerCase()
  const cur = indicatorRegistryStore.get()
  indicatorRegistryStore.set({
    ...cur,
    customIndicators: cur.customIndicators.filter(c => c.id !== key),
  })
}

/**
 * 按超级图表 studyId 与可选 seriesKey 检索单真源术语浮卡模型：
 * 优先命中子术语（如 wma5 / xys1 / tier / superCh / yellowOut），回退到指标总说明（附带完整防误读红线）。
 */
export function lookupStudyGlossaryTip(
  glossaryList: readonly BackendGlossaryEntryWire[],
  studyId: string,
  seriesKey?: string,
  displayLabel?: string,
): TipGlossaryEntryWire | null {
  const entry = glossaryList.find(g => g.id === studyId || g.abbr.toLowerCase() === studyId.toLowerCase())
  if (!entry) return null
  if (seriesKey && entry.subTerms) {
    const sub =
      entry.subTerms[seriesKey] ??
      entry.subTerms[`${entry.abbr.toLowerCase()}_${seriesKey}`] ??
      entry.subTerms[seriesKey.toLowerCase()]
    if (sub) {
      return {
        term: displayLabel ? `${entry.abbr} · ${displayLabel}` : `${entry.abbr} · ${seriesKey}`,
        source: normalizeOrigin(sub.origin || entry.glossary.origin),
        summary: sub.summary,
        formulaHint: sub.formulaHint || entry.glossary.formulaHint,
        caveat: sub.caveat || entry.glossary.caveat,
        legendGuide: mapLegendGuide(sub.legendGuide?.length ? sub.legendGuide : entry.glossary.legendGuide),
      }
    }
  }
  return termGlossaryToTipEntry(`${entry.abbr} · ${entry.name}`, entry.glossary)
}
