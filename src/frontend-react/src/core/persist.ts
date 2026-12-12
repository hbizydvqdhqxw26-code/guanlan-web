import {app, blankLinks, GRID, newId, type GridItem, type LayoutDef, type LinkGroups, type PanelInstance, type SymbolRef} from './appState'
import {readNote} from './panelNote'
import {createStore} from './store'
import {fitToGrid, checkItems} from './grid'
import {num} from '../lib/contract.ts'
import {compactItems} from './layoutAuto'
import {demoState} from './demoLayouts'
import {showToast} from './toast'

// 布局持久化（规范 v2.1 §6.1）：改完 600ms 自动存；存失败保留内存里的改动并重试，只有真正写成功才更新 savedAt。
// 读到坏数据先备份成 `<key>.broken` 再回默认画布，不静默丢用户布局。
// 原档任何时候都不被覆盖：备份没写成就不写新档；连读都读不出来的话，本次干脆不自动保存。

export const STORE_KEY = 'wb-react.layouts.v1'
const BACKUP_KEY = `${STORE_KEY}.broken`
const SAVE_DEBOUNCE_MS = 600
const RETRY_MS = 5000
/** 存档格式版本。
 *  1 = 12 行、可滚动的时代（读到按 12→24 放大）；
 *  2 = 画布 12 列 × 24 行单屏，rows 恒为 24（读到按比例压回 24 行，WB-032）；
 *  3 = 行数不设上限：rows 记的是存档时画布的实际行数（≥24），读到原样恢复、不再压回一屏（R-WB-168）。 */
const VERSION = 3

export type SaveStatus = 'loading' | 'dirty' | 'saved' | 'error'
export const saveState = createStore<{status: SaveStatus; savedAt: string | null; error: string | null}>(
  {status: 'loading', savedAt: null, error: null},
)

