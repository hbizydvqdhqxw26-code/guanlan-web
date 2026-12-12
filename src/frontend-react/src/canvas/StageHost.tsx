import {useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent} from 'react'
import {Minus, Plus, RotateCcw, Save, Square, X} from 'lucide-react'
import GridLayout, {type Layout} from 'react-grid-layout'
import {verticalCompactor} from 'react-grid-layout/core'
import {GRID} from '../core/appState'
import {execute} from '../core/commands'
import {contextTemplates} from '../core/contextTemplates'
import {colWidthFor, GRID_GAP, rowHeightFor, spanForPx} from '../core/gridMetrics'
import {getPanelDef} from '../core/panels'
import {findPanel, stage, undoStage} from '../core/stage'
import {cellsOf} from '../core/stageModel'
import {useStore} from '../core/store'
import {showToast} from '../core/toast'
import {FloatingSurface} from '../ui/FloatingSurface'
import {
  addPointMarker,
  pointFlash,
  pointMarkers,
  pointQueue,
  removePointMarker,
  setStageView,
  shiftPointQueue,
  stageView,
  type PointMarker,
} from '../core/uiState'
import {ComponentMenu} from './ComponentMenu'
import {PanelFrame} from './PanelFrame'
import {PanelMenu} from './PanelMenu'

// 全局「个股 / 板块上下文浮窗」与「指而不挪」的落地。
//
// 浮窗：浮在看盘画布与复盘工作台上方的临时小画布，专职个股 / 板块上下文快查（stock.openContext /
// board.openContext），关掉即走；复盘底稿已迁到「复盘」工作台，不再由浮窗兼职。结构在 core/stage.ts，命令在 commands/stage.ts；
// 这里只画窗口与接手势——拖动标题栏、右下角缩放、最小化、存为布局、关闭。
// 与用户画布的关系：容器 id 带 st_ 前缀、只存在于 stage.panels；关闭整个消失，
// 用户画布的容器、布局、撤销历史一条都不动（FR-06）。
//
// 指而不挪（PointGuide）：panel.point 只把目标闪一圈 + 注文，不滚动、不重排；
// 目标不在视野里时在画布边缘放一个可点的小标，用户点了才滚过去。

const GAP = GRID_GAP
const COLS = GRID.cols
const STAGE_MIN_ROW_HEIGHT = 10
const FLASH_MS = 2000

function canvasRect(): DOMRect | null {
  return document.querySelector('main[aria-label^="画布"]')?.getBoundingClientRect() ?? null
}

function stageRect(): DOMRect | null {
  return document.querySelector('[data-wb-stage]')?.getBoundingClientRect() ?? null
}

/** 量内容区像素：用回调 ref 挂观察器——StageHost 未打开时返回 null，容器 div 是后挂上来的，
 *  effect 式的「挂载时量一次」在那一刻 ref 还是空的，会永远量到 0。 */
function useBoxSize<T extends HTMLElement>() {
  const [size, setSize] = useState({w: 0, h: 0})
  const ro = useRef<ResizeObserver | null>(null)
  const ref = useCallback((el: T | null) => {
    ro.current?.disconnect()
    ro.current = null
    if (!el) return
    const update = (w: number, h: number) => setSize(s => (s.w === Math.round(w) && s.h === Math.round(h) ? s : {w: Math.round(w), h: Math.round(h)}))
    update(el.clientWidth, el.clientHeight)
    const next = new ResizeObserver(([e]) => update(e.contentRect.width, e.contentRect.height))
    next.observe(el)
    ro.current = next
  }, [])
  return {ref, ...size}
}

/** 展台顶栏「＋ 添加组件」弹层：与容器换组件共用 ComponentMenu，选中后追加到当前展台并自动保存上下文模板。 */
function StageAddPopover() {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const pick = (type: string) => {
    setOpen(false)
    void execute('stage.addPanel', {type}).then(r => {
      if (!r.ok) showToast(r.error, {tone: 'error'})
    })
  }

  return (
    <div className="relative flex-none">
      <button
        ref={btn}
        type="button"
        className="ib inline-flex w-auto items-center gap-1 px-1.5 text-[11.5px]"
        aria-label="在展台添加组件"
        aria-haspopup="menu"
        aria-expanded={open}
        title="向当前展台追加一个组件（自动保存上下文模板）"
        onClick={() => setOpen(o => !o)}
      >
        <Plus size={13} />
        <span>添加组件</span>
      </button>
      <FloatingSurface
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={btn}
        placement="bottom-end"
        offsetPx={4}
        className="anim-float rounded-panel border border-field-line bg-float shadow-float"
      >
        <ComponentMenu onPick={pick} />
      </FloatingSurface>
    </div>
  )
}

