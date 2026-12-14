import {z} from 'zod'
import {GRID, app, newId, type LayoutDef, type LinkGroup, type LinkGroups, type PanelInstance} from '../core/appState'
import {defineCommand} from '../core/commands'
import {
  loadContextTemplate,
  materializeContextCells,
  persistStageTemplateIfContext,
  resetContextTemplate,
} from '../core/contextTemplates'
import {ENUM_COMPAT, compatEnum} from '../core/enumCompat'
import {checkItems} from '../core/grid'
import {compactItems} from '../core/layoutAuto'
import {getPanelDef, panelTypes} from '../core/panels'
import {
  closeStage,
  newStagePanelId,
  openStage,
  pushStageUndo,
  stage,
  stageUndo,
  type ContextKind,
  type ContextMeta,
  type StageUndoEntry,
} from '../core/stage'
import {cellsOf, planStage, planStageToLayout, type Stage, type StageCell} from '../core/stageModel'
import {appendBottom} from '../canvas/layoutAdd'
import {localStamp, normalizeCode} from '../lib/format'
import {thsBoardID} from '../lib/contract'
import {setStageView, stageView} from '../core/uiState'
import {boardContextCells} from './boardContext'
import {stockContextCells} from './stockContext'

// 全局「个股 / 板块上下文浮窗」（原 AI 展台纯化）：浮在看盘画布与复盘工作台上方的临时布局，
// 主职是 stock.openContext / board.openContext；复盘底稿已迁到「复盘」工作台（commands/fupan.ts），这里不再提供。
// stage.open / stage.update 保留为浮窗的底层摆格命令（桌面界面 MCP 白名单里有它们）。
//
// 口径：
//   · 展台结构与 LayoutDef 相同，容器实例另放 stage.panels（id 带 st_ 前缀），**绝不写 app.layouts / app.panels**；
//   · cells 复用 canvas.applyLayout 的格子写法与自动摆放（契约 T06），annotations 复用《盘面指向与图上表达》；
//   · 展台命令不进用户的操作记录与撤销栈（view + log:false）：关掉展台、撤销展台内改动都不碰用户历史；
//     展台自己的撤销栈在 core/stage.ts（StageHost 里 Ctrl+Z 走它）；
//   · 「存为布局」是唯一会写用户画布的展台命令：新建一个布局页签（不切换），然后关闭展台（规格 FR-05 场景 4）。

const cellSchema = z.object({
  i: z.string().optional().describe('复用展台里已有的容器 id；省略 = 按数组顺序带入现有容器，带完还不够就新建'),
  x: z.number().optional().describe(`列坐标，整数，0 起、x+w ≤ ${GRID.cols}；与 y 一起给才是固定落位`),
  y: z.number().optional().describe('行坐标，整数，0 起；与 x 一起给才是固定落位'),
  w: z.number().optional().describe('宽（列），整数 ≥ 1；省略取该组件的 defaultW'),
  h: z.number().optional().describe('高（行），整数 ≥ 1；省略取该组件的 defaultH'),
  type: z.enum(panelTypes()).nullable().optional().describe('组件类型；省略或 null = 空白容器'),
  code: z.string().optional().describe('固定显示的证券代码，如 sh600519（要同时给 type）'),
  link: compatEnum(['1', '2', '3', '4', 'none'], ENUM_COMPAT.link)
    .optional()
    .describe('展台自己的联动组 1–4，或 none；展台容器默认用固定标的（none）'),
  params: z.record(z.string(), z.unknown()).optional().describe('组件参数槽；省略 = 置空'),
})

const linksSchema = z
  .partialRecord(z.enum(['1', '2', '3', '4']), z.string().min(1))
  .optional()
  .describe('给展台联动组定标的：{"1":"sz300750"}；与用户画布的联动组互不影响')

const defaultsOf = (type: string | null) => {
  const def = getPanelDef(type)
  return def ? {w: def.defaultW, h: def.defaultH} : undefined
}

function cloneStage(st: Stage | null): Stage | null {
  return st ? (JSON.parse(JSON.stringify(st)) as Stage) : null
}