interface Stored {
  v: number
  /** 存档时画布的实际行数（≥ 24；24 是初始可视高）。v2 以前它恒为 24，读档据此判断要不要换算坐标 */
  rows: number
  activeLayout: string
  layouts: LayoutDef[]
  panels: Record<string, PanelInstance>
  savedAt?: string
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
/** 数值或默认值：解析只走 lib 的 num（C03），这里只补默认值（存档里的旧值是数字，缺了就按默认）。 */
const numOr = (v: unknown, d: number): number => num(v) ?? d
const sameGeometry = (a: GridItem, b: GridItem | undefined) =>
  !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
const msg = (e: unknown): string => String((e as Error)?.message ?? e)

/** 原档备份没写成时暂存在这里；在它写成功之前，新档一律不写，免得把原档盖掉。 */
let pendingBackup: string | null = null
/** 存档根本读不出来（getItem 抛错）：不知道原档是什么，就不能写。 */
let unreadable: string | null = null

function backup(raw: string): boolean {
  try {
    localStorage.setItem(BACKUP_KEY, raw)
    return true
  } catch {
    return false
  }
}

function readLinks(raw: unknown): LinkGroups {
  const links = blankLinks()
  if (!isObj(raw)) return links
  for (const id of Object.keys(links) as (keyof LinkGroups)[]) {
    const g = raw[id]
    if (!isObj(g)) continue
    const sym = g.symbol
    if (isObj(sym) && str(sym.code)) {
      links[id].symbol = {code: str(sym.code), name: str(sym.name) || undefined, type: sym.type === 'sector' ? 'sector' : 'stock'}
    }
    const sec = g.sector
    if (isObj(sec) && str(sec.bk)) links[id].sector = {bk: str(sec.bk), name: str(sec.name)}
  }
  return links
}

/** 旧存档的行数：v1 是 12 行时代，坐标要 ×2 才能继续铺满；v2 看它自己记的 rows。
 *  v1 没记行数，用「最高的格子底边」判断：≤12 行说明当时确实是在 12 行画布上排的；
 *  超过 12 行的 v1 档只可能出自换成 24 行之后的开发期，按原样读，不再放大。 */
function rowScale(s: Record<string, unknown>): number {
  // v3 起行数不设上限：rows 只是当时画布多高，不是坐标系，读到原样用
  if (numOr(s.v, 0) === VERSION) return 1
  if (numOr(s.v, 0) === 2) {
    const rows = numOr(s.rows, GRID.rows)
    return rows > 0 && rows !== GRID.rows ? GRID.rows / rows : 1
  }
  const bottoms = (Array.isArray(s.layouts) ? s.layouts : [])
    .filter(isObj)
    .flatMap(l => (Array.isArray(l.items) ? l.items.filter(isObj) : []).map(it => numOr(it.y, 0) + Math.max(1, numOr(it.h, 8))))
  const maxBottom = bottoms.length ? Math.max(...bottoms) : 0
  return maxBottom > 0 && maxBottom <= 12 ? GRID.rows / 12 : 1
}

function readLayout(raw: unknown, index: number, scale: number, known: Record<string, PanelInstance>, maxRows: number): {layout: LayoutDef; fitted: boolean; dropped: GridItem[]; adjusted: number} | null {
  if (!isObj(raw)) return null
  const id = str(raw.id) || newId('ly')
  const read = Array.isArray(raw.items)
    ? raw.items.filter(isObj).map((it, i) => ({
        i: str(it.i) || `p${index}_${i}`,
        x: Math.max(0, numOr(it.x, 0)),
        y: Math.max(0, numOr(it.y, 0)),
        w: Math.max(1, numOr(it.w, 4)),
        h: Math.max(1, numOr(it.h, 8)),
      }))
    : []
  // 引用不到容器的格子（幽灵格子）先滤掉，再换算、再压回一屏（WB-039）：留到后面再滤，
  // 它们会先挤占真容器的位置——真容器被挪位缩小，提示「一屏放不下」，结果还被写回原档。
  const alive = read.filter(it => !!known[it.i])
  // 先按行数比例换算（12 行时代 → 24 行），再压进一屏兜底；两步都会写进 fitted，换算后立刻回写。
  // 压不下的格子由 fitToGrid 单独交回：合法档不能因为「一屏放不下」就整份换成默认画布（WB-032）
  const scaled = scale === 1 ? alive : alive.map(it => ({...it, y: Math.round(it.y * scale), h: Math.round(it.h * scale)}))
  // v3 起 maxRows = Infinity：不再压回一屏（画布可以更长、能滚）；旧档仍按 24 行压
  const fitted0 = fitToGrid(scaled, maxRows)
  const dropped = fitted0.dropped
  const adjusted = fitted0.adjusted
  // 读进来就交给库的纵向压紧一次（R-WB-212）：画布改用压紧档后不存在洞口，
  // 旧档里带洞的布局要与屏幕上的一致，否则几何摘要会按存档里的洞报出早已不存在的空位。
  const items = compactItems(fitted0.items, GRID.cols)
  // 恢复和命令共用同一套矩形校验（WB-017）：走到这里还是非法，说明档本身坏了，才按坏档处理
  const bad = checkItems(items)
  if (bad) throw new Error(`布局「${str(raw.title)}」的容器安排不合法：${bad}`)
  // 变了几何、换算过行数、或滤掉了幽灵格子，都要按新格式回写；dropped/adjusted 只算真放不下的格子，
  // 幽灵格子被滤掉不算「一屏放不下」，不出提示、不写 .broken
  const fitted = dropped.length > 0 || adjusted > 0 || alive.length !== read.length || scale !== 1 ||
    items.some((it, i) => !sameGeometry(it, alive[i]))
  return {
    layout: {
      id,
      title: str(raw.title) || `布局 ${index + 1}`,
      items,
      links: readLinks(raw.links),
      // 组件库收起状态随布局存档（卡 1）；没存过就留空，读取侧按窗口宽度与侧栏取默认
      ...(raw.library === 'closed' || raw.library === 'open' ? {library: raw.library} : {}),
      savedAt: str(raw.savedAt) || undefined,
    },
    fitted,
    dropped,
    adjusted,
  }
}

/** 参数槽只存可序列化的 JSON；读档时深拷一份，别让存档对象被后续改动牵动。 */
function readParams(raw: unknown): Record<string, unknown> {
  if (!isObj(raw)) return {}
  try {
    return JSON.parse(JSON.stringify(raw)) as Record<string, unknown>
  } catch {
    return {}
  }
}

function readPanel(raw: unknown): PanelInstance | null {
  if (!isObj(raw)) return null
  const id = str(raw.id)
  if (!id) return null
  // 空 type 是**空白容器**（还没放组件），不是坏档：保留 id、params 槽与联动组，之后填组件时 id 不变（WB-030）。
  // 非空的 type 查不到定义是「未注册」（旧档/新版本组件），原样保留，渲染层照旧按坏格处理。
  const type = str(raw.type) || null
  const link = raw.link === 'none' || raw.link === '1' || raw.link === '2' || raw.link === '3' || raw.link === '4' ? raw.link : '1'
  let symbol: SymbolRef | undefined
  if (isObj(raw.symbol) && str(raw.symbol.code)) {
    const s = raw.symbol
    symbol = {code: str(s.code), name: str(s.name) || undefined, type: s.type === 'sector' ? 'sector' : 'stock'}
  }
  const note = readNote(raw.note)
  return {id, type, params: readParams(raw.params), link, symbol, ...(note ? {note} : {})}
}

/** 读出上次的布局并灌进 app；没有存档或存档损坏都回到默认画布。 */
export function hydrate(): void {
  if (typeof localStorage === 'undefined') return
  let raw: string | null
  try {
    raw = localStorage.getItem(STORE_KEY)
  } catch (e) {
    // 读不出来就不知道原档长什么样；这一次索性不自动保存，免得空白画布把原档盖掉
    unreadable = msg(e)
    saveState.set({status: 'error', savedAt: null, error: `读不到本地存档：${unreadable}；为避免覆盖原档，本次不自动保存`})
    showToast(`读不到本地存档（${unreadable}），为免覆盖原档，本次不自动保存`, {tone: 'error', ms: 8000})
    return
  }
  if (!raw) {
    // 第一次运行：铺演示布局（demoLayouts，只用市场级组件与显式标的，不复制本机任何东西），
    // 把默认画布立刻落一次盘，之后才有「已保存」可言
    app.set(s => ({...s, ...demoState()}))
    const s = app.get()
    const savedAt = new Date().toISOString()
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({v: VERSION, rows: Math.max(GRID.rows, ...s.layouts.flatMap(l => l.items.map(it => it.y + it.h))), activeLayout: s.activeLayout, layouts: s.layouts, panels: s.panels, savedAt} satisfies Stored))
      saveState.set({status: 'saved', savedAt, error: null})
    } catch (e) {
      // 写不进去要出声（顶栏的保存失败提示），不是悄悄停在未保存
      saveState.set({status: 'error', savedAt: null, error: `本地存档写不进去：${msg(e)}`})
      showToast(`布局保存失败：${msg(e)}`, {tone: 'error', ms: 8000})
    }
    return
  }
  try {
    const s = JSON.parse(raw) as unknown
    if (!isObj(s) || !Array.isArray(s.layouts) || !s.layouts.length) throw new Error('版本或布局清单不符')
    const version = numOr(s.v, 0)
    // 1 / 2 是旧格式（读到按旧口径换算后立刻回写成 v3），3 是当前格式
    if (version !== 1 && version !== 2 && version !== VERSION) throw new Error(`不认识的存档版本 ${String(s.v)}`)
    const panelsRaw = s.panels
    const retired = isObj(panelsRaw) ? Object.values(panelsRaw).filter(p => isObj(p) && p.type === 'positions').length : 0
    // Preserve original layout and notes before retiring duplicate position panels.
    if (retired && !backup(raw)) pendingBackup = raw
    // 存档缺容器清单：当作坏档，而不是「清空画布」——以前这里会把格子全滤掉还报 saved，
    // 下一次保存就用空画布盖掉原档（骨架审计第 4 条）。
    const hasItems = s.layouts.some(l => isObj(l) && Array.isArray(l.items) && l.items.length > 0)
    if (hasItems && (!isObj(panelsRaw) || !Object.keys(panelsRaw).length)) throw new Error('存档里没有容器清单，格子无从落地')
    // 先读容器清单，读布局时按它滤掉引用不到的格子（WB-039：幽灵格子不能先参与压回一屏）
    const panels: Record<string, PanelInstance> = {}
    if (isObj(panelsRaw)) {
      for (const [id, p] of Object.entries(panelsRaw)) {
        if (isObj(p) && p.type === 'positions') continue
        const parsed = readPanel({...(isObj(p) ? p : {}), id})
        if (parsed) panels[id] = parsed
      }
    }
    const scale = rowScale(s)
    // 卷到几行由档本身决定：v3 不设上限，v1/v2 仍是 24 行硬顶
    const maxRows = version === VERSION ? Number.POSITIVE_INFINITY : GRID.rows
    const read = s.layouts.map((l, i) => readLayout(l, i, scale, panels, maxRows)).filter((x): x is {layout: LayoutDef; fitted: boolean; dropped: GridItem[]; adjusted: number} => !!x)
    const layouts = read.map(x => x.layout)
    if (!layouts.length) throw new Error('没有可用的布局')
    const dropped = read.reduce((n, x) => n + x.dropped.length, 0)
    const adjusted = read.reduce((n, x) => n + x.adjusted, 0)
    // 引用不到容器的格子已在 readLayout 里滤掉（不造一个假容器顶着）；没人引用的容器也不留
    const used = new Set(layouts.flatMap(l => l.items.map(it => it.i)))
    for (const id of Object.keys(panels)) if (!used.has(id)) delete panels[id]
    const activeLayout = str(s.activeLayout)
    app.set(x => ({
      ...x,
      layouts,
      panels,
      activeLayout: layouts.some(l => l.id === activeLayout) ? activeLayout : layouts[0].id,
    }))
    saveState.set({status: 'saved', savedAt: str(s.savedAt) || null, error: null})
    // 合法但一屏放不下的旧档：能放下的照常恢复，放不下的把原档另存一份再出声（WB-032），
    // 不许悄悄把整套换成默认画布——用户看到的是自己的布局没了
    if (dropped > 0 || adjusted > 0) {
      const backed = backup(raw)
      if (!backed) pendingBackup = raw
      const what = dropped > 0
        ? `有 ${dropped} 个容器一屏放不下，已保留其余部分`
        : `有 ${adjusted} 个容器一屏放不下，已缩小或挪位`
      showToast(
        backed ? `${what}；原档另存为 ${BACKUP_KEY}` : `${what}；原档备份失败，备份成功前不会覆盖原档`,
        {tone: 'warn', ms: 10000},
      )
    }
    // 换算 / 压回一屏后的矩形立刻按新格式回写：否则下一次任何改动都会拿内存里的新坐标覆盖，
    // 用户看到的「恢复后位置变了一点」就无从解释
    if (retired) showToast(`位置一览已并入短线情绪、涨跌分布和大盘温度。${pendingBackup ? '原布局备份待完成，暂不覆盖存档' : '原布局和解读已备份'}`, {ms: 10000})
    if (retired || read.some(x => x.fitted) || version !== VERSION) write()
  } catch (e) {
    const why = msg(e)
    if (backup(raw)) {
      // 原档已备份，可以放心用默认画布顶上，并立刻落盘（别让下一次改动去盖一个没备份的档）
      const ok = write()
      saveState.set({
        status: ok ? 'saved' : 'error',
        savedAt: ok ? saveState.get().savedAt : null,
        error: `上次的布局无法恢复：${why}；原数据已备份到 ${BACKUP_KEY}，已载入默认画布`,
      })
      showToast(`上次的布局无法恢复（${why}），原数据已备份，已载入默认画布`, {tone: 'warn', ms: 8000})
    } else {
      // 备份都写不进去：原档一个字节都不动，等备份成功了再说
      pendingBackup = raw
      saveState.set({status: 'error', savedAt: null, error: `上次的布局无法恢复：${why}；原数据还没备份成功，备份成功前不会覆盖原档`})
      showToast(`上次的布局无法恢复，且原数据备份失败；为免覆盖，暂不保存`, {tone: 'error', ms: 8000})
    }
  }
}

