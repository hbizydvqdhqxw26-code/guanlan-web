import type {LinkId} from './appState'
import type {ContextKind, ContextMeta, Stage, StageCell} from './stageModel'

// 个股上下文 / 板块上下文自定义布局模板的纯逻辑（node --experimental-strip-types 可直接单测）。

const VALID_LINKS = new Set<string>(['1', '2', '3', '4', 'none'])
const EPHEMERAL_KEYS = new Set(['bk', 'name', 'sel', 'selName', 'focus', 'keyword', 'annotations'])

export interface ContextTemplateCell {
  x: number
  y: number
  w: number
  h: number
  type: string | null
  link: LinkId
  params?: Record<string, unknown>
  /** 仅当用户把某格设为「不联动」并显式固定了参照标的（如上证指数）时保存 */
  fixedCode?: string
}

export type ContextTemplateMap = Partial<Record<ContextKind, ContextTemplateCell[]>>

function stripEphemeralParams(raw: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!raw) return undefined
  const next: Record<string, unknown> = {}
  let count = 0
  for (const [k, v] of Object.entries(raw)) {
    if (EPHEMERAL_KEYS.has(k) || v === undefined) continue
    next[k] = JSON.parse(JSON.stringify(v)) as unknown
    count += 1
  }
  return count > 0 ? next : undefined
}

/** 从当前上下文展台提取可复用的模板格数组。 */
export function extractContextTemplate(st: Stage): ContextTemplateCell[] {
  return st.items.map(it => {
    const p = st.panels[it.i]
    const link: LinkId = p?.link && VALID_LINKS.has(p.link) ? p.link : '1'
    const params = stripEphemeralParams(p?.params)
    const fixedCode = link === 'none' && p?.symbol?.code ? p.symbol.code : undefined
    return {
      x: it.x,
      y: it.y,
      w: it.w,
      h: it.h,
      type: p?.type ?? null,
      link,
      ...(params ? {params} : {}),
      ...(fixedCode ? {fixedCode} : {}),
    }
  })
}

/** 把保存的上下文模板按当前打开的个股/板块元数据实例化成 StageCell[]。 */
export function materializeContextCells(
  template: readonly ContextTemplateCell[],
  kind: ContextKind,
  meta: ContextMeta,
): StageCell[] {
  return template.map(cell => {
    const params: Record<string, unknown> = cell.params ? (JSON.parse(JSON.stringify(cell.params)) as Record<string, unknown>) : {}
    if ((kind === 'board' || kind === 'board-ths') && cell.type === 'fundflow' && meta.bk && cell.link !== 'none') {
      if (params.tab !== 'stock') {
        params.tab = meta.kind === 'concept' ? 'concept' : 'sector'
        params.sel = meta.bk
        params.selName = meta.name ?? ''
      }
    }
    if (kind === 'stock' && cell.type === 'anomaly' && meta.code && params.mode === 'hist') {
      params.keyword = meta.code.replace(/^(sh|sz|bj)/i, '')
    }
    const hasParams = Object.keys(params).length > 0
    return {
      x: cell.x,
      y: cell.y,
      w: cell.w,
      h: cell.h,
      type: cell.type,
      link: cell.link,
      ...(cell.link === 'none' && cell.fixedCode ? {code: cell.fixedCode} : {}),
      ...(hasParams ? {params} : {}),
    }
  })
}

function isValidCell(v: unknown): v is ContextTemplateCell {
  if (!v || typeof v !== 'object') return false
  const c = v as Record<string, unknown>
  return (
    Number.isInteger(c.x) && (c.x as number) >= 0 &&
    Number.isInteger(c.y) && (c.y as number) >= 0 &&
    Number.isInteger(c.w) && (c.w as number) >= 1 &&
    Number.isInteger(c.h) && (c.h as number) >= 1 &&
    (c.type === null || typeof c.type === 'string') &&
    typeof c.link === 'string' && VALID_LINKS.has(c.link)
  )
}

export function parseTemplateMap(raw: string | null): ContextTemplateMap {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object') return {}
    const out: ContextTemplateMap = {}
    for (const kind of ['stock', 'board', 'board-ths'] as const) {
      const list = parsed[kind]
      if (Array.isArray(list) && list.length > 0 && list.every(isValidCell)) {
        out[kind] = list
      }
    }
    return out
  } catch {
    return {}
  }
}
