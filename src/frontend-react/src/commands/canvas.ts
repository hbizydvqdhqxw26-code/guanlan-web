import {z} from 'zod'
import {GRID, activeLayout, app, blankLinks, newId, panelLink, type GridItem, type LayoutDef, type LinkGroups, type PanelInstance} from '../core/appState'
import {defineCommand} from '../core/commands'
import {ENUM_COMPAT, compatEnum} from '../core/enumCompat'
import {checkItems} from '../core/grid'
import {compactItems, placeCells} from '../core/layoutAuto'
import {canEditLayout} from '../core/mode'
import {getPanelDef, panelTypes} from '../core/panels'
import {persistStageTemplateIfContext} from '../core/contextTemplates'
import {findPanel, isStagePanel, newStagePanelId, stage, updatePanel} from '../core/stage'
import {knownSymbolName} from '../core/symbolName'
import {selectPanel, pointer} from '../core/uiState'
import {showToast} from '../core/toast'
import {localStamp, normalizeCode} from '../lib/format'
import {makeNote, NOTE_MAX, type PanelNote} from '../core/panelNote'
import {swapPlacement} from '../canvas/swap'
import {appendBottom} from '../canvas/layoutAdd'
import {planApplyLayout} from '../core/applyLayout'
import {mergePanelParams} from './panelParams'
import {panelWithSymbol} from './panelSymbol'

/** 任意一段几何在写进状态前都过这一道（R-WB-212）：交给库的纵向压紧。
 *  addPanel / removePanel / insertAt / applyTemplate / swap / setLayout 与读档共用它，
 *  画布上不再有第二条自己算的落位路径。 */
export function compacted(items: GridItem[]): GridItem[] {
  return compactItems(items, GRID.cols)
}

function setItems(layoutId: string, items: GridItem[]) {
  app.set(s => ({...s, layouts: s.layouts.map(l => (l.id === layoutId ? {...l, items: compacted(items)} : l))}))
}