interface StageOpenParams {
  title?: string
  cells: StageCell[]
  links?: Partial<Record<'1' | '2' | '3' | '4', string>>
  stageLinks?: Partial<Record<keyof LinkGroups, Partial<LinkGroup>>>
  annotations?: unknown[]
  messageId?: string
  contextKind?: ContextKind
  contextMeta?: ContextMeta
}

/** 打开浮窗：stage.open 与个股 / 板块上下文共用（已有浮窗时整份替换，返回值供撤销）。 */
function openStageWith({title, cells, links, stageLinks, annotations, messageId, contextKind, contextMeta}: StageOpenParams) {
  const prev = cloneStage(stage.get())
  const prevUndo = [...stageUndo.get()]
  const plan = planStage({
    base: null,
    stageId: newId('sg'),
    title: title ?? '',
    cells,
    links,
    stageLinks,
    annotations,
    knownTypes: panelTypes(),
    cols: GRID.cols,
    defaults: defaultsOf,
    makeId: () => newId('st_'),
    now: localStamp(),
    messageId,
    contextKind,
    contextMeta,
  })
  if (!plan.ok) throw new Error(plan.reason)
  openStage(plan.stage)
  return {
    stageId: plan.stage.id,
    title: plan.stage.title,
    count: plan.stage.items.length,
    attached: plan.attached,
    unmatched: plan.unmatched,
    prev,
    prevUndo,
  }
}

defineCommand({
  id: 'stage.open',
  title: '打开上下文浮窗：在画布上方弹出浮窗，里面是一块临时小画布（不存档、不动用户画布）；个股 / 板块快查优先用 stock.openContext / board.openContext。'
    + 'cells 与 canvas.applyLayout 同一写法（可省坐标，自动摆位），type/code/params/link 同义；'
    + '可选 annotations 把标注按 code+klt 挂到对应容器上。已有展台时整份替换',
  params: z.object({
    title: z.string().max(40).optional().describe('展台标题，默认「AI 展台」'),
    cells: z.array(cellSchema).min(1).max(24).describe('展台的全集（数组顺序 = 容器顺序，也是自动摆位顺序）'),
    links: linksSchema,
    annotations: z.array(z.unknown()).max(40).optional().describe('要挂到展台上的标注（与 chart.* 落笔同结构）'),
    messageId: z.string().optional().describe('关联的对话消息 id，消息里留「重新打开展台」'),
  }),
  risk: 'edit',
  view: true,
  log: false,
  describe({title}: {title?: string}) {
    return `打开展台「${title?.trim() || 'AI 展台'}」`
  },
  run(p) {
    const result = openStageWith(p)
    if (p.cells.some(cell => cell.type === 'screener')) growStageFor({w: 1260, h: 800})
    return result
  },
  // 撤销只还原展台本身（命令不入操作记录，这里是给批处理/脚本直调用的对称口）
  undo({prev, prevUndo}: {prev: Stage | null; prevUndo: StageUndoEntry[]}) {
    stage.set(prev)
    stageUndo.set(prevUndo)
  },
})

