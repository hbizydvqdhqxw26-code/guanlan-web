// 一条命令铺一屏（R-WB-172）：把「目标布局的全集」算成几何 + 容器的建/改/删，命令层只负责写状态。
// 纯函数、不 import 核心运行时（合法校验与命令层同一口径，各自保有副本），
// 便于 node --experimental-strip-types 直接跑单测。
//
// cells 就是目标布局的**全集**，与 canvas.applyTemplate 编辑态同一套口径：
//   · 给了 i 且 i 是当前布局里的容器 → 复用那个容器（改几何，type/params 按这一格写的来）
//   · 没给 i（或给的 i 不在当前布局里）→ 按数组顺序带入还没用上的现有容器，带完还不够的新建
//   · 没被带上的容器删除，数量由命令层报出来
// type 省略或 null = 空白容器（与 canvas.addPanel 同义）；给了就必须已注册。
// 横向固定 12 列；纵向不设上限（R-WB-168：容器落得更低时画布向下长、可以滚）。
//
// 失败一律整份不动，且说清是第几格（1 起数）：几何、类型、固定证券任何一格不合法，命令都不写状态。

import type {PanelInstance} from './appState'

export const COLS = 12

export interface ApplyCell {
  i?: string
  x: number
  y: number
  w: number
  h: number
  type?: string | null
  /** 已归一化的证券代码（normalizeCode 在命令层做，纯函数不碰代码格式） */
  code?: string
  params?: Record<string, unknown>
}

/** 计划里用到的容器：就是 appState 的 PanelInstance（type/params/link/symbol 与命令层同一份口径） */
export type ApplyPanel = PanelInstance

export interface ApplyCellRect {
  i: string
  x: number
  y: number
  w: number
  h: number
}

export type ApplyPlan =
  | {ok: false; reason: string}
  | {
      ok: true
      /** 目标布局的容器几何，顺序 = cells 的顺序 */
      items: ApplyCellRect[]
      /** 新建的容器 */
      create: ApplyPanel[]
      /** 被复用的容器（几何/类型/参数按这一格重写过） */
      update: ApplyPanel[]
      /** 没被带上、要删掉的容器 id */
      removed: string[]
      /** 被复用的容器里，组件被清成空白的那些 id（数据损失，命令层要出声） */
      cleared: string[]
    }

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

const sameParams = (a?: Record<string, unknown>, b?: Record<string, unknown>) =>
  JSON.stringify(a ?? {}) === JSON.stringify(b ?? {})

/** 计划：现有 items/panels + 目标 cells + 合法类型集合 → 新几何与容器增删改。
 *  makeId(index) 由命令层给（保证 id 不与现有任何容器重名），本函数不生成 id 规则。
 *  panelFor(id, cell, base) 也由命令层给：容器的组件字段（type/params/code → 固定证券）只有一份构造，
 *  与 canvas.addPanel / panel.fill 共用，这里只负责几何、id 归属与增删对账。 */
export function planApplyLayout(input: {
  items: readonly {i: string}[]
  panels: Readonly<Record<string, ApplyPanel>>
  cells: readonly ApplyCell[]
  knownTypes: readonly string[]
  makeId: (index: number) => string
  panelFor: (id: string, cell: ApplyCell, base: ApplyPanel | undefined) => ApplyPanel
}): ApplyPlan {
  const {items, panels, cells, knownTypes, makeId, panelFor} = input
  if (!cells.length) return {ok: false, reason: 'cells 不能为空：目标布局至少要有一个容器'}
  const known = new Set(knownTypes)

  // 1. 逐格查几何与类型，消息带第几格（1 起数）
  for (let n = 0; n < cells.length; n++) {
    const c = cells[n]!
    const at = `第 ${n + 1} 格`
    if (![c.x, c.y, c.w, c.h].every(isInt)) return {ok: false, reason: `${at}：x/y/w/h 必须是整数`}
    if (c.x < 0 || c.y < 0) return {ok: false, reason: `${at}：坐标不能为负（给了 x=${c.x}、y=${c.y}）`}
    if (c.w < 1 || c.h < 1) return {ok: false, reason: `${at}：宽高至少 1 格（给了 w=${c.w}、h=${c.h}）`}
    if (c.x + c.w > COLS) return {ok: false, reason: `${at}：x+w=${c.x + c.w} 超出 ${COLS} 列`}
    if (c.type != null && !known.has(c.type)) {
      return {ok: false, reason: `${at}：未注册的组件 ${c.type}（可用：${knownTypes.join('、')}）`}
    }
    if (c.code && !c.type) return {ok: false, reason: `${at}：空白容器不能固定证券（要么给 type，要么去掉 code）`}
  }

  // 2. 定每个 cell 落到哪个容器：显式 i 优先，其余按数组顺序带入现有容器，带完还不够的新建
  const currentIds = items.map(it => it.i)
  const current = new Set(currentIds)
  const used = new Set<string>()
  const ids: (string | null)[] = cells.map(c => {
    if (!c.i || !current.has(c.i) || used.has(c.i)) return null
    used.add(c.i)
    return c.i
  })
  const spare = currentIds.filter(id => !used.has(id))
  for (let n = 0; n < ids.length; n++) {
    if (ids[n]) continue
    const id = spare.shift()
    if (id) {
      ids[n] = id
      used.add(id)
    } else {
      ids[n] = makeId(n)
    }
  }
  const finalIds = ids as string[]

  // 3. 重叠：几何都合法之后再两两比，消息同样点名第几格
  const nextItems: ApplyCellRect[] = cells.map((c, n) => ({i: finalIds[n]!, x: c.x, y: c.y, w: c.w, h: c.h}))
  for (let a = 0; a < nextItems.length; a++) {
    for (let b = a + 1; b < nextItems.length; b++) {
      const p = nextItems[a]!
      const q = nextItems[b]!
      if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) {
        return {ok: false, reason: `第 ${a + 1} 格与第 ${b + 1} 格重叠（同为 ${p.w}×${p.h} 的矩形在 ${p.x},${p.y} 与 ${q.x},${q.y}）`}
      }
    }
  }

  // 4. 容器：复用的改 type/params/link/symbol，新建的从空白起（构造全交给 panelFor）
  const create: ApplyPanel[] = []
  const update: ApplyPanel[] = []
  const cleared: string[] = []
  cells.forEach((c, n) => {
    const id = finalIds[n]!
    const before = current.has(id) ? panels[id] : undefined
    const next = panelFor(id, c, before)
    if (before) {
      if (before.type != null && next.type == null) cleared.push(id)
      const changed =
        before.type !== next.type ||
        !sameParams(before.params, next.params) ||
        (before.link ?? '1') !== (next.link ?? '1') ||
        (before.symbol?.code ?? null) !== (next.symbol?.code ?? null)
      if (changed) update.push(next)
    } else {
      create.push(next)
    }
  })
  const removed = currentIds.filter(id => !used.has(id))
  return {ok: true, items: nextItems, create, update, removed, cleared}
}
