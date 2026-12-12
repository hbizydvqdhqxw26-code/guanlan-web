import {useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode} from 'react'
import GridLayout, {type Layout, type LayoutItem} from 'react-grid-layout'
import {verticalCompactor} from 'react-grid-layout/core'
import {activeLayout, app, GRID, type GridItem, type PanelInstance} from '../core/appState'
import {execute} from '../core/commands'
import {libDrag, markDropped} from '../core/drag'
import {colWidthFor, contentHeightPx, GRID_GAP, rowHeightFor, spanForPx} from '../core/gridMetrics'
import {maximize} from '../core/maximize'
import {getPanelDef} from '../core/panels'
import {showToast} from '../core/toast'
import {useStore} from '../core/store'
import {PanelFrame} from './PanelFrame'
import {PanelMenu} from './PanelMenu'
import {addBlank, dropOnCanvas, fillInto} from './fill'
import {cellFromPoint} from './dropTarget'
import {openLayoutCenter} from './LayoutCenter'
import {canEditLayout} from '../core/mode'

// 画布：横向固定 12 列；纵向 24 行是**初始可视高**，容器落得更低时画布向下长、可以滚（R-WB-168）。
// 网格语义（R-WB-212，2026-11-10）：全部交给库的纵向压紧（verticalCompactor）——
// 每个容器都升到撞上别人为止，拖到下方空地松手会被吸回第一个放得下的位置，洞口不再保留。
// 拖拽与缩放走同一档压缩，松手即压紧，没有「拖到哪就停在哪」的特判；撞上邻居时库把邻居推开，
// 库的压缩自己保证不重叠，原来 push.ts 那层连锁让路随之删除（用户原话「先全盘接受」）。
// 行高仍按「24 行铺满可视区」算，所以内容不到 24 行时画布观感与以前一致；多出来的行只能靠滚动看到。
// 滚动容器就是 <main>：滚轮/滚动条都在它身上，横向不滚（列宽固定 12）。
// 拖动、缩放结束后经 canvas.setLayout 提交，进操作记录、可撤销；不在回调里直接改状态。
// 从组件库拖进来的落点也在这里判断（卡 1）：落在有 data-wb-item 的格子上就填/换那一格；
// 落在画布空处在鼠标处新建一个容器（落位由命令接在内容最低处、再由库压紧算）。

const COLS = GRID.cols
const ROWS = GRID.rows
const GAP = GRID_GAP
const CANVAS_MIN_ROW_HEIGHT = 39
// 缩放时画布底部临时多留几行可滚空间：24 行正好铺满视口时，最下面容器的缩放角落在屏幕底边，
// 指针没有往下走的空间，只能先新建一个容器撑出滚动区才拉得动底边。手势一开始就补上留白，
// 指针贴近上下边缘再跟着滚；结束收回，不留常驻滚动条。
const RESIZE_SLACK_ROWS = 8
// 库导出的命名压缩器（= getCompactor('vertical', false, false)）：直接用库的实例，不再经 getCompactor 包一层，
// 也就没有「我们记住的参数」与画布实际行为对不上的余地。
const COMPACTOR = verticalCompactor

function useBoxSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({w: 0, h: 0})
  // 首帧同步量一次，不等 ResizeObserver 首次回调（后台或未绘制的窗口里它会迟迟不来，画布就一直空着）
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = (width: number, height: number) =>
      setSize(s => (s.w === Math.round(width) && s.h === Math.round(height) ? s : {w: Math.round(width), h: Math.round(height)}))
    update(el.clientWidth, el.clientHeight)
    const ro = new ResizeObserver(([e]) => update(e.contentRect.width, e.contentRect.height))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return {ref, ...size}
}

const same = (a: readonly GridItem[], b: readonly LayoutItem[]) =>
  a.length === b.length && a.every(x => {
    const y = b.find(it => it.i === x.i)
    return !!y && y.x === x.x && y.y === x.y && y.w === x.w && y.h === x.h
  })

