import {z} from 'zod'
import {app, blankLinks, newId, type LayoutDef} from '../core/appState'
import {defineCommand} from '../core/commands'
import {moveItem, sameOrder} from './reorder'

// 布局页签：新建 / 重命名 / 复制 / 删除都是命令（模型同样能调），全部可撤销。
// 每个布局带着自己的容器安排和联动组标的；容器实例按 id 存在全局 panels 里，复制时一并深拷贝。

function uniqueTitle(base: string, layouts: LayoutDef[], exceptId?: string): string {
  const used = new Set(layouts.filter(l => l.id !== exceptId).map(l => l.title))
  if (!used.has(base)) return base
  let i = 2
  while (used.has(`${base} ${i}`)) i++
  return `${base} ${i}`
}

defineCommand({
  id: 'layout.new',
  title: '新建一套空白布局并切过去（页签）',
  params: z.object({title: z.string().optional().describe('布局名，默认「布局 N」')}),
  risk: 'edit',
  describe(_p: {title?: string}, r?: {layoutId: string}) {
    const l = app.get().layouts.find(x => x.id === r?.layoutId)
    return l ? `新建布局「${l.title}」` : '新建布局'
  },
  run({title}) {
    const s = app.get()
    const id = newId('ly')
    const layout: LayoutDef = {
      id,
      title: uniqueTitle(title?.trim() || `布局 ${s.layouts.length + 1}`, s.layouts),
      items: [],
      links: blankLinks(),
    }
    app.set(x => ({...x, layouts: [...x.layouts, layout], activeLayout: id}))
    return {layoutId: id}
  },
  undo({layoutId}) {
    app.set(s => {
      const layouts = s.layouts.filter(l => l.id !== layoutId)
      return {...s, layouts, activeLayout: s.activeLayout === layoutId ? layouts[0]?.id ?? '' : s.activeLayout}
    })
  },
})

defineCommand({
  id: 'layout.rename',
  title: '重命名布局页签',
  params: z.object({id: z.string(), title: z.string().min(1)}),
  risk: 'edit',
  describe({title}) { return `把布局改名为「${title.trim()}」` },
  // 改成同一个名字（uniqueTitle 之后仍是原名）：不记（R-WB-023）
  changed(_p: {id: string; title: string}, r: {id: string; prev: string}) {
    return app.get().layouts.find(l => l.id === r.id)?.title !== r.prev
  },
  run({id, title}) {
    const s = app.get()
    const l = s.layouts.find(x => x.id === id)
    if (!l) throw new Error(`没有布局 ${id}`)
    const prev = l.title
    const next = uniqueTitle(title.trim(), s.layouts, id)
    app.set(x => ({...x, layouts: x.layouts.map(y => (y.id === id ? {...y, title: next} : y))}))
    return {id, prev}
  },
  undo({id, prev}) {
    app.set(s => ({...s, layouts: s.layouts.map(l => (l.id === id ? {...l, title: prev} : l))}))
  },
})

defineCommand({
  id: 'layout.duplicate',
  title: '复制一套布局（容器与联动组原样保留）并切过去',
  params: z.object({id: z.string(), title: z.string().optional()}),
  risk: 'edit',
  describe({id}: {id: string; title?: string}, r?: {layoutId: string}) {
    const l = app.get().layouts.find(x => x.id === (r?.layoutId ?? id))
    return l ? `复制出布局「${l.title}」` : '复制布局'
  },
  run({id, title}) {
    const s = app.get()
    const src = s.layouts.find(l => l.id === id)
    if (!src) throw new Error(`没有布局 ${id}`)
    const lid = newId('ly')
    const clonePanels: typeof s.panels = {}
    const items = src.items.map(it => {
      const pid = newId((s.panels[it.i]?.type ?? 'p').slice(0, 2))
      const p = s.panels[it.i]
      // 容器实例整份深拷：params 是数组/对象时不能两套布局共用一个引用
      if (p) clonePanels[pid] = {...(JSON.parse(JSON.stringify(p)) as typeof p), id: pid}
      return {...it, i: pid}
    })
    const layout: LayoutDef = {
      id: lid,
      title: uniqueTitle(title?.trim() || `${src.title} 副本`, s.layouts),
      items,
      links: JSON.parse(JSON.stringify(src.links)),
      // 组件库收起状态跟着副本走（卡 1：随布局存档）
      ...(src.library ? {library: src.library} : {}),
    }
    app.set(x => ({...x, layouts: [...x.layouts, layout], panels: {...x.panels, ...clonePanels}, activeLayout: lid}))
    return {layoutId: lid, panelIds: Object.keys(clonePanels), prevActive: s.activeLayout}
  },
  undo({layoutId, panelIds, prevActive}) {
    app.set(s => {
      const panels = {...s.panels}
      for (const id of panelIds) delete panels[id]
      return {...s, layouts: s.layouts.filter(l => l.id !== layoutId), panels, activeLayout: prevActive}
    })
  },
})

defineCommand({
  id: 'layout.reorder',
  title: '调整布局页签顺序（拖动换位；顺序随存档持久化）',
  params: z.object({
    id: z.string(),
    to: z.number().int().min(0).describe('目标位置（0 起，按换位后的列表算）'),
  }),
  risk: 'edit',
  describe({id, to}: {id: string; to: number}) {
    const l = app.get().layouts.find(x => x.id === id)
    return l ? `把布局「${l.title}」移到第 ${Math.min(to + 1, app.get().layouts.length)} 个页签` : '调整布局顺序'
  },
  // 拖回原位：顺序没变就不记（R-WB-023）
  changed(_p: {id: string; to: number}, r: {prev: string[]}) {
    return !sameOrder(app.get().layouts, r.prev)
  },
  run({id, to}) {
    const s = app.get()
    const prev = s.layouts.map(l => l.id)
    if (!prev.includes(id)) throw new Error(`没有布局 ${id}`)
    const layouts = moveItem(s.layouts, id, to)
    app.set(x => ({...x, layouts}))
    return {prev}
  },
  undo({prev}) {
    app.set(s => {
      const byId = new Map(s.layouts.map(l => [l.id, l]))
      const layouts = prev.map(id => byId.get(id)).filter((l): l is LayoutDef => !!l)
      // 撤销期间新建的布局不在 prev 里：接在末尾，不丢
      for (const l of s.layouts) if (!prev.includes(l.id)) layouts.push(l)
      return {...s, layouts}
    })
  },
})