defineCommand({
  id: 'stage.update',
  title: '改正在打开的 AI 展台：cells 是展台的新全集（可加容器、改标注），只动展台、不动用户画布；'
    + '展台的联动组与已有容器沿用，改动进自己的撤销栈',
  params: z.object({
    title: z.string().max(40).optional().describe('改展台标题；省略 = 保持'),
    cells: z.array(cellSchema).min(1).max(24).describe('展台的新全集（与 stage.open 同一写法）'),
    links: linksSchema,
    annotations: z.array(z.unknown()).max(40).optional().describe('这次要落上去的标注；已有的标注随容器参数保留'),
  }),
  risk: 'edit',
  view: true,
  log: false,
  describe({title}: {title?: string}) {
    return title?.trim() ? `更新展台「${title.trim()}」` : '更新展台内容'
  },
  run({title, cells, links, annotations}) {
    const cur = stage.get()
    if (!cur) throw new Error('展台没开：先用 stage.open 打开')
    const prev = cloneStage(cur)
    const plan = planStage({
      base: cur,
      stageId: cur.id,
      title: title ?? cur.title,
      cells,
      links,
      annotations,
      knownTypes: panelTypes(),
      cols: GRID.cols,
      defaults: defaultsOf,
      makeId: () => newId('st_'),
      now: localStamp(),
    })
    if (!plan.ok) throw new Error(plan.reason)
    // 改动前压一份到展台自己的撤销栈（与画布历史互不可见）
    stageUndo.set(list => [...list.slice(-49), {title: cur.title, items: cur.items, panels: cur.panels}])
    stage.set(plan.stage)
    persistStageTemplateIfContext(plan.stage)
    return {
      stageId: plan.stage.id,
      count: plan.stage.items.length,
      attached: plan.attached,
      unmatched: plan.unmatched,
      prev,
      prevCells: cellsOf(cur),
    }
  },
  undo({prev}: {prev: Stage | null}) {
    if (prev) stage.set(prev)
  },
})

/** 板块看板四区一屏要的展台最小尺寸：窗口比这小就放大（不超过视口），比这大保持用户自己拉的大小。 */
const BOARD_STAGE_MIN = {w: 1040, h: 760}

function growStageFor(min: {w: number; h: number}) {
  const cur = stageView.get()
  const vw = typeof window === 'undefined' ? min.w : window.innerWidth - 48
  const vh = typeof window === 'undefined' ? min.h : window.innerHeight - 96
  const w = Math.max(cur.w, Math.min(min.w, vw))
  const h = Math.max(cur.h, Math.min(min.h, vh))
  if (w === cur.w && h === cur.h && !cur.minimized) return
  // 变大了就重新居中（旧位置按小窗记的，放大后可能出屏）
  setStageView({w, h, minimized: false, ...(w !== cur.w || h !== cur.h ? {x: null, y: null} : {})})
}

defineCommand({
  id: 'board.openContext',
  title: '打开板块看板，显示板块排行、日 K 和成分股',
  params: z.object({
    bk: z.string().trim().refine(code => /^BK\d+$/i.test(code) || thsBoardID(code) !== null)
      .describe('板块代码，例如东财 BK0477 或同花顺 881121.TI'),
    name: z.string().optional().describe('板块名称；省略时各组件用代码'),
    kind: z.enum(['industry', 'concept']).optional().describe('资金分时的板块分类，默认行业'),
    messageId: z.string().optional().describe('关联的对话消息 id，消息里留「重新打开展台」'),
  }),
  risk: 'edit',
  view: true,
  log: false,
  describe({name, bk}: {name?: string; bk: string}) {
    return `打开板块看板「${name?.trim() || bk}」`
  },
  run({bk, name, kind, messageId}) {
    const code = bk.toUpperCase()
    const label = name?.trim() ?? ''
    const boardKind = kind ?? 'industry'
    const isThs = thsBoardID(code) !== null
    const contextKind: ContextKind = isThs ? 'board-ths' : 'board'
    const meta: ContextMeta = {bk: code, name: label, kind: boardKind}
    const saved = loadContextTemplate(contextKind)
    const cells = saved
      ? materializeContextCells(saved, contextKind, meta)
      : boardContextCells(code, label, boardKind)
    growStageFor(BOARD_STAGE_MIN)
    return openStageWith({
      title: `板块 · ${label || code}`,
      cells,
      stageLinks: {
        '1': {
          symbol: {code, name: label || code, type: 'sector'},
          sector: {bk: code, name: label || code},
        },
      },
      contextKind,
      contextMeta: meta,
      messageId,
    })
  },
  undo({prev, prevUndo}: {prev: Stage | null; prevUndo: StageUndoEntry[]}) {
    stage.set(prev)
    stageUndo.set(prevUndo)
  },
})