export function StageHost() {
  const st = useStore(stage, s => s)
  const win = useStore(stageView, s => s)
  const hasCustomTpl = useStore(contextTemplates, m => !!(st?.contextKind && m[st.contextKind]?.length))
  const body = useBoxSize<HTMLDivElement>()
  const frame = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{x: number; y: number} | null>(null)
  const [size, setSize] = useState<{w: number; h: number} | null>(null)
  const [menu, setMenu] = useState<{panelId: string; x: number; y: number} | null>(null)
  const dragRef = useRef<{sx: number; sy: number; ox: number; oy: number} | null>(null)
  const resizeRef = useRef<{sx: number; sy: number; ow: number; oh: number} | null>(null)

  // 首次打开且没记过位置：落在画布区域内侧（不盖左侧组件库与右侧 AI 侧栏）
  const rect = canvasRect()
  const w = size?.w ?? win.w
  const h = size?.h ?? win.h
  const x = pos?.x ?? win.x ?? (rect ? rect.left + Math.max(12, (rect.width - w) / 2) : 80)
  const y = pos?.y ?? win.y ?? (rect ? rect.top + Math.max(12, (rect.height - h) / 2) : 80)

  // 把算出来的位置写回视图状态（getUiState 读同一份；用户拖动后以用户的为准）
  useEffect(() => {
    if (!st || win.x != null || pos) return
    setStageView({x, y})
  }, [st, win.x, pos, x, y])

  // 展台自己的撤销栈（FR-06）：焦点在展台里或指针在展台上时，Ctrl+Z 撤展台，不碰用户画布
  useEffect(() => {
    if (!st) return
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return
      const el = frame.current
      if (!el) return
      const inside = el.contains(document.activeElement) || el.matches(':hover')
      if (!inside) return
      if (undoStage()) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [st])

  // 与画布共用 core/gridMetrics.ts 算式：展台最低行高 10px，并补齐最小格数约束与 RGL 2.x 宽变纠偏
  const rowHeight = rowHeightFor(body.h, GRID.rows, STAGE_MIN_ROW_HEIGHT, GAP)
  const colWidth = colWidthFor(body.w, COLS, GAP)
  const items: Layout = useMemo<Layout>(() => {
    if (!st) return []
    return st.items.map(it => {
      const def = getPanelDef(st.panels[it.i]?.type ?? '')
      return {
        ...it,
        minW: def && colWidth > 0 ? spanForPx(def.minPxW, colWidth, GAP) : 1,
        minH: def ? spanForPx(def.minPxH, rowHeight, GAP) : 1,
      }
    })
  }, [st, colWidth, rowHeight])

  const [, setRglTick] = useState(0)
  useEffect(() => {
    if (body.w <= 0) return
    const raf = requestAnimationFrame(() => setRglTick(t => t + 1))
    return () => cancelAnimationFrame(raf)
  }, [body.w, body.h])

  if (!st) return null

  const onHeaderDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return
    dragRef.current = {sx: e.clientX, sy: e.clientY, ox: x, oy: y}
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onHeaderMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d) return
    setPos({
      x: Math.min(Math.max(4, d.ox + e.clientX - d.sx), Math.max(4, window.innerWidth - 120)),
      y: Math.min(Math.max(4, d.oy + e.clientY - d.sy), Math.max(4, window.innerHeight - 44)),
    })
  }
  const onHeaderUp = () => {
    if (!dragRef.current) return
    dragRef.current = null
    if (pos) setStageView({x: pos.x, y: pos.y})
    setPos(null)
  }

  const onResizeDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    resizeRef.current = {sx: e.clientX, sy: e.clientY, ow: w, oh: h}
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onResizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const r = resizeRef.current
    if (!r) return
    setSize({w: Math.max(320, r.ow + e.clientX - r.sx), h: Math.max(220, r.oh + e.clientY - r.sy)})
  }
  const onResizeUp = () => {
    if (!resizeRef.current) return
    resizeRef.current = null
    if (size) setStageView(size)
    setSize(null)
  }

  const close = async () => {
    const r = await execute('stage.close', {})
    if (!r.ok) showToast(r.error, {tone: 'error'})
  }
  const saveAsLayout = async () => {
    const r = await execute('stage.saveAsLayout', {title: st.title})
    if (r.ok) showToast(`已存为布局「${(r.result as {title?: string})?.title ?? st.title}」，浮窗已关闭`)
    else showToast(r.error, {tone: 'error'})
  }
  const resetTemplate = async () => {
    const r = await execute('stage.resetTemplate', {})
    if (r.ok) showToast('已恢复默认布局模板')
    else showToast(r.error, {tone: 'error'})
  }

  const subtitle = st.contextKind
    ? (hasCustomTpl ? '独立联动 · 已自定义模板（改动自动保存）' : '独立联动 · 可拖缩/换组件/增删并自动保存')
    : (!st.title.startsWith('板块 · ') ? '数据为当前，非当时' : '')

  return (
    <div
      ref={frame}
      data-wb-stage
      role="dialog"
      aria-label={`上下文浮窗 · ${st.title}`}
      className="fixed z-(--z-stage) flex flex-col rounded-panel border border-line bg-float shadow-float"
      style={{left: x, top: y, width: w, height: win.minimized ? 36 : h}}
    >
      <div
        className="flex h-9 flex-none cursor-move items-center gap-2 border-b border-line pr-1 pl-3 select-none"
        onPointerDown={onHeaderDown}
        onPointerMove={onHeaderMove}
        onPointerUp={onHeaderUp}
        onPointerCancel={onHeaderUp}
      >
        <span className="flex-none text-[12.5px] font-semibold">{st.title}</span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-faint">
          {subtitle}
        </span>
        {!win.minimized && <StageAddPopover />}
        {!win.minimized && hasCustomTpl && (
          <button
            type="button"
            className="ib inline-flex w-auto items-center gap-1 px-1.5 text-[11.5px]"
            aria-label="恢复默认模板"
            title="清除当前上下文自定义布局，恢复默认排布"
            onClick={() => void resetTemplate()}
          >
            <RotateCcw size={12} />
            <span>恢复默认</span>
          </button>
        )}
        <button type="button" className="ib" aria-label="最小化浮窗" title={win.minimized ? '还原浮窗' : '最小化浮窗'}
          onClick={() => setStageView({minimized: !win.minimized})}>
          {win.minimized ? <Square size={13} /> : <Minus size={14} />}
        </button>
        <button type="button" className="ib" aria-label="存为布局" title="把浮窗存为布局（新建页签）" onClick={() => void saveAsLayout()}>
          <Save size={13} />
        </button>
        <button type="button" className="ib" aria-label="关闭浮窗" title="关闭浮窗（用户画布不变）" onClick={() => void close()}>
          <X size={14} />
        </button>
      </div>
      {!win.minimized && (
        <>
          <div
            ref={body.ref}
            className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
            onContextMenu={e => {
              if (e.defaultPrevented) return
              if ((e.target as Element | null)?.closest?.('[role="menu"], [role="listbox"], [role="dialog"]:not([data-maximized="true"])')) return
              const cell = (e.target as Element | null)?.closest?.('[data-wb-item]') as HTMLElement | null
              const id = cell?.dataset.wbItem ?? null
              if (!id || !st.panels[id]) return
              e.preventDefault()
              setMenu({panelId: id, x: e.clientX, y: e.clientY})
            }}
          >
            {body.w > 0 && (
              <GridLayout
                key={st.id}
                width={body.w}
                layout={items}
                compactor={verticalCompactor}
                gridConfig={{cols: COLS, rowHeight, margin: [GAP, GAP], containerPadding: [GAP, GAP]}}
                dragConfig={{enabled: true, handle: '.drag-handle', cancel: 'button, input, select, textarea, a', threshold: 3}}
                resizeConfig={{enabled: true, handles: ['se']}}
                onDragStop={l => void commitStageItems(l)}
                onResizeStop={l => void commitStageItems(l)}
              >
                {st.items.map(it => {
                  const p = st.panels[it.i]
                  return (
                    <div key={it.i} data-wb-item={it.i} className="h-full">
                      {p ? <PanelFrame panel={p} inStage /> : <div className="panel p-4 text-faint">缺少容器 {it.i}</div>}
                    </div>
                  )
                })}
              </GridLayout>
            )}
          </div>
          {menu && <PanelMenu panelId={menu.panelId} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
          <div
            role="separator"
            aria-label="缩放展台"
            className="absolute right-0 bottom-0 z-(--z-sticky) h-3.5 w-3.5 cursor-nwse-resize"
            onPointerDown={onResizeDown}
            onPointerMove={onResizeMove}
            onPointerUp={onResizeUp}
            onPointerCancel={onResizeUp}
          >
            <svg viewBox="0 0 14 14" className="h-full w-full text-faint"><path d="M13 5 5 13M13 9l-4 4" stroke="currentColor" strokeWidth="1.2" fill="none" /></svg>
          </div>
        </>
      )}
    </div>
  )
}