export function Canvas() {
  const layout = useStore(app, s => activeLayout(s))
  const panels = useStore(app, s => s.panels)
  const maxId = useStore(maximize, s => s.panelId)
  const {ref, w, h} = useBoxSize<HTMLDivElement>()
  const rowHeight = rowHeightFor(h, ROWS, CANVAS_MIN_ROW_HEIGHT, GAP)
  // 这套布局实际占的行数：至少 24（初始可视高），有容器落到更低就向下长
  const rowCount = useMemo(() => layout.items.reduce<number>((m, it) => Math.max(m, it.y + it.h), ROWS), [layout.items])
  // 缩放中最下面那格的底边常常正好压在视口下沿：临时多留几行，指针才有地方继续往下走
  const [resizing, setResizing] = useState(false)
  const resizingRef = useRef(false)
  resizingRef.current = resizing
  const slackRows = resizing && layout.items.length ? RESIZE_SLACK_ROWS : 0
  /** 网格本体的高（RGL 的容器高同一算式：上下各 8px 内边距 + rows 行 + rows−1 条 8px 间距） */
  const gridH = contentHeightPx(rowCount, rowHeight, GAP)
  /** 缩放时补在网格下面的可滚留白 */
  const slackH = slackRows * (rowHeight + GAP)
  /** 画布可滚总高（网格 + 留白）：松手落点按它判「画布内/外」 */
  const contentH = gridH + slackH
  // 列宽随窗口变；缩放下限按像素折算成格数，小窗和大窗的最小值才对得上（自定）
  const colWidth = colWidthFor(w, COLS, GAP)

  const items: Layout = useMemo(() => {
    return layout.items.map(it => {
      const def = getPanelDef(panels[it.i]?.type ?? '')
      return {...it, minW: def ? spanForPx(def.minPxW, colWidth, GAP) : 1, minH: def ? spanForPx(def.minPxH, rowHeight, GAP) : 1}
    })
  }, [layout.items, panels, colWidth, rowHeight])

  // 手势取消：拖/缩进行中按 Esc 回到手势前的矩形，且不提交（WB-019，WB-030 的第一个消费者）
  const [resetKey, setResetKey] = useState(0)
  const cancelRef = useRef(false)

  // 按像素跟手（WB-031）：RGL 手势中其实按像素累积位置（内部 dragPositionRef/resizePositionRef），
  // 但它的条目是 memo 的、只有 x/y/w/h 这些格数变了才重渲染，所以画面上看起来是按格跳。
  // 这里在手势中每帧换一次那一格的外层元素身份、逼它重渲染，位置就按像素走；
  // 别的格子用缓存里的同一个元素，不跟着重渲染（见下面 cell()）。
  const [, setTick] = useState(0)
  const resizeEpochRef = useRef(0)
  const activeRef = useRef<string | null>(null)
  const rafRef = useRef(0)

  // 画布宽度变了以后，RGL 2.x 的第一次重渲染还用上一帧的列宽算条目像素位置（宽度进了它的内部
  // 引用，晚一帧才更新）：关 AI 侧栏/收导航时最后一列会探出画布右侧 100 多像素，直到下一次
  // 尺寸变化才自己弹回（回放 C12 实测 136px）。这里补一次同宽重渲染，并递增 resizeEpochRef
  // 刷新外层 wrapper（不重建内层 <PanelFrame>），确保 RGL memo 化的 GridItem 立即重算像素宽/位。
  useEffect(() => {
    if (w <= 0) return
    const id = requestAnimationFrame(() => {
      resizeEpochRef.current += 1
      setTick(t => t + 1)
    })
    return () => cancelAnimationFrame(id)
  }, [w, h])

  // 新加的容器落在可视区外（画布向下长了）时，把画布滚到它那儿（R-WB-168）。
  // 只认「这次多出来的 id」：拖动/缩放改的是几何，不滚，免得手一松画布自己跑；
  // 切布局（页签）时整份 id 都换掉了，那不是「新加」，也不滚。
  const prevIds = useRef<Set<string>>(new Set(layout.items.map(it => it.i)))
  const layoutKey = useRef(layout.id)
  useEffect(() => {
    const el = ref.current
    const ids = new Set(layout.items.map(it => it.i))
    const switched = layoutKey.current !== layout.id
    layoutKey.current = layout.id
    const added = switched ? undefined : layout.items.find(it => !prevIds.current.has(it.i))
    prevIds.current = ids
    if (!el || !added) return
    const top = GAP + added.y * (rowHeight + GAP)
    const bottom = top + added.h * (rowHeight + GAP) - GAP
    // 等这一帧的网格高度落定再滚：效果跑在提交之后、浏览器还没把新高度算进 scrollHeight，
    // 当场写 scrollTop 会被夹到旧的最大值，新容器仍在可视区外。
    const raf = requestAnimationFrame(() => {
      if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight + GAP
      else if (top < el.scrollTop) el.scrollTop = Math.max(0, top - GAP)
    })
    return () => cancelAnimationFrame(raf)
  }, [layout.items, rowHeight])

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null
      if (!t?.closest('.drag-handle, .react-resizable-handle')) return
      activeRef.current = (t.closest('.react-grid-item') as HTMLElement | null)?.dataset.wbItem ?? null
    }
    const onMove = (e: PointerEvent) => {
      // 缩放时指针贴近画布上下边缘就跟着滚：底部留白 + 跟手滚动，最下面那格才能一直往下拉
      const el = ref.current
      if (el && resizingRef.current) {
        const box = el.getBoundingClientRect()
        const edge = 56
        const max = Math.max(0, el.scrollHeight - el.clientHeight)
        if (e.clientY > box.bottom - edge) {
          el.scrollTop = Math.min(max, el.scrollTop + Math.max(4, Math.ceil((e.clientY - (box.bottom - edge)) / 3)))
        } else if (e.clientY < box.top + edge) {
          el.scrollTop = Math.max(0, el.scrollTop - Math.max(4, Math.ceil(((box.top + edge) - e.clientY) / 3)))
        }
      }
      if (!activeRef.current || rafRef.current) return
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0
        if (activeRef.current) setTick(t => t + 1)
      })
    }
    const end = () => {
      activeRef.current = null
      if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0 }
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointermove', onMove, {passive: true})
    window.addEventListener('pointerup', end, true)
    window.addEventListener('pointercancel', end, true)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', end, true)
      window.removeEventListener('pointercancel', end, true)
      end()
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || cancelRef.current) return
      if (!document.querySelector('.react-draggable-dragging, .react-grid-item.resizing')) return
      e.preventDefault()
      e.stopPropagation()
      cancelRef.current = true
      // 让手势库自己收手：它听的是 document 上的 up 事件
      document.dispatchEvent(new PointerEvent('pointerup', {bubbles: true}))
      document.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}))
      // 万一没接住（不同版本的 up 事件行为不一），直接重挂网格，位置回到状态里的矩形
      window.setTimeout(() => {
        if (document.querySelector('.react-draggable-dragging, .react-grid-item.resizing')) {
          cancelRef.current = false
          setResetKey(k => k + 1)
        }
      }, 120)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const commit = (next: Layout) => {
    if (cancelRef.current) {
      // 手势进行中按了 Esc：这次不算一步操作，不提交命令；把网格重挂一次，
      // 位置回到状态里（手势前）的矩形（v2.1 §12「Esc 取消当前一次拖动/缩放」）
      cancelRef.current = false
      setResetKey(k => k + 1)
      return
    }
    // 库交回来的是压紧后的整份布局：拖/缩的那张与让别人让路后的结果都在里面，原样提交。
    // 重叠由库的压缩保证；万一有，canvas.setLayout 的矩形校验会整份拒掉（画布不动，用户看得到提示）。
    const clean = next.map(it => ({i: it.i, x: it.x, y: it.y, w: it.w, h: it.h}))
    if (!same(layout.items, clean)) void execute('canvas.setLayout', {items: clean})
  }

  // 松手后的落点判定（R-WB-122 追加）：拖到画布外就原地不动并说一句，不静默吞掉；
  // 其余情况把库压紧后的布局整份提交。互换不再由拖动触发，右键菜单的「与其它容器互换」（canvas.swap 命令）保留。
  const onDragStop = (l: Layout, oldItem: LayoutItem | null, newItem: LayoutItem | null, _ph: LayoutItem | null, ev: Event) => {
    const id = newItem?.i ?? oldItem?.i ?? null
    const box = ref.current?.getBoundingClientRect()
    const {clientX, clientY} = (ev ?? {}) as MouseEvent
    if (!id || !box) return commit(l)
    if (cancelRef.current) return commit(l)
    // 画布可以滚：指针是视口坐标，网格是内容坐标，差一个 scrollTop
    const cell = cellFromPoint(clientX, clientY, {left: box.left, top: box.top - (ref.current?.scrollTop ?? 0), width: box.width, height: contentH},
      {cols: COLS, rows: rowCount, gap: GAP, padding: GAP, colWidth, rowHeight})
    if (!cell) {
      setResetKey(k => k + 1)
      showToast('拖到画布外面了：容器留在原位', {tone: 'warn'})
      return
    }
    commit(l)
  }

  // 一格的元素缓存：容器没换就复用同一个元素，GridItem 的 memo 因此跳过它；
  // 手势中的那一格每帧给一个新元素，逼它重渲染（重渲染时 RGL 才去读按像素累积的位置）。
  // 放大（WB-PORT-10）只给这一格加 wb-max-item：同一个 .react-grid-item 原地 fixed 成整窗
  // （base.css），DOM/图表实例不搬家；其余格加 inert/aria-hidden，遮罩与 Esc 由 MaximizeHost 管。
  const cache = useRef(new Map<string, {
    p: PanelInstance | undefined
    max: boolean
    dim: boolean
    cw: number
    ch: number
    epoch: number
    el: ReactNode
    outer: ReactNode
  }>())
  const wrapCell = (id: string, max: boolean, dim: boolean, el: ReactNode) => (
    <div
      key={id}
      data-wb-item={id}
      className={max ? 'wb-max-item' : undefined}
      inert={dim || undefined}
      aria-hidden={dim || undefined}
    >
      {el}
    </div>
  )
  const cell = (it: GridItem, ps: Record<string, PanelInstance>, activeId: string | null) => {
    const p = ps[it.i]
    const max = maxId === it.i
    const dim = !!maxId && !max
    const epoch = resizeEpochRef.current
    let e = cache.current.get(it.i)
    if (!e || e.p !== p || e.max !== max || e.dim !== dim) {
      const el = p ? <PanelFrame panel={p} maximized={max} /> : <div className="panel p-4 text-faint">缺少容器 {it.i}</div>
      e = {p, max, dim, cw: w, ch: h, epoch, el, outer: wrapCell(it.i, max, dim, el)}
      cache.current.set(it.i, e)
    } else if (e.cw !== w || e.ch !== h || e.epoch !== epoch) {
      // 仅刷新外层 div 让 RGL 2.x 的 memo GridItem 重算像素位置/宽度，内层 <PanelFrame> 原地复用不卸载。
      e.cw = w
      e.ch = h
      e.epoch = epoch
      e.outer = wrapCell(it.i, max, dim, e.el)
    }
    if (it.i === activeId) {
      return wrapCell(it.i, max, dim, e.el)
    }
    return e.outer
  }

  const [menu, setMenu] = useState<{panelId: string; x: number; y: number} | null>(null)
  const cellAt = (t: EventTarget | null): string | null => {
    const cell = (t as Element | null)?.closest?.('[data-wb-item]') as HTMLElement | null
    return cell?.dataset.wbItem ?? null
  }

  // 组件库拖进来（复盘版 Workbench.vue:141-155）：落在某一格上就填/换那一格；
  // 落在画布空处就在鼠标处新建 4×8（压到别人由命令挪到第一个空位），再填进去。
  const onDragOver = (e: DragEvent) => {
    if (!libDrag.get().type) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }
  const onDrop = (e: DragEvent) => {
    const type = libDrag.get().type
    if (!type) return
    e.preventDefault()
    const id = cellAt(e.target)
    if (id) {
      markDropped()
      void fillInto(id, type)
      return
    }
    if (!canEditLayout()) {
      showToast('先点「编辑布局」添加容器，再把组件拖进去', {tone: 'warn'})
      return
    }
    // 拖到空处新建容器（R-WB-212）：落点不按光标算——命令把它接在内容最低处，由库压紧落位
    markDropped()
    void dropOnCanvas(type)
  }

  return (
    <main
      ref={ref}
      className="relative min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto"
      aria-label={`画布 · ${layout.title}`}
      tabIndex={-1}
      // 拖动时锁住网格高度用（base.css）：滚动范围只跟已提交的行数走，不被拖到下面的容器临时撑大
      style={{'--wb-canvas-h': `${gridH}px`} as CSSProperties}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onPointerDown={e => { const id = cellAt(e.target); if (id) void execute('panel.select', {panelId: id}) }}
      onContextMenu={e => {
        if (e.defaultPrevented) return
        if ((e.target as Element | null)?.closest?.('[role="menu"], [role="listbox"], [role="dialog"]:not([data-maximized="true"])')) return
        // 右键短菜单（卡 1 第 8 行）：任何容器都开（空白容器的第一项叫「添加组件」）
        const id = cellAt(e.target)
        if (!id || !app.get().panels[id]) return
        e.preventDefault()
        setMenu({panelId: id, x: e.clientX, y: e.clientY})
      }}
    >
      {w > 0 && (
        <GridLayout
          key={`${layout.id}:${resetKey}`}
          width={w}
          layout={items}
          compactor={COMPACTOR}
          gridConfig={{cols: COLS, rowHeight, margin: [GAP, GAP], containerPadding: [GAP, GAP]}}
          dragConfig={{enabled: true, handle: '.drag-handle', cancel: 'button, input, select, textarea, a', threshold: 3}}
          resizeConfig={{enabled: true, handles: ['se']}}
          onDragStop={onDragStop}
          onResizeStart={() => setResizing(true)}
          onResizeStop={l => { setResizing(false); commit(l) }}
        >
          {layout.items.map(it => cell(it, panels, activeRef.current))}
        </GridLayout>
      )}
      {/* 缩放留白：撑出可滚空间，让最下面那一格的底边还能继续往下拉（手势结束即移除） */}
      {slackH > 0 && <div aria-hidden className="pointer-events-none" style={{height: slackH}} />}
      {layout.items.length === 0 && <EmptyCanvas />}
      {menu && <PanelMenu panelId={menu.panelId} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </main>
  )
}

/** 空白画布（卡 1 第 9 行，照复盘版 Workbench.vue:925-933）：「空白画布」+ 一句说明，
 *  「＋ 新建容器」和「选布局模板」两个按钮；后者打开布局中心的「预制布局」页
 *  （两个带组件的文字模板按用户 11-07 原话取消，换成 15 个等分空格）。 */
function EmptyCanvas() {
  return (
    <div className="absolute inset-0 grid place-items-center">
      <div className="flex max-w-[400px] flex-col items-center gap-2.5 text-center">
        <p className="text-[13px] font-medium">空白画布</p>
        <p className="text-muted">先在编辑布局里添加容器，再把组件放进容器；容器可单独拖动和缩放。</p>
        <div className="mt-1 flex items-center gap-2">
          {canEditLayout() ? (
            <button type="button" className="btn btn-pri" onClick={() => void addBlank()}>＋ 新建容器</button>
          ) : (
            <button type="button" className="btn btn-pri" onClick={() => openLayoutCenter('custom')}>编辑布局</button>
          )}
          <button type="button" className="btn" onClick={() => openLayoutCenter('prefab')}>选布局模板</button>
        </div>
      </div>
    </div>
  )
}
