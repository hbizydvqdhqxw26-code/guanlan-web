import {activeLayout, app, type GridItem, type LinkGroups, type PanelInstance} from './appState'
import {holdAutoSave, releaseAutoSave} from './persist'

// 编辑事务（WB-030）：一次结构性操作（增 / 删 / 拆分 / 替换 / 拖缩提交）开始前，把「会被改到的部分」
// 冻结成一份快照——当前布局的几何 x/y/w/h、容器实例（id / type / params）、联动组与组里的标的、
// 输入框引用。任何一步失败或用户取消，整份回到快照；成功提交就丢掉快照。
//
// 几条与别的机制的关系，明确写死在这里，命令层和界面都按这个来：
//
// ① 自动保存：事务一开始就挂起（persist.holdAutoSave），事务里所有的中间态都不落盘；
//    提交时放行，照常 600ms 防抖；取消时**先把内存回滚到快照，再放行**，所以写下去的必然是
//    快照那一份——被取消的中间态任何时刻都不会进 localStorage，刷新/重开也只会看到快照版本。
//    事务进行中关窗或切到后台同样不写（persist.write 里 holds>0 直接返回），等于这次编辑放弃。
//
// ② 撤销历史：**事务本身不进撤销栈**（begin/commit/abort 三个命令都没有 undo）。事务里每一步
//    仍按常规各自入记录、各自可撤销；取消时整份回滚之后，把事务起点之后**已经入栈的那些步骤**
//    一并标为「已回滚」（core/commands.rollbackOpsAfter：丢掉它们存的前一份，记录保留、不能再撤），
//    否则之后再撤其中一步，会拿中途状态的「前一份」去覆盖刚恢复好的快照。提交成功后这些步骤
//    留在栈里，按后进先出依次撤回，正好一步步退到快照。
//
// ③ 事务不能失联（WB-038）：谁开的事务都要有人收尾，否则自动保存一直挂着、用户之后的改动全不落盘。
//    - 硬上限：任何事务挂起超过上限（默认 10 分钟，可注入）就自动取消，回滚 + 放行自动保存。
//    - 轮次：`source:'ai'` 的事务只属于模型这一轮，轮次结束（Go 事件 wb:turn / window.__wbTurnEnd）
//      还没提交就自动取消；用户自己开的事务不受轮次影响，只受上限约束。
//    自动取消与用户手动取消的区别只在提示：这里要写一句「已回到编辑前」到操作记录/侧栏，
//    撤销栈同样把事务里的步骤标为已回滚。提示由命令层注册的 reporter 写（edit.ts 不引命令层）。
//
// 快照是深拷贝并冻结的：事务里无论怎么改 app 状态，都碰不到它。

/** 谁开的这次事务：用户自己（点选、拖入、命令面板）还是模型这一轮。 */
export type EditSource = 'user' | 'ai'

/** 没人收尾的两种情形：挂超时、AI 轮次结束。 */
export type AbortReason = 'timeout' | 'turn'

export interface EditToken {
  /** 交给 commit/abort 用；一次编辑尝试一个，不可复用 */
  token: string
  label: string
  source: EditSource
  /** 开始时间（ISO） */
  at: string
  layoutId: string
  /** 事务起点：此后入栈的操作在取消时一并标为已回滚 */
  opsMark: number
}

export interface OpenEdit extends EditToken {
  /** 这个事务的上限（毫秒） */
  capMs: number
  /** 已经挂了多久 */
  elapsedMs: number
}

interface Snapshot {
  layoutId: string
  activeLayout: string
  items: GridItem[]
  links: LinkGroups
  panels: Record<string, PanelInstance>
}

interface Session {
  token: EditToken
  snap: Snapshot
  capMs: number
  timer: ReturnType<typeof setTimeout> | null
}

/** 自动取消（不是用户点的取消）之后要写的一句提示；由命令层注册，避免 edit 反向依赖命令层。 */
export interface EditAutoAbort {
  token: EditToken
  reason: AbortReason
  capMs: number
}

const DEFAULT_HOLD_MS = 10 * 60 * 1000

/** 上限可注入（回放用，照 WB-037 的做法）：页面里 `window.__wbEditHoldMaxMs = 3000`，
 *  或地址带 `?wb_edit_hold=3000`。事务开始时读一次，不影响已经开着的事务。 */
declare global {
  interface Window {
    __wbEditHoldMaxMs?: number
  }
}

function injectedHoldMs(): number | null {
  if (typeof window !== 'undefined' && typeof window.__wbEditHoldMaxMs === 'number' && window.__wbEditHoldMaxMs > 0) {
    return window.__wbEditHoldMaxMs
  }
  if (typeof location !== 'undefined') {
    const raw = new URLSearchParams(location.search).get('wb_edit_hold')
    if (raw != null) {
      const n = Number(raw)
      if (Number.isFinite(n) && n > 0) return n
    }
  }
  return null
}

/** 当前生效的事务上限（毫秒）。 */
export function holdLimitMs(): number {
  return injectedHoldMs() ?? DEFAULT_HOLD_MS
}

const open = new Map<string, Session>()
let seq = 0
let reporter: ((e: EditAutoAbort) => void) | null = null

/** 命令层注册：自动取消时把提示写进操作记录/侧栏，并把事务里的步骤标为已回滚。 */
export function setEditAbortReporter(fn: ((e: EditAutoAbort) => void) | null): void {
  reporter = fn
}

/** 状态里只放可序列化数据（面板实例、几何、联动组、参数槽都是 JSON），深拷 + 冻结就是不可变快照。 */
function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const x of Object.values(v as Record<string, unknown>)) deepFreeze(x)
  }
  return v
}