defineCommand({
  id: 'layout.remove',
  title: '删除一套布局（至少保留一套；当前布局被删时切到第一套）',
  params: z.object({id: z.string()}),
  risk: 'edit',
  describe({id}: {id: string}, r?: {removed: LayoutDef}) {
    const l = r?.removed ?? app.get().layouts.find(x => x.id === id)
    return l ? `删除布局「${l.title}」` : '删除布局'
  },
  run({id}) {
    const s = app.get()
    if (s.layouts.length <= 1) throw new Error('至少保留一套布局')
    const index = s.layouts.findIndex(l => l.id === id)
    if (index < 0) throw new Error(`没有布局 ${id}`)
    const removed = s.layouts[index]
    const layouts = s.layouts.filter(l => l.id !== id)
    app.set(x => ({...x, layouts, activeLayout: x.activeLayout === id ? layouts[0].id : x.activeLayout}))
    return {index, removed, prevActive: s.activeLayout}
  },
  undo({index, removed, prevActive}) {
    app.set(s => {
      const layouts = [...s.layouts]
      layouts.splice(Math.min(index, layouts.length), 0, removed)
      return {...s, layouts, activeLayout: prevActive}
    })
  },
})

// —— 盘中固定看板（《现有组件换画法》·盘中盯盘）——
// 一页铺开，全是现有组件：大盘温度、短线情绪、涨跌分布；资金流向（线族画法）、板块（关系象限）；
// 异动监控（聚合）、分时、板块成分股（小图）。后五格同在联动组 1：点板块 → 成分股切过去；点票 → 分时切过去。
// 已有同名页签就切过去，不重复建；页签建好之后就是普通布局，可以自己改。

export const INTRADAY_TITLE = '盘中盯盘'

export const INTRADAY_CELLS: readonly {key: string; type: string; x: number; y: number; w: number; h: number; params?: Record<string, unknown>}[] = [
  {key: 'temp', type: 'markettemp', x: 0, y: 0, w: 5, h: 9},
  {key: 'sent', type: 'sentiment', x: 5, y: 0, w: 4, h: 9},
  {key: 'brd', type: 'breadth', x: 9, y: 0, w: 3, h: 9},
  {key: 'flow', type: 'fundflow', x: 0, y: 9, w: 7, h: 8, params: {tab: 'sector', view: 'lines'}},
  {key: 'board', type: 'board', x: 7, y: 9, w: 5, h: 8},
  {key: 'anom', type: 'anomaly', x: 0, y: 17, w: 4, h: 7, params: {aggregate: true}},
  {key: 'min', type: 'minute', x: 4, y: 17, w: 4, h: 7},
  {key: 'cons', type: 'constituents', x: 8, y: 17, w: 4, h: 7, params: {view: 'mini'}},
]

defineCommand({
  id: 'board.openIntraday',
  title: '打开盘中固定看板：新建（或切到已有的）「盘中盯盘」布局页签，全是现有组件——大盘温度、短线情绪、涨跌分布、'
    + '资金流向（线族）、板块（关系象限）、异动监控（聚合）、分时、板块成分股（小图）。已存在就只切过去',
  params: z.object({}),
  risk: 'edit',
  describe(_p: object, r?: {created: boolean}) {
    return r?.created === false ? `切到「${INTRADAY_TITLE}」` : `新建「${INTRADAY_TITLE}」看板`
  },
  run() {
    const s = app.get()
    const exist = s.layouts.find(l => l.title === INTRADAY_TITLE)
    if (exist) {
      const prev = {layout: s.activeLayout, page: s.page}
      app.set(x => ({...x, activeLayout: exist.id, page: 'board'}))
      return {created: false, layoutId: exist.id, prev, panelIds: [] as string[]}
    }
    const id = newId('ly')
    const panels = INTRADAY_CELLS.map(c => ({...c, id: newId('p')}))
    const layout: LayoutDef = {
      id,
      title: INTRADAY_TITLE,
      items: panels.map(p => ({i: p.id, x: p.x, y: p.y, w: p.w, h: p.h})),
      links: blankLinks(),
    }
    const prev = {layout: s.activeLayout, page: s.page}
    app.set(x => ({
      ...x,
      layouts: [...x.layouts, layout],
      panels: {...x.panels, ...Object.fromEntries(panels.map(p => [p.id, {id: p.id, type: p.type, link: '1' as const, params: {...(p.params ?? {})}}]))},
      activeLayout: id,
      page: 'board',
    }))
    return {created: true, layoutId: id, prev, panelIds: panels.map(p => p.id)}
  },
  undo({created, layoutId, prev, panelIds}: {created: boolean; layoutId: string; prev: {layout: string; page: string}; panelIds: string[]}) {
    app.set(s => {
      if (!created) return {...s, activeLayout: prev.layout, page: prev.page as typeof s.page}
      const rest = {...s.panels}
      for (const pid of panelIds) delete rest[pid]
      return {...s, layouts: s.layouts.filter(l => l.id !== layoutId), panels: rest, activeLayout: prev.layout, page: prev.page as typeof s.page}
    })
  },
})
