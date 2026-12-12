// AI 展台与画布保护的纯逻辑（《AI展台》FR-02～FR-07）。
//
// 这一层只吃「事实」、只出「下一份定义」：不读也不写任何全局 store，不碰 DOM。
// 目的有两个：
//   1. 展台绝不改用户画布的 layouts/panels——本文件根本没有写它们的入口；
//   2. 展台的排布（复用 canvas.applyLayout 的 placeCells + planApplyLayout）与画布保护三档
//      可以在 node --experimental-strip-types 下直接单测（stageModel.test.mjs）。
// 真正的 store（stage / stageUndo / 窗口状态）与命令接线在 core/stage.ts、commands/stage.ts。

import {type Annotation, MAX_ANNOTATIONS, isAnnotation} from './annotations.ts'
import {type ApplyCell, planApplyLayout} from './applyLayout.ts'
import {compactItems, placeCells} from './layoutAuto.ts'
import type {GridItem, LayoutDef, LinkGroup, LinkGroups, LinkId, PanelInstance, SymbolRef} from './appState'

export type ContextKind = 'stock' | 'board' | 'board-ths'

export interface ContextMeta {
  code?: string
  name?: string
  bk?: string
  sector?: string
  kind?: 'industry' | 'concept'
}

/** 展台 = 不存档的临时布局：结构与 LayoutDef 相同，容器实例另放一份（id 带 st_ 前缀）。 */
export interface Stage {
  id: string
  title: string
  items: GridItem[]
  links: LinkGroups
  panels: Record<string, PanelInstance>
  createdBy: 'ai' | 'user'
  /** 关联的对话消息（消息里留「重新打开展台」）；没有就是独立打开的 */
  messageId?: string
  /** 上下文展台类型（个股/板块）：带此字段的展台支持自定义布局持久化与恢复默认 */
  contextKind?: ContextKind
  /** 当前打开的上下文元数据：供「恢复默认」原地重建当前个股/板块的默认布局 */
  contextMeta?: ContextMeta
  /** 打开时刻，YYYY-MM-DD HH:MM:SS（契约 C01） */
  openedAt: string
}

/** 一格：与 canvas.applyLayout 的格子写法同一套（契约 T06 第 2 条），坐标可省。 */
export interface StageCell {
  i?: string
  x?: number
  y?: number
  w?: number
  h?: number
  type?: string | null
  code?: string
  link?: string
  params?: Record<string, unknown>
}

/** 展台定义：消息里留的就是这一份（不存数据；重开时按定义重新取数）。 */
export interface StageDef {
  title: string
  cells: StageCell[]
  /** 联动组标的：{"1":"sz300750"} */
  links: Record<string, string>
  messageId?: string
}

export interface StageUndoEntry {
  title: string
  items: GridItem[]
  panels: Record<string, PanelInstance>
}

/** 画布保护三档（FR-07 更正）：只决定「要不要先问」，不从工具表里摘命令。 */
function blankLinks(): LinkGroups {
  const one = () => ({symbol: null, sector: null})
  return {'1': one(), '2': one(), '3': one(), '4': one()}
}

function linksOf(
  base: LinkGroups | undefined,
  extra: Record<string, string> | undefined,
  stageLinks?: Partial<Record<keyof LinkGroups, Partial<LinkGroup>>>,
): LinkGroups {
  const next: LinkGroups = base
    ? (JSON.parse(JSON.stringify(base)) as LinkGroups)
    : blankLinks()
  for (const [g, code] of Object.entries(extra ?? {})) {
    if (!(g in next)) continue
    const symbol: SymbolRef = {code}
    next[g as keyof LinkGroups] = {...next[g as keyof LinkGroups], symbol}
  }
  for (const [g, patch] of Object.entries(stageLinks ?? {})) {
    if (!(g in next) || !patch) continue
    const cur = next[g as keyof LinkGroups]
    next[g as keyof LinkGroups] = {
      symbol: patch.symbol !== undefined ? (patch.symbol ? {...patch.symbol} : null) : cur.symbol,
      sector: patch.sector !== undefined ? (patch.sector ? {...patch.sector} : null) : cur.sector,
    }
  }
  return next
}

const VALID_STAGE_LINKS = new Set<string>(['1', '2', '3', '4', 'none'])

/** 展台面板的构造：只此一处。
 *  - 未显式指定 link 时默认 'none'（AI 展台固定标的，兼容既有单测与合约）；
 *  - 显式指定 link 为 '1'..'4' 时保留展台独立联动组（panelSymbol / panelSector 自动读展台自己的 links，与主画布完全隔离）。 */
function stagePanel(
  id: string,
  cell: ApplyCell & {link?: string},
  base?: PanelInstance,
): PanelInstance {
  const type = cell.type ?? null
  const params = type ? deepClone(cell.params ?? {}) : {}
  const resolvedLink: LinkId =
    cell.link && VALID_STAGE_LINKS.has(cell.link)
      ? (cell.link as LinkId)
      : 'none'
  const next: PanelInstance = {id, type, params, link: resolvedLink}
  if (!type) return next
  const code = cell.code || ''
  if (code) next.symbol = {code, ...(base?.symbol?.name && base.symbol.code === code ? {name: base.symbol.name} : {})}
  return next
}

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v ?? null)) as T
}

export interface PlanStageInput {
  /** null/省略 = 打开新展台；给了 = 在现有展台上 stage.update */
  base: Stage | null
  stageId: string
  title: string
  cells: StageCell[]
  links?: Record<string, string>
  /** 展台独立联动组的完整初始值（同时带 symbol 与 sector，供个股/板块上下文使用） */
  stageLinks?: Partial<Record<keyof LinkGroups, Partial<LinkGroup>>>
  annotations?: unknown[]
  knownTypes: readonly string[]
  cols: number
  defaults: (type: string | null) => {w: number; h: number} | undefined
  makeId: (index: number) => string
  now: string
  messageId?: string
  contextKind?: ContextKind
  contextMeta?: ContextMeta
}