/** 开一次编辑事务。`opsMark` 由命令层给（事务开始前最后一条记录的 seq），用来在取消时清撤销栈。 */
export function beginEdit(label: string, opsMark = 0, source: EditSource = 'user'): EditToken {
  const s = app.get()
  const layout = activeLayout(s)
  const ids = new Set(layout.items.map(it => it.i))
  const panels: Record<string, PanelInstance> = {}
  for (const id of ids) if (s.panels[id]) panels[id] = clone(s.panels[id])
  seq += 1
  const token: EditToken = {
    token: `edit${Date.now().toString(36)}${seq}`,
    label,
    source,
    at: new Date().toISOString(),
    layoutId: layout.id,
    opsMark,
  }
  const snap: Snapshot = deepFreeze({
    layoutId: layout.id,
    activeLayout: s.activeLayout,
    items: clone(layout.items),
    links: clone(layout.links),
    panels,
  })
  const capMs = holdLimitMs()
  // 硬上限：到点还开着就整份回到编辑前，别让自动保存一直挂着（WB-038）
  const timer = setTimeout(() => autoAbort(token.token, 'timeout'), capMs)
  open.set(token.token, {token, snap, capMs, timer})
  holdAutoSave()
  return token
}

function take(token: string): Session {
  const e = open.get(token)
  if (!e) throw new Error(`没有这个编辑事务：${token}（已提交、已取消，或 token 抄错了）`)
  if (e.timer) clearTimeout(e.timer)
  open.delete(token)
  return e
}

/** 成功：丢掉快照，放行自动保存。 */
export function commitEdit(token: string): EditToken {
  const {token: t} = take(token)
  releaseAutoSave()
  return t
}

/** 取消：整份回到快照（布局几何、容器实例、联动组、引用、当前页签），再放行自动保存。
 *  返回 opsMark，调用方据此把事务里已入栈的步骤标为已回滚（撤销栈归命令层管，这里不碰）。 */
export function abortEdit(token: string): EditToken {
  const {token: t, snap} = take(token)
  try {
    restore(snap)
  } finally {
    // 回滚失败也要放行，否则自动保存一直挂着（回滚失败会照常抛给调用方）
    releaseAutoSave()
  }
  return t
}

/** 没人收尾的自动取消：回滚 + 放行 + 让命令层写提示。返回被取消的事务（已经不在就 null）。 */
function autoAbort(token: string, reason: AbortReason): EditToken | null {
  const session = open.get(token)
  if (!session) return null
  const capMs = session.capMs
  let t: EditToken
  try {
    t = abortEdit(token)
  } catch (e) {
    // 回滚失败（如布局已被删掉）：会话已经摘掉、自动保存已放行，只是回不到快照；如实留痕
    console.warn('[edit] 自动取消事务失败：', e)
    return null
  }
  try {
    reporter?.({token: t, reason, capMs})
  } catch (e) {
    console.warn('[edit] 自动取消事务的提示写失败：', e)
  }
  return t
}

/** 模型这一轮结束：还没提交的 AI 事务整份回到编辑前。用户自己开的事务不动（只受上限约束）。 */
export function endTurn(): EditToken[] {
  const ids = [...open.values()].filter(e => e.token.source === 'ai').map(e => e.token.token)
  return ids.map(id => autoAbort(id, 'turn')).filter((t): t is EditToken => !!t)
}

function restore(snap: Snapshot): void {
  const s = app.get()
  // 布局在事务里被整份删掉了就回不去；说清楚，而不是写一个半截状态
  if (!s.layouts.some(l => l.id === snap.layoutId)) {
    throw new Error(`布局 ${snap.layoutId} 已不在，无法回到编辑前的快照`)
  }
  const kept = new Set(snap.items.map(it => it.i))
  app.set(x => {
    const layout = x.layouts.find(l => l.id === snap.layoutId)!
    const panels = {...x.panels}
    // 事务里新加的容器（含拆分出来的新格）一并撤掉；事务里删掉的容器从快照补回
    for (const it of layout.items) if (!kept.has(it.i)) delete panels[it.i]
    for (const [id, p] of Object.entries(snap.panels)) panels[id] = clone(p)
    return {
      ...x,
      // 深拷一份再进状态：快照本身是冻结的，不能让它成为可被后续改动共享的活对象
      layouts: x.layouts.map(l => (l.id === snap.layoutId ? {...l, items: clone(snap.items), links: clone(snap.links)} : l)),
      panels,
      activeLayout: x.layouts.some(l => l.id === snap.activeLayout) ? snap.activeLayout : x.activeLayout,
    }
  })
}

/** 还没提交/取消的事务（只读查看用）：带来源、开始时间、已挂时长与上限。 */
export function openEdits(): OpenEdit[] {
  const now = Date.now()
  return [...open.values()].map(e => ({
    ...e.token,
    capMs: e.capMs,
    elapsedMs: Math.max(0, now - Date.parse(e.token.at)),
  }))
}

/** 事务里一条结构命令失败：最近的（最内层）事务整份回到它开始前的快照。
 *  「任何一步失败 → 整个布局回到快照」由这里兜底，不要求调用方自己记得 abort；
 *  同时把挂起的自动保存放行，事务不会因为一次失败一直挂着不存盘。 */
export function abortLatestEdit(): EditToken | null {
  const keys = [...open.keys()]
  return keys.length ? abortEdit(keys[keys.length - 1]) : null
}

/** 有事务开着时，命令层不再为单条结构命令另开隐式事务（外层说了算）。 */
export function hasOpenEdit(): boolean {
  return open.size > 0
}