/** 参数槽是普通 JSON：键序不同也算同一份，排序后再比（R-WB-023：同组件同参数再填一次不记）。 */
function sameParamSlot(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): string => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'undefined'
    if (Array.isArray(v)) return `[${v.map(norm).join(',')}]`
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).sort().map(k => `${JSON.stringify(k)}:${norm(o[k])}`).join(',')}}`
  }
  return norm(a) === norm(b)
}

/** 只比几何：同 id 的 x/y/w/h 全相同就算没变（数组顺序会被 RGL 重排，不算变化）。 */
function sameGeometry(a: GridItem[], b: GridItem[]): boolean {
  if (a.length !== b.length) return false
  const m = new Map(b.map(it => [it.i, it]))
  return a.every(it => {
    const o = m.get(it.i)
    return !!o && o.x === it.x && o.y === it.y && o.w === it.w && o.h === it.h
  })
}

/** 预制布局（卡 1 第 10 行）：坐标照抄旧 Vue 复盘版 `Workbench.vue:255-271`（该前端已移除）。
 *  套进去的每一格都是**空白容器**（type:null、id 前缀 bl、联动组 1），组件再由用户往里填；
 *  当前布局已有组件时按数组顺序带进前 N 格（复盘版 applyTemplate）。
 *  两个带组件的文字模板（自选 + 盘口、日K + 盘口 + 自选）按用户 11-07 原话取消。
 *  R-WB-041：每个数量的默认模板与 `canvas.addPanel` 共用 DEFAULT_CELLS（同一版几何），
 *  现有模板作为替代保留。 */
export interface GridTemplate {
  key: string
  title: string
  cells: [number, number, number, number][]
}

export type CellRect = [number, number, number, number]

/** 预制布局的几何表（1–9 格）。数组顺序 = 容器加入顺序。
 *  R-WB-111/115：这张表**只给预制布局用**（R-WB-114 先按复盘版原样，不动）；
 *  `canvas.addPanel` 不再查表，改走 `canvas/layoutAdd.ts` 的单算法。 */
export const DEFAULT_CELLS: Record<number, CellRect[]> = {
  1: [[0, 0, 12, 24]],
  2: [[0, 0, 12, 12], [0, 12, 12, 12]],
  3: [[0, 0, 12, 12], [0, 12, 6, 12], [6, 12, 6, 12]],
  4: [[0, 0, 6, 12], [6, 0, 6, 12], [0, 12, 6, 12], [6, 12, 6, 12]],
  5: [[0, 0, 6, 12], [6, 0, 6, 12], [0, 12, 4, 12], [4, 12, 4, 12], [8, 12, 4, 12]],
  6: [[0, 0, 4, 12], [4, 0, 4, 12], [8, 0, 4, 12], [0, 12, 4, 12], [4, 12, 4, 12], [8, 12, 4, 12]],
  7: [[0, 0, 4, 12], [4, 0, 4, 12], [8, 0, 4, 12], [0, 12, 3, 12], [3, 12, 3, 12], [6, 12, 3, 12], [9, 12, 3, 12]],
  8: [[0, 0, 3, 12], [3, 0, 3, 12], [6, 0, 3, 12], [9, 0, 3, 12], [0, 12, 3, 12], [3, 12, 3, 12], [6, 12, 3, 12], [9, 12, 3, 12]],
  9: [[0, 0, 4, 8], [4, 0, 4, 8], [8, 0, 4, 8], [0, 8, 4, 8], [4, 8, 4, 8], [8, 8, 4, 8], [0, 16, 4, 8], [4, 16, 4, 8], [8, 16, 4, 8]],
}

function cellsOf(n: number): [number, number, number, number][] {
  return DEFAULT_CELLS[n].map(([x, y, w, h]) => [x, y, w, h])
}


/** 套用预制布局的两种结果：编辑态改的是当前布局（可撤销回上一份容器安排与容器表），
 *  看盘态新建了一套布局（撤销时整套摘掉、切回原来的布局）。 */
export interface EditApplyResult {
  mode: 'edit'
  layoutId: string
  dropped: number
  addedIds: string[]
  removed: string[]
  prev: {items: GridItem[]; panels: Record<string, PanelInstance>}
}
export interface ViewApplyResult {
  mode: 'view'
  layoutId: string
  dropped: number
  panelIds: string[]
  prevActive: string
}
export type ApplyTemplateResult = EditApplyResult | ViewApplyResult

/** 一次铺开的结果：要落多少格、新建/复用/删除/清空各是哪些容器，以及撤销要的整份快照。 */
export interface ApplyLayoutResult {
  layoutId: string
  count: number
  typed: number
  created: string[]
  reused: string[]
  removed: string[]
  cleared: string[]
  /** 每格最终的 id、类型、几何与联动组——后面的命令直接用这里的 id，不再额外读一次（契约 T06 第 2 条） */
  cells: {i: string; type: string | null; x: number; y: number; w: number; h: number; link: string}[]
  prev: {items: GridItem[]; panels: Record<string, PanelInstance>; links: LinkGroups}
}

export const GRID_TEMPLATES: GridTemplate[] = [
  {key: 'one', title: '单格', cells: cellsOf(1)},
  // 2 格默认上下；左右、窄列作为替代保留
  {key: '2h', title: '上下两格', cells: cellsOf(2)},
  {key: '2v', title: '左右两格', cells: [[0, 0, 6, 24], [6, 0, 6, 24]]},
  {key: 'narrowL', title: '左窄右宽', cells: [[0, 0, 3, 24], [3, 0, 9, 24]]},
  {key: 'narrowR', title: '左宽右窄', cells: [[0, 0, 9, 24], [9, 0, 3, 24]]},
  // 3 格默认 B（上一下二）；其余三格结构作为替代保留
  {key: 't1b2', title: '上一下二', cells: cellsOf(3)},
  {key: '3v', title: '三列', cells: [[0, 0, 4, 24], [4, 0, 4, 24], [8, 0, 4, 24]]},
  {key: '3h', title: '三行', cells: [[0, 0, 12, 8], [0, 8, 12, 8], [0, 16, 12, 8]]},
  {key: 'l1r2', title: '左一右二', cells: [[0, 0, 6, 24], [6, 0, 6, 12], [6, 12, 6, 12]]},
  {key: 'l2r1', title: '左二右一', cells: [[0, 0, 6, 12], [0, 12, 6, 12], [6, 0, 6, 24]]},
  {key: 'wideTop', title: '上宽下二', cells: [[0, 0, 12, 14], [0, 14, 6, 10], [6, 14, 6, 10]]},
  {key: 'grid4', title: '四格 2×2', cells: cellsOf(4)},
  {key: 'grid5', title: '五格 上2下3', cells: cellsOf(5)},
  {key: 'grid6', title: '六格 3×2', cells: cellsOf(6)},
  {key: 'grid7', title: '七格 上3下4', cells: cellsOf(7)},
  {key: 'grid8', title: '八格 4×2', cells: cellsOf(8)},
  {key: 'grid9', title: '九格 3×3', cells: cellsOf(9)},
]

function uniqueTitle(base: string, layouts: LayoutDef[]): string {
  const used = new Set(layouts.map(l => l.title))
  if (!used.has(base)) return base
  let i = 2
  while (used.has(`${base} ${i}`)) i++
  return `${base} ${i}`
}

/** 空白容器的缺省尺寸（格）：与组件库点选新建、预制模板里空格同一档。 */
export const BLANK_CELL_H = 8
export const BLANK_CELL_W = 4

defineCommand({
  id: 'canvas.addPanel',
  title: '在当前布局新建一个空白容器：接在现有内容最低处、整宽，落位由网格库的纵向压紧算（上面有整行空着就升上去），不设容器个数上限。type 是给模型与脚本的捷径，等价于「建空白容器 + panel.fill」',
  params: z.object({
    type: z.enum(panelTypes()).nullable().optional().describe('组件类型；省略或 null = 空白容器（界面入口都走这一档）'),
    code: z.string().optional().describe('固定显示的证券代码，如 sh600519（随 type 一起给；只给 code 会失败）'),
  }),
  risk: 'edit',
  layoutEdit: true,
  notice: true,
  describe(p: {type?: string | null}, r?: {type: string | null}) {
    const t = r?.type ?? p?.type
    const def = t ? getPanelDef(t) : undefined
    return def ? `新建容器并放入「${def.title}」` : '新建空白容器'
  },
  run({type, code}) {
    if (!type && code) throw new Error('空白容器不能固定证券：先给它填组件（panel.fill），再用 panel.setSymbol 指定')
    const def = type ? getPanelDef(type) : undefined
    if (type && !def) throw new Error(`未注册的组件：${type}（可用：${panelTypes().join('、')}）`)
    const layout = activeLayout()
    // 只建容器、不决定组件（卡 1）：先有容器、再填组件，人和模型走同一条路；
    // type 给了就在同一个事务里接着填，id 仍从建容器时定下（前缀 bl，之后填组件不变）。
    // 落点（R-WB-212）：接在内容最低处，再交给库的纵向压紧——上面有整行空着就升上去，
    // 没有就留在下面（画布向下长、可滚，R-WB-168）。拖到空处与点「新建容器」走同一条。
    const id = newId('bl')
    // 尺寸（R-WB-212 自己定下的口径，与几何摘要判可行性用的是同一对缺省尺寸）：
    // 空画布上「新建容器」的空白格铺满初始可视高（12×24）；带 type 的一律取组件缺省宽高；
    // 其余空白容器 4×8。尺寸是这一步选的，落点仍由 appendBottom + 压紧算。
    const w = !layout.items.length && !def ? GRID.cols : def ? def.defaultW : BLANK_CELL_W
    const h = !layout.items.length && !def ? GRID.rows : def ? def.defaultH : BLANK_CELL_H
    const nextItems = compacted(appendBottom(layout.items, {i: id, w, h}))
    const added = nextItems.find(it => it.i === id)!
    // 命令、恢复、模板共用同一套矩形校验：越界、重复、重叠都整份拒绝，不会只写一半
    const bad = checkItems(nextItems)
    if (bad) throw new Error(`布局落位失败：${bad}`)
    const panel = panelContent(id, {type: def?.type ?? null, code: code ? normalizeCode(code) : undefined})
    // 容器表与几何一次写完：要么都成，要么都不改（撤销同理）
    app.set(s => ({
      ...s,
      panels: {...s.panels, [id]: panel},
      layouts: s.layouts.map(l => (l.id === layout.id ? {...l, items: nextItems} : l)),
    }))
    const changed = nextItems.filter(it => {
      if (it.i === id) return false
      const before = layout.items.find(o => o.i === it.i)
      return !!before && (before.x !== it.x || before.y !== it.y || before.w !== it.w || before.h !== it.h)
    }).length
    if (changed > 0) {
      // 旧容器被压紧挪动是新增容器的副作用，出声说明，免得用户以为布局自己乱了
      showToast(`新容器落位时压紧了 ${changed} 个旧容器（纵向压紧，洞口随之消失）`, {tone: 'warn'})
    }
    return {
      layoutId: layout.id,
      panelId: id,
      type: def?.type ?? null,
      grid: {...added},
      how: 'append-bottom',
      changed,
      prevItems: layout.items.map(it => ({...it})),
    }
  },
  undo({layoutId, panelId, prevItems}) {
    // 撤销要同时做两件事：移除新格 + 把旧格几何恢复成添加前的快照；一次 app.set 写完
    app.set(s => {
      const {[panelId]: _gone, ...panels} = s.panels
      void _gone
      return {
        ...s,
        layouts: s.layouts.map(l => (l.id === layoutId ? {...l, items: prevItems} : l)),
        panels,
      }
    })
  },
})

/** 「容器 + 组件字段」的唯一构造：canvas.addPanel / panel.fill / canvas.applyLayout 共用这一份，
 *  不各写一套。type 省略或 null = 空白容器；给了就用 getPanelDef 校验（与 addPanel 同一套）。
 *  params 整份换掉（不给 = {}）；code 给了就固定这只证券（link 'none'，与 panel.setSymbol 同义）；
 *  没给 code 时 link 可以把这一格并进某个联动组（1–4 或 none，契约 T06 第 3 条）。
 *  既没 code 也没 link、又复用了已有容器时，原来的联动组与固定标的原样保留。 */
function panelContent(
  id: string,
  opts: {type?: string | null; code?: string; params?: Record<string, unknown>; link?: string; base?: PanelInstance},
): PanelInstance {
  const type = opts.type ?? null
  if (type && !getPanelDef(type)) throw new Error(`未注册的组件：${type}（可用：${panelTypes().join('、')}）`)
  if (!type && opts.code) throw new Error('空白容器不能固定证券：先给它填组件（panel.fill），再用 panel.setSymbol 指定')
  const base: PanelInstance = opts.base ? {...opts.base} : {id, type: null, params: {}, link: '1'}
  const next: PanelInstance = {...base, id, type, params: type ? (opts.params ?? {}) : {}}
  if (type && opts.code) {
    next.link = 'none'
    next.symbol = {code: opts.code, ...(base.symbol?.name && base.symbol.code === opts.code ? {name: base.symbol.name} : {})}
  } else if (opts.link) {
    // 并进联动组：固定标的（symbol）跟着退出，否则组一换它还去跟组、前后矛盾
    next.link = opts.link as PanelInstance['link']
    delete next.symbol
  }
  return next
}

defineCommand({
  id: 'canvas.applyLayout',
  title: `一次调用把整屏容器连类型带几何一起落下去（R-WB-172）：cells 就是目标布局的全集——`
    + `给了 i 且是当前布局里的容器就复用它，没给就按数组顺序带入现有容器、还不够的自动新建，没被带上的容器移除。`
    + `每个 cell 可给 x/y/w/h（格，横向 ${GRID.cols} 列、纵向不设上限）和可选的 type/code/params/link：`
    + `x/y 都不给就自动摆（按组件缺省尺寸横向填排、一排放不下换排，再交给网格库纵向压缩），`
    + `x/y 都给了就是固定格（压缩时不动）；w/h 省略取该组件的 defaultW×defaultH。`
    + `type 省略或 null = 空白容器，给了必须是已注册组件（${panelTypes().join('、')}）；`
    + `code 固定一只证券（等价 link='none'）；link 把这一格并进联动组 1–4 或 none；params 是组件参数槽。`
    + `顶层 links 可在同一次调用里给联动组定标的（{"1":"sz300750"}）。`
    + `几何或类型有一格不合法就整份不落，并说明是第几格；返回每格最终的 {i,type,x,y,w,h,link}`,
  params: z.object({
    // 几何只在这里声明成 number：负数、0、小数、越过 12 列都由 placeCells / planApplyLayout 逐格判，
    // 报错才能点名「第 N 格」；schema 再加 min/max 只会让 zod 先截住、拿不到哪一格。
    // 坐标可省（契约 T06 第 2 条）：都不给 = 自动摆，都给了 = 固定格；只给一个是无法判断意图的误写。
    cells: z
      .array(
        z.object({
          i: z.string().optional().describe('复用哪个已有容器（省略 = 按数组顺序带入现有容器，带完还不够就新建）'),
          x: z.number().optional().describe(`列坐标，整数，0 起、x+w ≤ ${GRID.cols}；与 y 一起给才是固定落位`),
          y: z.number().optional().describe('行坐标，整数，0 起、纵向不设上限；与 x 一起给才是固定落位'),
          w: z.number().optional().describe('宽（列），整数 ≥ 1；省略取该组件的 defaultW'),
          h: z.number().optional().describe('高（行），整数 ≥ 1；省略取该组件的 defaultH'),
          type: z.enum(panelTypes()).nullable().optional().describe('组件类型；省略或 null = 空白容器'),
          code: z.string().optional().describe('固定显示的证券代码，如 sh600519（要同时给 type；给了它这一格的 link 就是 none）'),
          link: compatEnum(['1', '2', '3', '4', 'none'], ENUM_COMPAT.link)
            .optional()
            .describe('联动组 1–4，或 none（自己固定）；也可写数字 1–4。与 code 同时给时以 code 为准'),
          params: z.record(z.string(), z.unknown()).optional().describe('组件参数槽；省略 = 置空'),
        }),
      )
      .describe('目标布局的全集（数组顺序 = 容器顺序，也是自动摆位的顺序；不能为空，要删光容器请用 canvas.removePanel）'),
    // partialRecord：给几组就写几组；zod 4 的 record 会把枚举键当成「每一组都必须给」，
    // 模型只定组 1 时会被误拒
    links: z
      .partialRecord(z.enum(['1', '2', '3', '4']), z.string().min(1))
      .optional()
      .describe('给联动组定标的：{"1":"sz300750"}；没写的组不动，板块（sector）保持原样'),
  }),
  risk: 'edit',
  layoutEdit: true,
  notice: true,
  describe({cells}: {cells: {type?: string | null}[]}, r?: ApplyLayoutResult) {
    const n = r?.count ?? cells.length
    const typed = (r?.typed ?? cells.filter(c => !!c.type).length)
    return `一次铺开 ${n} 个容器${typed ? `（其中 ${typed} 个带组件）` : ''}`
  },
  run({cells, links}): ApplyLayoutResult {
    const s = app.get()
    const layout = activeLayout(s)
    // 1. 坐标可省的格子先算落点（契约 T06 第 2 条）：只调库，不在这里装箱
    const placed = placeCells(
      cells.map(c => ({x: c.x, y: c.y, w: c.w, h: c.h, type: c.type ?? null})),
      {
        cols: GRID.cols,
        defaults: type => {
          const def = getPanelDef(type)
          return def ? {w: def.defaultW, h: def.defaultH} : undefined
        },
      },
    )
    if (!placed.ok) throw new Error(placed.reason)
    const concrete = cells.map((c, n) => {
      const r = placed.rects[n]!
      return {...c, x: r.x, y: r.y, w: r.w, h: r.h}
    })
    // 2. 与以前同一条计划：id 归属、容器增删改、几何整份校验都在 planApplyLayout
    const plan = planApplyLayout({
      items: layout.items,
      panels: s.panels,
      cells: concrete.map(c => ({...c, ...(c.code ? {code: normalizeCode(c.code)} : {})})),
      knownTypes: panelTypes(),
      makeId: () => newId('bl'),
      panelFor: (id, cell, base) =>
        panelContent(id, {
          type: cell.type,
          code: cell.code,
          params: cell.params,
          // link 只决定并进哪个联动组，不参与几何与 id 归属，因此不进 canvas/applyLayout 的计划类型；
          // 这一格是命令层自己刚构造的（带 link），用类型断言取回，不改那边的纯函数。
          link: (cell as {link?: string}).link,
          base,
        }),
    })
    if (!plan.ok) throw new Error(plan.reason)
    // 3. 联动组定标的（契约 T06 第 3 条）：只换标的，板块原样保留（R-WB-124/125）
    const nextLinks: LinkGroups = links
      ? {
          ...layout.links,
          ...Object.fromEntries(
            Object.entries(links).map(([g, code]) => {
              const norm = normalizeCode(code)
              return [g, {...layout.links[g as keyof LinkGroups], symbol: {code: norm, name: knownSymbolName(norm)}}]
            }),
          ),
        }
      : layout.links
    // 容器的建/改/删、几何与联动组一次写完：要么全成，要么一格都不落（撤销同理）
    const panels: Record<string, PanelInstance> = {...s.panels}
    for (const p of plan.create) panels[p.id] = p
    for (const p of plan.update) panels[p.id] = p
    for (const id of plan.removed) delete panels[id]
    // 几何的唯一来源（R-WB-212）：落位先用库的压紧算过一遍，写进状态与返回给模型的必须是同一份
    const finalItems = compacted(plan.items)
    app.set(x => ({
      ...x,
      panels,
      layouts: x.layouts.map(l => (l.id === layout.id ? {...l, items: finalItems, ...(links ? {links: nextLinks} : {})} : l)),
    }))
    // 删容器、清空组件都是数据损失：人和模型走同一条命令，成功也要在屏幕上出声（照 applyTemplate 的先例）
    const loss = [
      plan.removed.length ? `多出的 ${plan.removed.length} 个组件已移除` : '',
      plan.cleared.length ? `${plan.cleared.length} 个容器的组件被清成空白` : '',
    ].filter(Boolean)
    showToast(`已按目标布局铺开 ${plan.items.length} 个容器${loss.length ? `；${loss.join('；')}` : ''}`, loss.length ? {tone: 'warn'} : undefined)
    return {
      layoutId: layout.id,
      count: plan.items.length,
      typed: cells.filter(c => !!c.type).length,
      created: plan.create.map(p => p.id),
      // 复用 = 这一格落在了改前就在的这个容器上（内容没变也算复用，模型据此知道哪些容器是被搬的）
      reused: plan.items.map(it => it.i).filter(id => layout.items.some(x => x.i === id)),
      removed: plan.removed,
      cleared: plan.cleared,
      // 每格最终的几何与联动组：后续命令直接用这里的 id，不再额外读一次（契约 T06 第 2 条）
      cells: finalItems.map(it => {
        const p = panels[it.i]
        return {i: it.i, type: p?.type ?? null, x: it.x, y: it.y, w: it.w, h: it.h, link: p ? panelLink(p) : '1'}
      }),
      prev: {items: layout.items.map(it => ({...it})), panels: s.panels, links: layout.links},
    }
  },
  undo(res) {
    app.set(s => ({
      ...s,
      panels: res.prev.panels,
      layouts: s.layouts.map(l => (l.id === res.layoutId ? {...l, items: res.prev.items, links: res.prev.links} : l)),
    }))
  },
})

defineCommand({
  id: 'panel.fill',
  title: '给容器填组件：空白容器填上类型，已有容器换成另一个组件（保留 id、联动组与固定标的；组件库点选与拖入共用这一条；可撤销）',
  params: z.object({
    panelId: z.string().min(1).describe('要填充/替换的容器 id（空白容器也是它自己的 id，填完不变）'),
    type: z.string().min(1).describe(`要填/换成的组件类型：${panelTypes().join('、')}`),
    params: z.record(z.string(), z.unknown()).optional().describe('组件参数槽；不给就置空（不沿用上一个组件的参数）'),
  }),
  risk: 'edit',
  layoutEdit: true,
  notice: true,
  describe({type}: {type: string}) {
    const def = getPanelDef(type)
    return `把容器填入「${def?.title ?? type}」`
  },
  // 同组件、同参数再填一次：面板上什么都没变，不记（R-WB-023）
  changed({params}: {params?: Record<string, unknown>}, r: {prev: PanelInstance; to: string}) {
    return !(r.prev.type === r.to && sameParamSlot(r.prev.params, params ?? {}))
  },
  run({panelId, type, params}) {
    const p = findPanel(panelId)
    if (!p) throw new Error(`没有容器 ${panelId}`)
    const def = getPanelDef(type)
    if (!def) throw new Error(`未注册的组件：${type}（可用：${panelTypes().join('、')}）`)
    // 填充与替换是同一条命令，点选与拖入是它的两种输入：id、几何、联动组、固定标的都不动，只换 type 和参数槽；
    // 失败时整条不写，空白容器保持原样（不会退回「新建一个容器」那种兜底）
    const next: PanelInstance = panelContent(panelId, {type: def.type, params, base: p})
    updatePanel(next)
    if (isStagePanel(panelId)) persistStageTemplateIfContext(stage.get())
    // 容器大小不跟着组件变（复盘版：填充不改几何）：放进去之后用户自己拖。
    return {panelId, prev: p, from: p.type, to: def.type}
  },
  undo({panelId, prev}) {
    updatePanel(prev)
    if (isStagePanel(panelId)) persistStageTemplateIfContext(stage.get())
  },
})

/** 自定：拆分后每一半的下限（横拆看列数、竖拆看行数）。一列约 1/12 画布宽、一行约 1/24 画布高，
 *  盘口/日K 的缩放下限在 200px 上下，1 列 / 3 行以下的格子放不下任何组件，整份不插、让用户先把目标拉大。 */
export const INSERT_MIN = {cols: 2, rows: 4} as const

defineCommand({
  id: 'canvas.insertAt',
  title: '在目标容器的一侧原子插入一个新格：把目标矩形对半分，原容器留一半（内容不动），新格继承它的联动组；拆不开就整份拒绝',
  params: z.object({
    target: z.string().min(1).describe('要拆分的容器 id'),
    direction: compatEnum(['left', 'right', 'up', 'down'], ENUM_COMPAT.direction).describe('新格放在目标的哪一侧（也可写 top/bottom）'),
    type: z.enum(panelTypes()).nullable().optional().describe('新格的组件类型；省略或 null = 空白容器'),
  }),
  risk: 'edit',
  layoutEdit: true,
  describe({target, direction, type}: {target: string; direction: 'left' | 'right' | 'up' | 'down'; type?: string | null}) {
    const from = findPanel(target)
    const title = from ? getPanelDef(from.type ?? '')?.title ?? '容器' : '容器'
    const side = {left: '左边', right: '右边', up: '上方', down: '下方'}[direction]
    const def = type ? getPanelDef(type) : undefined
    return `在「${title}」${side}插入${def ? `「${def.title}」` : '空白容器'}`
  },
  run({target, direction, type}) {
    const def = type ? getPanelDef(type) : undefined
    if (type && !def) throw new Error(`未注册的组件：${type}（可用：${panelTypes().join('、')}）`)
    if (isStagePanel(target)) {
      const st = stage.get()
      const item = st?.items.find(it => it.i === target)
      if (!st || !item) throw new Error(`未知目标：当前展台里没有容器 ${target}`)
      const horiz = direction === 'left' || direction === 'right'
      const half = horiz ? Math.floor(item.w / 2) : Math.floor(item.h / 2)
      const rest = (horiz ? item.w : item.h) - half
      const least = horiz ? INSERT_MIN.cols : INSERT_MIN.rows
      if (half < least || rest < least) {
        throw new Error(`不够大：容器 ${target} 是 ${item.w} 列 × ${item.h} 行，${horiz ? '左右' : '上下'}拆开后有一半不到 ${least} ${horiz ? '列' : '行'}，整份不插（先把 ${target} 拉大）`)
      }
      const id = newStagePanelId()
      const targetRect: GridItem = horiz
        ? (direction === 'left' ? {...item, x: item.x + half, w: rest} : {...item, w: rest})
        : (direction === 'up' ? {...item, y: item.y + half, h: rest} : {...item, h: rest})
      const newRect: GridItem = horiz
        ? {i: id, x: direction === 'left' ? item.x : item.x + rest, y: item.y, w: half, h: item.h}
        : {i: id, x: item.x, y: direction === 'up' ? item.y : item.y + rest, w: item.w, h: half}
      const items = compacted(st.items.map(it => (it.i === target ? targetRect : it)).concat(newRect))
      const bad = checkItems(items)
      if (bad) throw new Error(`越界：${bad}`)
      const from = st.panels[target]
      const link = from ? panelLink(from) : (st.contextKind ? '1' : 'none')
      const panel: PanelInstance = {id, type: def?.type ?? null, params: {}, link}
      stage.set(s => (s ? {...s, items, panels: {...s.panels, [id]: panel}} : s))
      persistStageTemplateIfContext(stage.get())
      return {stage: true as const, layoutId: st.id, target, panelId: id, targetRect: {...targetRect}, insertedRect: {...newRect}, link, type: def?.type ?? null, prev: st.items}
    }
    const layout = activeLayout()
    const item = layout.items.find(it => it.i === target)
    if (!item) throw new Error(`未知目标：当前布局里没有容器 ${target}`)
    const horiz = direction === 'left' || direction === 'right'
    const half = horiz ? Math.floor(item.w / 2) : Math.floor(item.h / 2)
    const rest = (horiz ? item.w : item.h) - half
    const least = horiz ? INSERT_MIN.cols : INSERT_MIN.rows
    if (half < least || rest < least) {
      throw new Error(`不够大：容器 ${target} 是 ${item.w} 列 × ${item.h} 行，${horiz ? '左右' : '上下'}拆开后有一半不到 ${least} ${horiz ? '列' : '行'}，整份不插（先把 ${target} 拉大）`)
    }
    const id = newId(type ? type.slice(0, 2) : 'bl')
    // 原容器留在另一半：left/up 时新格占靠左/靠上的那一半，目标挪到另一半
    const targetRect: GridItem = horiz
      ? (direction === 'left' ? {...item, x: item.x + half, w: rest} : {...item, w: rest})
      : (direction === 'up' ? {...item, y: item.y + half, h: rest} : {...item, h: rest})
    const newRect: GridItem = horiz
      ? {i: id, x: direction === 'left' ? item.x : item.x + rest, y: item.y, w: half, h: item.h}
      : {i: id, x: item.x, y: direction === 'up' ? item.y : item.y + rest, w: item.w, h: half}
    const items = layout.items.map(it => (it.i === target ? targetRect : it)).concat(newRect)
    // 拆、改目标几何、插新格一次写完：要么全成，要么一行都不改
    const bad = checkItems(items)
    if (bad) throw new Error(`越界：${bad}`)
    const from = app.get().panels[target]
    const link = from ? panelLink(from) : '1'
    const panel: PanelInstance = {id, type: def?.type ?? null, params: {}, link}
    app.set(s => ({...s, panels: {...s.panels, [id]: panel}}))
    setItems(layout.id, items)
    return {stage: false as const, layoutId: layout.id, target, panelId: id, targetRect: {...targetRect}, insertedRect: {...newRect}, link, type: def?.type ?? null, prev: layout.items}
  },
  undo(r) {
    if (r.stage) {
      stage.set(s => {
        if (!s) return s
        const {[r.panelId]: _gone, ...rest} = s.panels
        void _gone
        return {...s, items: r.prev, panels: rest}
      })
      persistStageTemplateIfContext(stage.get())
      return
    }
    setItems(r.layoutId, r.prev)
    app.set(s => {
      const {[r.panelId]: _gone, ...rest} = s.panels
      void _gone
      return {...s, panels: rest}
    })
  },
})

defineCommand({
  id: 'canvas.applyTemplate',
  title: '把一套预制布局铺开（按数量分组的 17 个模板；每个数量的第一项与 canvas.addPanel 的默认几何同源）：编辑态重排当前布局（现有组件按数组顺序带入前 N 格，多出的移除）；看盘态新建一套布局、当前布局原样保留。铺进去的空格都是空白容器',
  params: z.object({
    key: z.string().describe(`预制布局：${GRID_TEMPLATES.map(t => `${t.key}=${t.title}`).join('、')}`),
    mode: z.enum(['edit', 'view']).optional().describe('套用方式；省略 = 按当前是否可编辑布局决定（开发期恒为编辑态）'),
  }),
  risk: 'edit',
  layoutEdit: true,
  notice: true,
  describe({key, mode}: {key: string; mode?: 'edit' | 'view'}, r?: ApplyTemplateResult) {
    const tpl = GRID_TEMPLATES.find(t => t.key === key)
    const m = r?.mode ?? mode
    return `${m === 'view' ? '按预制布局新建' : '套用预制布局'}「${tpl?.title ?? key}」`
  },
  run({key, mode}): ApplyTemplateResult {
    const tpl = GRID_TEMPLATES.find(t => t.key === key)
    if (!tpl) throw new Error(`没有预制布局 ${key}（可用：${GRID_TEMPLATES.map(t => t.key).join('、')}）`)
    // 两条路都留在命令里（卡 1）：开发期 canEditLayout() 恒真，走编辑态那条；看盘态那条等 MVP 收尾时会用到
    const m = mode ?? (canEditLayout() ? 'edit' : 'view')
    const s = app.get()
    const layout = activeLayout(s)
    const carried = Math.min(layout.items.length, tpl.cells.length)
    const dropped = layout.items.length - carried

    if (m === 'edit') {
      const prevItems = layout.items
      // 模板给的是整屏几何，写进状态前同样过一遍库的压紧（R-WB-212：一个几何来源）
      const nextItems: GridItem[] = compacted(tpl.cells.map(([x, y, w, h], idx) =>
        idx < carried ? {i: layout.items[idx].i, x, y, w, h} : {i: newId('bl'), x, y, w, h},
      ))
      const added: Record<string, PanelInstance> = {}
      for (const it of nextItems.slice(carried)) added[it.i] = {id: it.i, type: null, params: {}, link: '1'}
      const kept = new Set(nextItems.map(it => it.i))
      const removed = prevItems.filter(it => !kept.has(it.i)).map(it => it.i)
      const panels = {...s.panels, ...added}
      for (const id of removed) delete panels[id]
      app.set(x => ({
        ...x,
        panels,
        layouts: x.layouts.map(l => (l.id === layout.id ? {...l, items: nextItems} : l)),
      }))
      // 多出的组件被移除是数据损失，人和模型走同一条命令都要在屏幕上看到（notice 那套只报失败，
      // 这里成功也要出声）：否则模型调一次模板，用户只看见画布少了几格、不知道为什么
      showToast(`已套用「${tpl.title}」到当前布局${dropped > 0 ? `；多出的 ${dropped} 个组件已移除` : ''}`)
      return {mode: 'edit', layoutId: layout.id, dropped, addedIds: Object.keys(added), removed, prev: {items: prevItems, panels: s.panels}}    }

    // 看盘态：新建一套布局，当前布局与其中的容器原样不动；现有组件按顺序带入
    const newPanels: Record<string, PanelInstance> = {}
    const items: GridItem[] = tpl.cells.map(([x, y, w, h], idx) => {
      const src = idx < carried ? s.panels[layout.items[idx].i] : undefined
      const id = newId(src?.type ? src.type.slice(0, 2) : 'bl')
      newPanels[id] = src
        ? {...(JSON.parse(JSON.stringify(src)) as PanelInstance), id}
        : {id, type: null, params: {}, link: '1'}
      return {i: id, x, y, w, h}
    })
    const lid = newId('ly')
    const next: LayoutDef = {id: lid, title: uniqueTitle(tpl.title, s.layouts), items, links: blankLinks(), ...(layout.library ? {library: layout.library} : {})}
    app.set(x => ({...x, layouts: [...x.layouts, next], panels: {...x.panels, ...newPanels}, activeLayout: lid}))
    return {mode: 'view', layoutId: lid, dropped, panelIds: Object.keys(newPanels), prevActive: s.activeLayout}
  },
  undo(res) {
    if (res.mode === 'view') {
      app.set(s => {
        const panels = {...s.panels}
        for (const id of res.panelIds) delete panels[id]
        return {...s, layouts: s.layouts.filter(l => l.id !== res.layoutId), panels, activeLayout: res.prevActive}
      })
      return
    }
    app.set(s => ({...s, panels: res.prev.panels, layouts: s.layouts.map(l => (l.id === res.layoutId ? {...l, items: res.prev.items} : l))}))
  },
})

defineCommand({
  id: 'canvas.removePanel',
  title: '从当前布局移除一个容器（可撤销）',
  params: z.object({panelId: z.string()}),
  risk: 'edit',
  layoutEdit: true,
  describe(_p: {panelId: string}, r?: {panel: PanelInstance}) {
    const title = r?.panel ? getPanelDef(r.panel.type ?? '')?.title : undefined
    return title ? `移除容器「${title}」` : '移除容器'
  },
  run({panelId}) {
    const s = app.get()
    const layout = s.layouts.find(l => l.items.some(it => it.i === panelId))
    const panel = s.panels[panelId]
    if (!layout || !panel) throw new Error(`没有容器 ${panelId}`)
    const index = layout.items.findIndex(it => it.i === panelId)
    const item = layout.items[index]
    setItems(layout.id, layout.items.filter(it => it.i !== panelId))
    return {layoutId: layout.id, index, item, panel}
  },
  undo({layoutId, index, item, panel}) {
    const l = app.get().layouts.find(x => x.id === layoutId)
    if (!l) return
    const items = [...l.items]
    items.splice(index, 0, item)
    setItems(layoutId, items)
    app.set(s => ({
      ...s,
      panels: {...s.panels, [panel.id]: panel},
    }))
  },
})

const gridItem = z.object({i: z.string(), x: z.number().int().min(0), y: z.number().int().min(0), w: z.number().int().min(1), h: z.number().int().min(1)})
defineCommand({
  id: 'canvas.swap',
  title: '把两个容器互换位置（容器本身、组件、参数、联动组跟着走；可撤销）',
  params: z.object({a: z.string(), b: z.string()}),
  risk: 'edit',
  layoutEdit: true,
  describe({a, b}: {a: string; b: string}, r?: {titles?: [string, string]}) {
    const name = (id: string, i: 0 | 1) => {
      const p = findPanel(id)
      return r?.titles?.[i] ?? (p ? getPanelDef(p.type ?? '')?.title ?? p.type ?? '空白容器' : id)
    }
    return `互换容器「${name(a, 0)}」与「${name(b, 1)}」的位置`
  },
  run({a, b}) {
    const title = (id: string) => {
      const p = findPanel(id)
      return p ? getPanelDef(p.type ?? '')?.title ?? p.type ?? '空白容器' : id
    }
    if (isStagePanel(a)) {
      const st = stage.get()
      if (!st) throw new Error('没有打开的展台')
      const res = swapPlacement(st.items, a, b)
      if (!res.ok) throw new Error(res.reason)
      const nextItems = compacted(res.items)
      stage.set(s => (s ? {...s, items: nextItems} : s))
      persistStageTemplateIfContext(stage.get())
      return {stage: true as const, layoutId: st.id, prev: st.items, how: res.how, titles: [title(a), title(b)] as [string, string]}
    }
    const layout = activeLayout()
    const res = swapPlacement(layout.items, a, b)
    if (!res.ok) throw new Error(res.reason)
    setItems(layout.id, res.items)
    return {stage: false as const, layoutId: layout.id, prev: layout.items, how: res.how, titles: [title(a), title(b)] as [string, string]}
  },
  undo(r) {
    if (r.stage) {
      stage.set(s => (s ? {...s, items: r.prev} : s))
      persistStageTemplateIfContext(stage.get())
      return
    }
    setItems(r.layoutId, r.prev)
  },
})

defineCommand({
  id: 'canvas.setLayout',
  title: '改写当前布局里容器的位置与大小（拖动、缩放后提交）',
  params: z.object({items: z.array(gridItem)}),
  risk: 'edit',
  layoutEdit: true,
  describe: () => '调整容器位置与大小',
  // 拖动/缩放松手时 RGL 会把整份几何交回来；位置大小都没动就不记（R-WB-023）
  changed({items}: {items: GridItem[]}, r: {prev: GridItem[]}) {
    return !sameGeometry(r.prev, items)
  },
  run({items}) {
    const layout = activeLayout()
    const known = new Set(layout.items.map(it => it.i))
    if (items.length !== known.size || items.some(it => !known.has(it.i))) throw new Error('容器清单与当前布局不一致')
    // 命令、恢复、模板共用 grid.ts 里的同一套矩形校验（WB-017）：越界、重复、重叠都明确失败
    const bad = checkItems(items)
    if (bad) throw new Error(bad)
    setItems(layout.id, items)
    return {layoutId: layout.id, prev: layout.items}
  },
  undo({layoutId, prev}) { setItems(layoutId, prev) },
})

defineCommand({
  id: 'panel.setSymbol',
  title: '让容器固定显示某只证券（不联动）；code 传 null 恢复跟随联动组 1',
  params: z.object({panelId: z.string(), code: z.string().nullable(), name: z.string().optional()}),
  risk: 'edit',
  describe({code, name}) {
    return code ? `容器固定显示 ${name ?? normalizeCode(code)}` : '容器恢复跟随联动组 1'
  },
  // 已经固定在同一只（或本来就在组 1）就不记
  changed({code, name}: {code: string | null; name?: string}, r: {prev: PanelInstance}) {
    const p = r.prev
    return code
      ? !(p.link === 'none' && p.symbol?.code === normalizeCode(code) && p.symbol?.name === name)
      : p.link !== '1'
  },
  run({panelId, code, name}) {
    const p = findPanel(panelId)
    if (!p) throw new Error(`没有容器 ${panelId}`)
    // 固定标的 = 退出联动组（'none'），否则联动组一换它就跟着变，固定不下来。
    // 用展开保留 params 等原有字段（WB-PORT-03）：模型只改标的不该把自选的分组一起清掉。
    const next: PanelInstance = panelWithSymbol(p, code ? normalizeCode(code) : null, name)
    updatePanel(next)
    return {prev: p}
  },
  undo({prev}) { updatePanel(prev) },
})

defineCommand({
  id: 'panel.setParams',
  title: '改容器的组件参数（如自选看哪个分组）；按浅合并写入，传 null 删键；只改容器看什么，随布局存档，不占撤销栈',
  params: z.object({panelId: z.string(), params: z.record(z.string(), z.unknown())}),
  risk: 'read',
  view: true,
  log: false,
  run({panelId, params}) {
    const p = findPanel(panelId)
    if (!p) throw new Error(`没有容器 ${panelId}`)
    const prev = p.params ?? {}
    // 浅合并：模型只传 {groupId:3} 时，容器原有的 symbol 等键必须留着（见 panelParams.ts）
    const next = mergePanelParams(prev, params)
    updatePanel({...p, params: next})
    if (isStagePanel(panelId)) persistStageTemplateIfContext(stage.get())
    return {prev, next}
  },
})

/** 两条解读是否等价：只比正文、作者与依据时点（写下时刻每次都不同，不算变化）。 */
function sameNote(a: PanelNote | undefined, b: PanelNote | undefined): boolean {
  if (!a || !b) return !a && !b
  return a.text === b.text && a.by === b.by && a.asOf === b.asOf
}

defineCommand({
  id: 'panel.setNote',
  title: '给容器写一两句解读（显示在容器标题下方，任何组件都有，展台容器也行）；text 传空串或 null 清除。'
    + 'asOf 写这段解读依据的数据时点（如所读数据包的 as_of）。谁写的按调用来源自动标注：模型写的显示「模型解读」',
  params: z.object({
    panelId: z.string(),
    text: z.string().max(NOTE_MAX * 2).nullable().describe(`解读正文，一两句话；超过 ${NOTE_MAX} 字截断；空串或 null 清除`),
    asOf: z.string().max(32).optional().describe('依据的数据时点，YYYY-MM-DD HH:MM[:SS]'),
  }),
  risk: 'edit',
  describe({text}: {text: string | null}) {
    return text?.trim() ? '为容器写入解读' : '清除容器解读'
  },
  changed(_p: unknown, r: {prev: PanelInstance; next: PanelInstance}) {
    return !sameNote(r.prev.note, r.next.note)
  },
  run({panelId, text, asOf}, {source}) {
    const p = findPanel(panelId)
    if (!p) throw new Error(`没有容器 ${panelId}`)
    const note = makeNote(text, source === 'ai' ? 'ai' : 'user', asOf, localStamp())
    const {note: _old, ...rest} = p
    const next: PanelInstance = note ? {...rest, note} : rest
    updatePanel(next)
    return {prev: p, next}
  },
  undo({prev}: {prev: PanelInstance}) { updatePanel(prev) },
})

defineCommand({
  id: 'panel.select',
  title: '选中画布上的一个容器（或传 null 取消）',
  params: z.object({panelId: z.string().nullable()}),
  risk: 'read',
  view: true,
  log: false,
  run({panelId}) {
    if (panelId && !findPanel(panelId)) throw new Error(`没有容器 ${panelId}`)
    const prev = pointer.get().selectedPanel
    selectPanel(panelId)
    return {prev}
  },
})

defineCommand({
  id: 'canvas.setLibrary',
  title: '收起/展开左侧组件库（随布局存档；只改界面看法，不占撤销栈）',
  params: z.object({collapsed: z.boolean()}),
  risk: 'read',
  view: true,
  log: false,
  run({collapsed}) {
    const layout = activeLayout()
    const prev = layout.library ?? null
    const value = collapsed ? 'closed' as const : 'open' as const
    app.set(s => ({...s, layouts: s.layouts.map(l => (l.id === layout.id ? {...l, library: value} : l))}))
    return {layoutId: layout.id, prev}
  },
})

defineCommand({
  id: 'selection.set',
  title: '记录当前选中证券（全局）；要让容器跟着换，用 link.setSymbol 改它所在的联动组',
  params: z.object({code: z.string().min(1), name: z.string().optional()}),
  risk: 'edit',
  // 反复点同一只（自选行、榜单行）不记
  changed({code, name}: {code: string; name?: string}, r: {prev: {code: string; name?: string} | null}) {
    return !(r.prev?.code === normalizeCode(code) && r.prev?.name === name)
  },
  run({code, name}) {
    const prev = app.get().selection
    app.set(s => ({...s, selection: {code: normalizeCode(code), name}}))
    return {prev}
  },
  undo({prev}) { app.set(s => ({...s, selection: prev})) },
})