export type PlanStageResult =
  | {ok: false; reason: string}
  | {
      ok: true
      stage: Stage
      /** 挂到展台面板上的标注条数 */
      attached: number
      /** 没有对应面板（代码/类型对不上）的标注，按原样报回，不静默丢 */
      unmatched: Annotation[]
    }

/** 打开/更新展台：cells 与 canvas.applyLayout 同一写法，落位同一条 placeCells + planApplyLayout。
 *  未给的格子之外的现有容器（update 时）由 planApplyLayout 的口径移除；用户画布不出现在这里。 */
export function planStage(input: PlanStageInput): PlanStageResult {
  const baseLinks = input.base?.links
  const links = linksOf(baseLinks, input.links, input.stageLinks)
  const placed = placeCells(
    input.cells.map(c => ({x: c.x, y: c.y, w: c.w, h: c.h, type: c.type ?? null})),
    {cols: input.cols, defaults: input.defaults},
  )
  if (!placed.ok) return {ok: false, reason: placed.reason}
  const concrete: (ApplyCell & {link?: string})[] = input.cells.map((c, n) => {
    const r = placed.rects[n]!
    return {...c, x: r.x, y: r.y, w: r.w, h: r.h}
  })
  const plan = planApplyLayout({
    items: input.base?.items ?? [],
    panels: input.base?.panels ?? {},
    cells: concrete,
    knownTypes: input.knownTypes,
    makeId: input.makeId,
    panelFor: (id, cell, before) => stagePanel(id, cell as ApplyCell & {link?: string}, before),
  })
  if (!plan.ok) return {ok: false, reason: plan.reason}
  const panels: Record<string, PanelInstance> = {...(input.base?.panels ?? {})}
  for (const p of plan.create) panels[p.id] = p
  for (const p of plan.update) panels[p.id] = p
  for (const id of plan.removed) delete panels[id]
  // 几何交给库的纵向压紧（与画布 R-WB-212 同一口径），展台窗口大小不同也压得紧
  const items = compactItems(plan.items, input.cols)

  // 标注：标注本身就是面板参数（FR-01），这里把它挂到同标的、同周期的第一块展台面板上；
  // 对不上的如实报回（codes/kinds），不静默丢、也不硬塞给别的图。
  let attached = 0
  const unmatched: Annotation[] = []
  for (const raw of input.annotations ?? []) {
    if (!isAnnotation(raw)) {
      unmatched.push(raw as Annotation)
      continue
    }
    const wantType = raw.klt === 'min' ? 'minute' : 'dayk'
    const hit = items.find(it => {
      const p = panels[it.i]
      if (!p || p.type !== wantType) return false
      const pCode = p.symbol?.code ?? (p.link && p.link !== 'none' ? links[p.link]?.symbol?.code : '')
      return pCode === raw.code
    })
    if (!hit) {
      unmatched.push(raw)
      continue
    }
    // 换一个新对象再挂标注：base 的容器实例可能与现有展台共用引用，就地改会把撤销快照一起改掉
    const target = panels[hit.i]!
    const all = [...((target.params?.annotations as Annotation[] | undefined) ?? []).filter(isAnnotation), raw]
    while (all.length > MAX_ANNOTATIONS) all.shift()
    panels[hit.i] = {...target, params: {...(target.params ?? {}), annotations: all}}
    attached += 1
  }

  return {
    ok: true,
    stage: {
      id: input.base?.id ?? input.stageId,
      title: input.title.trim() || input.base?.title || 'AI 展台',
      items,
      links,
      panels,
      createdBy: input.contextKind ? 'user' : (input.base?.createdBy ?? 'ai'),
      messageId: input.messageId ?? input.base?.messageId,
      contextKind: input.contextKind ?? input.base?.contextKind,
      contextMeta: input.contextMeta ?? input.base?.contextMeta,
      openedAt: input.base?.openedAt ?? input.now,
    },
    attached,
    unmatched,
  }
}

/** 把现有展台换算成 cells（stage.update 只带要留下的容器时用；也用于「存为布局」前的对账）。 */
export function cellsOf(st: Stage): StageCell[] {
  return st.items.map(it => {
    const p = st.panels[it.i]
    const link = p?.link && p.link !== 'none' ? p.link : undefined
    return {
      i: it.i,
      x: it.x,
      y: it.y,
      w: it.w,
      h: it.h,
      type: p?.type ?? null,
      ...(link ? {link} : {}),
      ...(!link && p?.symbol?.code ? {code: p.symbol.code} : {}),
      params: deepClone(p?.params ?? {}),
    }
  })
}

/** 「存为布局」的计划：展台容器换成正式容器 id（调用方给），几何与联动组原样带走。
 *  返回的新布局与新容器由命令层一次写进 app；本函数不碰任何 store。 */
export function planStageToLayout(st: Stage, opts: {
  makePanelId: (index: number) => string
  layoutId: string
  title: string
}): {
  layout: LayoutDef
  panels: Record<string, PanelInstance>
} {
  const panels: Record<string, PanelInstance> = {}
  const items = st.items.map((it, n) => {
    const pid = opts.makePanelId(n)
    const p = st.panels[it.i]
    if (p) panels[pid] = {...deepClone(p), id: pid}
    return {...it, i: pid}
  })
  return {
    layout: {
      id: opts.layoutId,
      title: opts.title,
      items,
      links: deepClone(st.links),
    },
    panels,
  }
}