/** 展台内拖动/缩放的提交：几何交给库压紧后整份写回展台（进它自己的撤销栈，不进用户操作记录）。
 *  带上每格原有的 type/code/params——stage.update 的 cells 是全集，只给几何会把组件清成空白。 */
async function commitStageItems(layout: Layout): Promise<void> {
  const st = stage.get()
  if (!st) return
  const geom = new Map(layout.map(it => [it.i, it]))
  const unchanged = st.items.every(it => {
    const g = geom.get(it.i)
    return !!g && g.x === it.x && g.y === it.y && g.w === it.w && g.h === it.h
  })
  if (unchanged) return
  const cells = cellsOf(st).map(c => {
    const g = c.i ? geom.get(c.i) : undefined
    return g ? {...c, x: g.x, y: g.y, w: g.w, h: g.h} : c
  })
  const r = await execute('stage.update', {cells})
  if (!r.ok) showToast(r.error, {tone: 'error'})
}

// ---- 指而不挪（《AI展台》FR-01） ----

function elOf(panelId: string): HTMLElement | null {
  const safe = panelId.replace(/["\\]/g, '')
  return document.querySelector<HTMLElement>(`[data-wb-item="${safe}"]`)
}

function panelLabel(panelId: string): string {
  const p = findPanel(panelId)
  const def = getPanelDef(p?.type)
  return def?.title ?? panelId
}

function inView(el: HTMLElement | null, box: DOMRect | null): boolean {
  if (!el || !box) return false
  const r = el.getBoundingClientRect()
  return r.right > box.left + 4 && r.left < box.right - 4 && r.bottom > box.top + 4 && r.top < box.bottom - 4
}

function dirOf(el: HTMLElement | null, box: DOMRect | null): PointMarker['dir'] {
  if (!el || !box) return 'down'
  const r = el.getBoundingClientRect()
  if (r.bottom <= box.top) return 'up'
  if (r.top >= box.bottom) return 'down'
  if (r.right <= box.left) return 'left'
  if (r.left >= box.right) return 'right'
  return 'down'
}

function dropMarkersFor(panelId: string): void {
  pointMarkers.set(list => list.filter(m => m.panelId !== panelId))
}

export function PointGuide() {
  const queue = useStore(pointQueue, s => s)
  const flash = useStore(pointFlash, s => s)
  const markers = useStore(pointMarkers, s => s)
  const timer = useRef<number | null>(null)

  const startFlash = (panelId: string, note?: string) => {
    if (timer.current) window.clearTimeout(timer.current)
    pointFlash.set({panelId, note})
    timer.current = window.setTimeout(() => {
      pointFlash.set(null)
      timer.current = null
    }, FLASH_MS)
  }

  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current)
  }, [])

  // 逐个点亮：同一时间只闪一处；不在视野里的只放边缘小标，不滚动（指而不挪）
  useEffect(() => {
    if (flash) return
    const head = pointQueue.get()[0]
    if (!head) return
    shiftPointQueue()
    const el = elOf(head.panelId)
    const box = stage.get()?.panels[head.panelId] ? stageRect() : canvasRect()
    if (el && box && inView(el, box)) {
      dropMarkersFor(head.panelId)
      startFlash(head.panelId, head.note)
      return
    }
    addPointMarker({panelId: head.panelId, label: panelLabel(head.panelId), note: head.note, dir: dirOf(el, box)})
    // startFlash 只写 store，不参与依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue, flash])

  const clickMarker = (m: PointMarker) => {
    const el = elOf(m.panelId)
    el?.scrollIntoView({block: 'center', inline: 'nearest'})
    removePointMarker(m.id)
    startFlash(m.panelId, m.note)
  }

  return (
    <>
      {markers.map((m, i) => {
        const box = stage.get()?.panels[m.panelId] ? stageRect() : canvasRect()
        if (!box) return null
        const off = 8 + i * 30
        const style =
          m.dir === 'up' ? {left: box.left + off, top: box.top + 6}
            : m.dir === 'down' ? {left: box.left + off, top: box.bottom - 32}
              : m.dir === 'left' ? {left: box.left + 6, top: box.top + 52 + i * 30}
                : {left: box.right - 130, top: box.top + 52 + i * 30}
        return (
          <button
            key={m.id}
            type="button"
            data-wb-point-marker={m.panelId}
            className="fixed z-(--z-stage) flex h-6 max-w-[124px] items-center gap-1 rounded-full border border-line bg-float px-2 text-[11px] text-fg shadow-float"
            style={style}
            title={m.note ? `${m.label}：${m.note}` : `看 ${m.label}`}
            onClick={() => clickMarker(m)}
          >
            <span className="text-accent">{m.dir === 'up' ? '↑' : m.dir === 'down' ? '↓' : m.dir === 'left' ? '←' : '→'}</span>
            <span className="truncate">{m.label}</span>
          </button>
        )
      })}
    </>
  )
}