defineCommand({
  id: 'stock.openContext',
  title: '打开个股看板：在展台用现有组件拼出一只股票的上下文——盘口、分时（当天异动落在时间轴上）、日K、'
    + '异动监控、所属行业的同组分时小图（支持展台内独立联动与自定义模板持久化）。已有展台时整份替换',
  params: z.object({
    code: z.string().trim().regex(/^(?:(sh|sz|bj))?\d{6}$/i).describe('证券代码，支持带交易所前缀（sh688256）或 6 位裸码（688256）'),
    name: z.string().optional().describe('股票名称'),
    bk: z.string().regex(/^BK\d+$/i).optional().describe('所属行业的东财板块代码；不给时同组那一格默认换成公告'),
    sector: z.string().optional().describe('所属行业名称'),
    messageId: z.string().optional().describe('关联的对话消息 id，消息里留「重新打开展台」'),
  }),
  risk: 'edit',
  view: true,
  log: false,
  describe({name, code}: {name?: string; code: string}) {
    return `打开个股看板「${name?.trim() || code}」`
  },
  run({code, name, bk, sector, messageId}) {
    const c = normalizeCode(code).toLowerCase()
    if (!/^(sh|sz|bj)\d{6}$/.test(c)) {
      throw new Error(`无法识别的证券代码：${code}`)
    }
    const cleanName = name?.trim() || c
    const cleanBk = bk ? bk.toUpperCase() : undefined
    const cleanSector = sector?.trim() || cleanBk
    const meta: ContextMeta = {code: c, name: cleanName, ...(cleanBk ? {bk: cleanBk, sector: cleanSector} : {})}
    const saved = loadContextTemplate('stock')
    const cells = saved
      ? materializeContextCells(saved, 'stock', meta)
      : stockContextCells(c, cleanBk ? {bk: cleanBk, name: cleanSector ?? cleanBk} : null)
    growStageFor(BOARD_STAGE_MIN)
    return openStageWith({
      title: `个股 · ${cleanName}${sector?.trim() ? ` · ${sector.trim()}` : ''}`,
      cells,
      stageLinks: {
        '1': {
          symbol: {code: c, name: cleanName, type: 'stock'},
          sector: cleanBk ? {bk: cleanBk, name: cleanSector ?? cleanBk} : null,
        },
      },
      contextKind: 'stock',
      contextMeta: meta,
      messageId,
    })
  },
  undo({prev, prevUndo}: {prev: Stage | null; prevUndo: StageUndoEntry[]}) {
    stage.set(prev)
    stageUndo.set(prevUndo)
  },
})

defineCommand({
  id: 'stage.addPanel',
  title: '往当前打开的展台追加一个容器（可指定组件类型；上下文展台默认加入展台独立联动组 1 并自动保存模板）',
  params: z.object({
    type: z.enum(panelTypes()).nullable().optional().describe('组件类型；省略或 null = 空白容器'),
  }),
  risk: 'edit',
  view: true,
  log: false,
  describe({type}: {type?: string | null}) {
    const def = type ? getPanelDef(type) : undefined
    return def ? `在展台添加「${def.title}」` : '在展台添加空白容器'
  },
  run({type}) {
    const cur = stage.get()
    if (!cur) throw new Error('没有开着的展台')
    const def = type ? getPanelDef(type) : undefined
    if (type && !def) throw new Error(`未注册的组件：${type}`)
    const id = newStagePanelId()
    const w = def ? Math.min(GRID.cols, Math.max(4, def.defaultW)) : 6
    const h = def ? Math.min(12, Math.max(6, def.defaultH)) : 8
    const nextItems = compactItems(appendBottom(cur.items, {i: id, w, h}), GRID.cols)
    const bad = checkItems(nextItems)
    if (bad) throw new Error(`展台落位失败：${bad}`)
    const panel: PanelInstance = {
      id,
      type: def?.type ?? null,
      params: {},
      link: cur.contextKind ? '1' : 'none',
    }
    pushStageUndo()
    stage.set(s => (s ? {...s, items: nextItems, panels: {...s.panels, [id]: panel}} : s))
    persistStageTemplateIfContext(stage.get())
    return {panelId: id, type: panel.type}
  },
})

