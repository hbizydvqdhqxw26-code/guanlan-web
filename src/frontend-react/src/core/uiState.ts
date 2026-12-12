
import {createStore} from './store'

// 界面状态（规范 v3 §1 第 3 条）：模型「看屏幕」的主要方式，比截图准、省 token。

/** 不进命令表的瞬时界面状态：指针停在哪个容器、当前选中的容器。
 *  点选组件填哪一格不由它决定（复盘版：数组里第一个空白容器，见 core/library.ts firstBlank）。 */
export const pointer = createStore<{hoverPanel: string | null; peekPanel: string | null; selectedPanel: string | null}>(
  {hoverPanel: null, peekPanel: null, selectedPanel: null},
)

/** 选中画布上一格（空值 = 取消选中）。界面动作也走一条命令，模型调同一份。 */
export function selectPanel(id: string | null): void {
  pointer.set(s => (s.selectedPanel === id ? s : {...s, selectedPanel: id}))
}

/** 表格行标记（FR-06，WB-CHART-ANNOTATION）：独立于联动选中的视图状态，按（归一后的）代码匹配。
 *  不存档、不进布局；换掉这张表的标记就被下一轮 markRows 整份替换。 */
export interface RowMarkState {codes: string[]; note?: string; at: string}
export const rowMarks = createStore<Record<string, RowMarkState>>({})

export function markRowsOf(panelId: string): RowMarkState | null {
  return rowMarks.get()[panelId] ?? null
}

export function setRowMarks(panelId: string, next: RowMarkState | null): void {
  rowMarks.set(s => {
    const copy = {...s}
    if (next) copy[panelId] = next
    else delete copy[panelId]
    return copy
  })
}

/** 标记行的呈现：首格左边一条强调色竖条（inset 阴影不占布局），与联动选中的整行底色各说各话。
 *  四个表格视图共用这一处，别各画各的。 */
export const ROW_MARK_CLASS = '[&>td:first-child]:shadow-[inset_2px_0_0_var(--color-accent)]'

/** 光标同步（FR-07）：视图状态，不存档、不进撤销。`time` 只作用分时类、`day` 只作用日K，
 *  不跨周期换算；用户移动鼠标即退出（各视图自己清）。`nonce` 让同一时刻再调一次也能触发重放。 */
export interface CursorSyncState {time: string | null; day: string | null; nonce: number}
export const cursorSync = createStore<CursorSyncState>({time: null, day: null, nonce: 0})

export function setCursorSync(next: {time?: string | null; day?: string | null}): void {
  cursorSync.set(s => ({
    time: next.time !== undefined ? next.time : s.time,
    day: next.day !== undefined ? next.day : s.day,
    nonce: s.nonce + 1,
  }))
}

export function clearCursorSync(): void {
  const s = cursorSync.get()
  if (s.time == null && s.day == null) return
  cursorSync.set({time: null, day: null, nonce: s.nonce + 1})
}

/** 图表的可见窗口（FR-05 快照口径）：DayKView 把 dataZoom 的 start/end 写进来，
 *  dayk 的 getSnapshot 据此导出「当前可见窗口」以及其上的指标值；不存档、不进撤销。 */
export interface ChartViewState {start: number; end: number}
export const chartView = createStore<Record<string, ChartViewState>>({})

export function setChartView(panelId: string, view: ChartViewState | null): void {
  chartView.set(s => {
    const prev = s[panelId]
    if (!view) {
      if (!prev) return s
      const next = {...s}
      delete next[panelId]
      return next
    }
    if (prev && prev.start === view.start && prev.end === view.end) return s
    return {...s, [panelId]: view}
  })
}

export function chartViewOf(panelId: string): ChartViewState | null {
  return chartView.get()[panelId] ?? null
}

/** 展台窗口（FR-04）：位置/大小/最小化纳入 store 快照（getUiState 读给模型），
 *  随本机视图状态持久化；x/y 为 null 时由 StageHost 按画布位置自动落。 */
export interface StageWindowState {x: number | null; y: number | null; w: number; h: number; minimized: boolean}
const STAGE_VIEW_KEY = 'wb.stageView.v1'

function readStageWindow(): StageWindowState {
  const fallback: StageWindowState = {x: null, y: null, w: 720, h: 520, minimized: false}
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STAGE_VIEW_KEY)
    const d = raw ? (JSON.parse(raw) as Partial<StageWindowState>) : null
    if (!d) return fallback
    const n = (v: unknown, dv: number | null) => (typeof v === 'number' && Number.isFinite(v) ? v : dv)
    return {
      x: n(d.x, null),
      y: n(d.y, null),
      w: Math.max(320, n(d.w, 720) ?? 720),
      h: Math.max(220, n(d.h, 520) ?? 520),
      minimized: d.minimized === true,
    }
  } catch {
    return fallback
  }
}

export const stageView = createStore<StageWindowState>(readStageWindow())

export function setStageView(patch: Partial<StageWindowState>): void {
  stageView.set(s => {
    const next = {...s, ...patch}
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STAGE_VIEW_KEY, JSON.stringify(next))
    } catch {
      // 存不下不影响窗口本身
    }
    return next
  })
}

/** 指而不挪（《AI展台》FR-01）：排队逐个点亮，同一时间只亮一处；出视野的目标记成边缘小标。 */
export interface PointRequest {panelId: string; note?: string}
export interface PointMarker {id: number; panelId: string; label: string; note?: string; dir: 'up' | 'down' | 'left' | 'right'}

export const pointQueue = createStore<PointRequest[]>([])
export const pointFlash = createStore<PointRequest | null>(null)
export const pointMarkers = createStore<PointMarker[]>([])

let pointSeq = 0

export function enqueuePoint(panelId: string, note?: string): void {
  pointQueue.set(q => [...q, {panelId, note}])
}

export function shiftPointQueue(): PointRequest | null {
  const q = pointQueue.get()
  if (!q.length) return null
  pointQueue.set(q.slice(1))
  return q[0] ?? null
}

export function addPointMarker(m: Omit<PointMarker, 'id'>): void {
  pointSeq += 1
  const id = pointSeq
  pointMarkers.set(list => [...list, {...m, id}])
}

export function removePointMarker(id: number): void {
  pointMarkers.set(list => list.filter(m => m.id !== id))
}