let last = {layouts: app.get().layouts, panels: app.get().panels, active: app.get().activeLayout}
let timer: ReturnType<typeof setTimeout> | null = null
let retry: ReturnType<typeof setTimeout> | null = null
let dirty = false
let started = false
/** 自动保存的挂起层数（WB-030 编辑事务）。挂起期间不落盘、也不排定时器：
 *  一次编辑事务里会经过若干「中间态」，600ms 防抖可能在事务没结束时就到点；若照常写，
 *  被取消的中间态就进了 localStorage，刷新后看到的是半成品。所以事务一开始就挂起，
 *  提交/取消时再放行——取消先把内存回到快照，放行后写下去的必然是快照那一份。
 *  挂起期间关窗/切后台也不写（这次编辑等于放弃，原档保持事务之前那一份）。 */
let holds = 0

function write(): boolean {
  // 编辑事务进行中：不落盘。返回 false 但不改 saveState，也不触发重试（放行时会重新排一次）
  if (holds > 0) return false
  if (unreadable) {
    saveState.set({status: 'error', savedAt: saveState.get().savedAt, error: `读不到本地存档：${unreadable}；为避免覆盖原档，本次不保存`})
    return false
  }
  // 原档还没备份成功：先把备份写掉，写不成就继续不覆盖
  if (pendingBackup) {
    if (!backup(pendingBackup)) {
      saveState.set({status: 'error', savedAt: null, error: '原数据还没备份成功，备份成功前不会覆盖原档'})
      return false
    }
    pendingBackup = null
  }
  const s = app.get()
  const savedAt = new Date().toISOString()
  // 只给当前布局盖上本次写入时刻；其他布局保留它们最后一次成功保存的 savedAt
  const layouts = s.layouts.map(l => (l.id === s.activeLayout ? {...l, savedAt} : l))
  // 行数按内容实际行数存（所有布局里最靠下的那格，至少 24）：读取侧据此知道自己有几行要看
  const rows = Math.max(GRID.rows, ...layouts.flatMap(l => l.items.map(it => it.y + it.h)))
  const payload: Stored = {v: VERSION, rows, activeLayout: s.activeLayout, layouts, panels: s.panels, savedAt}
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(payload))
  } catch (e) {
    saveState.set({status: 'error', savedAt: saveState.get().savedAt, error: msg(e)})
    return false
  }
  dirty = false
  saveState.set({status: 'saved', savedAt, error: null})
  return true
}