defineCommand({
  id: 'stage.resetTemplate',
  title: '清除当前个股/板块上下文的自定义布局模板，并立即还原为内置默认排布',
  params: z.object({}),
  risk: 'edit',
  view: true,
  log: false,
  describe: () => '恢复上下文展台默认布局',
  run() {
    const cur = stage.get()
    if (!cur?.contextKind) throw new Error('当前展台不是可持久化的上下文展台')
    const kind = cur.contextKind
    const meta = cur.contextMeta ?? {}
    resetContextTemplate(kind)
    const cells = kind === 'stock'
      ? stockContextCells(
          meta.code || cur.links['1']?.symbol?.code || 'sh000001',
          meta.bk ? {bk: meta.bk, name: meta.sector ?? meta.bk} : null,
        )
      : boardContextCells(
          meta.bk || cur.links['1']?.sector?.bk || 'BK0477',
          meta.name || cur.links['1']?.sector?.name || '',
          meta.kind ?? 'industry',
        )
    const plan = planStage({
      base: cur,
      stageId: cur.id,
      title: cur.title,
      cells,
      knownTypes: panelTypes(),
      cols: GRID.cols,
      defaults: defaultsOf,
      makeId: () => newId('st_'),
      now: localStamp(),
      contextKind: kind,
      contextMeta: meta,
    })
    if (!plan.ok) throw new Error(plan.reason)
    pushStageUndo()
    stage.set(plan.stage)
    return {kind, count: plan.stage.items.length}
  },
})

defineCommand({
  id: 'stage.close',
  title: '关闭 AI 展台（定义留在消息上，可重新打开；不动用户画布与撤销历史）',
  params: z.object({}),
  risk: 'edit',
  view: true,
  log: false,
  describe: () => '关闭展台',
  run() {
    const st = closeStage()
    if (!st) throw new Error('没有开着的展台')
    return {title: st.title, count: st.items.length, definition: {title: st.title, cells: cellsOf(st)}}
  },
})

defineCommand({
  id: 'stage.saveAsLayout',
  title: '把当前 AI 展台存成用户画布的新布局页签（容器与联动组原样带走，不切换当前布局），然后关闭展台。可撤销（撤销会删掉新建的布局）',
  params: z.object({title: z.string().max(40).optional().describe('布局名，默认沿用展台标题')}),
  risk: 'edit',
  describe({title}: {title?: string}, r?: {title?: string}) {
    return `把展台存为布局「${title?.trim() || r?.title || ''}」`
  },
  run({title}) {
    const st = stage.get()
    if (!st) throw new Error('没有开着的展台：先把展台打开再存为布局')
    const s = app.get()
    const used = new Set(s.layouts.map(l => l.title))
    const base = (title?.trim() || st.title || 'AI 展台').trim()
    let name = base
    let n = 2
    while (used.has(name)) name = `${base} ${n++}`
    const {layout, panels} = planStageToLayout(st, {
      makePanelId: () => newId('wb'),
      layoutId: newId('ly'),
      title: name,
    })
    // 与画布同一条矩形校验：越界、重复、重叠整份拒绝，不写半截
    const bad = checkItems(layout.items)
    if (bad) throw new Error(`布局落位失败：${bad}`)
    const next: LayoutDef = {...layout, library: 'open'}
    app.set(x => ({...x, layouts: [...x.layouts, next], panels: {...x.panels, ...panels}}))
    closeStage()
    return {
      layoutId: next.id,
      title: next.title,
      count: next.items.length,
      panelIds: Object.keys(panels),
      stageTitle: st.title,
    }
  },
  undo({layoutId, panelIds}: {layoutId: string; panelIds: string[]}) {
    app.set(s => {
      const layouts = s.layouts.filter(l => l.id !== layoutId)
      const panels = {...s.panels}
      for (const id of panelIds) delete panels[id]
      return {...s, layouts, panels, activeLayout: s.activeLayout === layoutId ? layouts[0]?.id ?? '' : s.activeLayout}
    })
  },
})