function schedule(delay = SAVE_DEBOUNCE_MS): void {
  if (holds > 0) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    if (!write() && !retry) {
      // 写失败：内存里的改动保留，过几秒再试；期间再改也只是把重试压后一点
      retry = setTimeout(() => { retry = null; if (dirty) schedule(0) }, RETRY_MS)
    }
  }, delay)
}

/** 挂起自动保存（编辑事务开始）。挂起期间改动照常标 dirty，只是不写盘。 */
export function holdAutoSave(): void {
  holds += 1
  if (holds > 1) return
  if (timer) { clearTimeout(timer); timer = null }
  if (retry) { clearTimeout(retry); retry = null }
}

/** 放行自动保存（编辑事务提交或取消之后）。最后一个挂起层放行时，若有未落盘的改动立刻排一次写入。
 *  取消路径必须先回滚内存状态再调这里，写下去的就是快照那一份。 */
export function releaseAutoSave(): void {
  if (holds === 0) return
  holds -= 1
  if (holds > 0) return
  if (dirty) schedule(0)
}

/** 订阅 app：布局、容器、当前页签任一变化就排一次自动保存。 */
export function startAutoSave(): void {
  if (started) return
  started = true
  app.subscribe(() => {
    const s = app.get()
    if (s.layouts === last.layouts && s.panels === last.panels && s.activeLayout === last.active) return
    last = {layouts: s.layouts, panels: s.panels, active: s.activeLayout}
    dirty = true
    saveState.set({status: 'dirty', savedAt: saveState.get().savedAt, error: null})
    schedule()
  })
  if (typeof window !== 'undefined') {
    // 关窗前把最后 600ms 内的改动落下（localStorage 是同步写，来得及）
    window.addEventListener('beforeunload', () => { if (timer || dirty) write() })
    document.addEventListener('visibilitychange', () => { if (document.hidden && (timer || dirty)) write() })
  }
  if (saveState.get().status === 'loading') saveState.set({status: 'dirty', savedAt: null, error: null})
}

/** 立即落盘（新建/删除布局这类结构性操作之后用，不等 600ms）。 */
export function saveNow(): boolean {
  if (timer) { clearTimeout(timer); timer = null }
  if (retry) { clearTimeout(retry); retry = null }
  return write()
}
