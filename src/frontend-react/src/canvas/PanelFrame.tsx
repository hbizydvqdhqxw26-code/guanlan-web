import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react'
import {Maximize2, Minimize2, X} from 'lucide-react'
import {activeLayout, app, panelLink, panelSymbol, type LinkId, type PanelInstance} from '../core/appState'
import {execute, undo} from '../core/commands'
import {PanelBoxContext, type PanelContainerSize} from '../core/panelBox'
import {getPanelDef} from '../core/panels'
import {panelHeading} from '../core/panelHeading'
import {noteLabel, noteTitle, type PanelNote} from '../core/panelNote'
import {stage} from '../core/stage'
import {cellsOf} from '../core/stageModel'
import {useStore} from '../core/store'
import {cleanSymbolName, knownSymbolName, symbolNameStore} from '../core/symbolName'
import {showToast} from '../core/toast'
import {pointFlash, pointer} from '../core/uiState'
import {linkColor} from '../commands/link'
import {PanelBoundary} from './PanelBoundary'
import {ComponentPopover} from './ComponentMenu'
import {FeedScope} from '../core/feed'
import {PanelFeedRefresh, PanelFeedRetry} from './PanelStates'
import {FloatingSurface} from '../ui/FloatingSurface'

// 容器头（规范 v3 §5.3）：不画条状栏，顶部 38px 整条是拖动区；按钮悬停或键盘聚焦时才显示。
// 被 AI 引用画 1px 强调色边框并标「已引用」；获得键盘焦点画 2px 环。
// 标题左侧的彩色圆点是联动组（同花顺式）：1–4 跟随同组标的，「无」= 本容器自己固定。
// 空白容器（卡 1 第 1 行，照复盘版 BlankPanel.vue）：正文「空白容器」+ 一句提示 + 「＋ 添加组件」，
// 底行「联动组 N · 标的 · 编辑布局时可右键换组件、拆分插入、删除」；标题栏只留联动组色点。
// 有组件的容器：标题栏「⇄ 换组件」与空白容器的「＋ 添加组件」、右键菜单共用同一份二级菜单。

const LINK_OPTIONS: {id: LinkId; label: string}[] = [
  {id: '1', label: '联动组 1'},
  {id: '2', label: '联动组 2'},
  {id: '3', label: '联动组 3'},
  {id: '4', label: '联动组 4'},
  {id: 'none', label: '不联动（固定当前标的）'},
]

function LinkMenu({panel}: {panel: PanelInstance}) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])
  const id = panelLink(panel)

  useEffect(() => {
    if (!open) return
    const curIdx = Math.max(0, LINK_OPTIONS.findIndex(o => o.id === id))
    const raf = requestAnimationFrame(() => itemRefs.current[curIdx]?.focus())
    return () => cancelAnimationFrame(raf)
  }, [open, id])

  return (
    <div className="relative flex-none">
      <button
        ref={triggerRef}
        type="button"
        aria-label={`联动组：${id === 'none' ? '不联动' : id}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={id === 'none' ? '不联动：固定显示本容器自己的标的' : `联动组 ${id}：跟随同组标的`}
        onClick={() => setOpen(o => !o)}
        className="grid h-[22px] w-[22px] place-items-center rounded-[6px] hover:bg-hover"
      >
        <i className="size-2 rounded-full" style={{background: linkColor(id)}} />
      </button>
      <FloatingSurface
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={triggerRef}
        placement="bottom-start"
        offsetPx={4}
        role="menu"
        ariaLabel="联动组"
        onKeyDown={e => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
          e.preventDefault()
          const cur = itemRefs.current.findIndex(el => el === document.activeElement)
          const next = e.key === 'ArrowDown'
            ? (cur + 1 + LINK_OPTIONS.length) % LINK_OPTIONS.length
            : (cur - 1 + LINK_OPTIONS.length) % LINK_OPTIONS.length
          itemRefs.current[next]?.focus()
        }}
        className="anim-menu w-[196px] rounded-panel border border-line bg-float p-1 shadow-float"
      >
        {LINK_OPTIONS.map((o, idx) => (
          <button
            key={o.id}
            ref={el => { itemRefs.current[idx] = el }}
            type="button"
            role="menuitemradio"
            aria-checked={o.id === id}
            onClick={() => {
              setOpen(false)
              void execute('panel.setLink', {panelId: panel.id, link: o.id})
              requestAnimationFrame(() => triggerRef.current?.focus())
            }}
            className="flex w-full items-center gap-2 rounded-ctl px-2 py-1.5 text-left text-[12px] hover:bg-hover aria-checked:bg-row-on aria-checked:font-medium"
          >
            <i className="size-2 flex-none rounded-full" style={{background: linkColor(o.id)}} />
            <span className="min-w-0 flex-1 truncate">{o.label}</span>
            {o.id === id && <span className="text-accent">·</span>}
          </button>
        ))}
      </FloatingSurface>
    </div>
  )
}

/** 移除容器：成功留一条带「撤销」的提示（v2.1 §11.2，5 秒，不抢焦点）；
 *  撤销按这次记录精确撤，不靠「最近一步」——中间模型插了别的命令也不会撤错。
 *  容器头的 × 与右键「删除该容器」共用这一条。 */
export async function removePanelWithUndo(panelId: string, title: string) {
  const r = await execute('canvas.removePanel', {panelId})
  if (!r.ok) {
    showToast(r.error, {tone: 'error'})
    return
  }
  showToast(`已移除「${title}」`, {
    action: {
      label: '撤销',
      run: () => {
        void undo(r.seq).then(u => {
          if (!u.ok) showToast(u.error, {tone: 'error'})
        })
      },
    },
  })
}

/** 展台容器的移除（FR-06）：改的是展台自己的 cells，不进用户画布；删掉最后一个就收起展台。 */
export async function removeStagePanel(panelId: string) {
  const st = stage.get()
  if (!st) return
  const cells = cellsOf(st).filter(c => c.i !== panelId)
  const r = cells.length
    ? await execute('stage.update', {cells})
    : await execute('stage.close', {})
  if (!r.ok) showToast(r.error, {tone: 'error'})
}

export function PanelFrame({panel, maximized = false, inStage = false}: {panel: PanelInstance; maximized?: boolean; inStage?: boolean}) {
  const def = getPanelDef(panel.type)
  const stageLinks = useStore(stage, s => (inStage ? s?.links ?? null : null))
  const rawSym = useStore(app, s => panelSymbol(panel, s))
  const cachedSymName = useStore(symbolNameStore, s => (rawSym?.code ? knownSymbolName(rawSym.code, s) : undefined))
  const sym = rawSym
    ? {...rawSym, name: cleanSymbolName(rawSym.name, rawSym.code) ?? cachedSymName}
    : null
  const linkText = useStore(app, s => {
    const id = panelLink(panel)
    if (id === 'none') return '固定不联动'
    const g = inStage ? stageLinks?.[id] : activeLayout(s).links[id]
    const gName = g?.symbol ? (cleanSymbolName(g.symbol.name, g.symbol.code) ?? knownSymbolName(g.symbol.code)) : undefined
    return `${inStage ? '展台联动组' : '联动组'} ${id}${g?.symbol ? ` · ${gName ?? g.symbol.code}` : ''}`
  })
  const peek = useStore(pointer, s => s.peekPanel === panel.id)
  const selected = useStore(pointer, s => s.selectedPanel === panel.id)
  // 指而不挪（FR-01）：展台/画布上被指到的这一格闪一圈，注文跟着显示 ~2s 后自己收
  const flashing = useStore(pointFlash, s => s?.panelId === panel.id)
  const flashNote = useStore(pointFlash, s => (s?.panelId === panel.id ? s.note : undefined))
  const maxBtn = useRef<HTMLButtonElement>(null)
  const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null)
  const [bodyBox, setBodyBox] = useState<PanelContainerSize>({w: 0, h: 0})
  const feeds = useRef(new Map<string, number>())

  useLayoutEffect(() => {
    if (!bodyEl) return
    const update = (w: number, h: number) => {
      const nextW = Math.max(0, Math.floor(w))
      const nextH = Math.max(0, Math.floor(h))
      setBodyBox(prev => (prev.w === nextW && prev.h === nextH ? prev : {w: nextW, h: nextH}))
    }
    update(bodyEl.clientWidth, bodyEl.clientHeight)
    const ro = new ResizeObserver(([entry]) => {
      if (entry) update(entry.contentRect.width, entry.contentRect.height)
    })
    ro.observe(bodyEl)
    return () => ro.disconnect()
  }, [bodyEl])
  const [feedKeys, setFeedKeys] = useState<string[]>([])
  const registerFeed = useCallback((key: string) => {
    const counts = feeds.current
    counts.set(key, (counts.get(key) ?? 0) + 1)
    if (counts.get(key) === 1) setFeedKeys([...counts.keys()])
    return () => {
      const count = (counts.get(key) ?? 1) - 1
      if (count) counts.set(key, count)
      else { counts.delete(key); setFeedKeys([...counts.keys()]) }
    }
  }, [])

  // 放大后焦点进整窗：落在「返回」上，关闭时由 core/maximize 把焦点还给这颗按钮
  useEffect(() => {
    if (maximized) maxBtn.current?.focus()
  }, [maximized])

  if (!def) return <div className="panel p-4 text-faint">未注册的组件：{panel.type}</div>
  const {View, HeaderTools} = def
  const blank = !panel.type
  // 标题挂不挂标的由组件在 PanelDef 里声明（R-WB-116）：全市场统计/板块类声明 headerSymbol:false，默认挂。
  // 口径收在 core/panelHeading（R-WB-179/R-WB-188）：引用侧（搜索列表、chip、冻结的 ChatRef.title）调同一个函数，
  // 否则引用会把联动组标的挂到不依赖它的组件上。
  const heading = panelHeading(def, sym, blank)
  const showSym = heading?.symbol ?? null

  return (
    <FeedScope.Provider value={registerFeed}>
    <section
      className="panel @container/panel"
      tabIndex={0}
      role={maximized ? 'dialog' : undefined}
      aria-modal={maximized ? true : undefined}
      aria-label={def.title} data-panel={def.title} data-id={panel.id}
      data-maximized={maximized ? 'true' : undefined}
      data-flash={flashing ? 'true' : undefined}
      data-peek={peek}
      data-sel={selected}
      onPointerEnter={() => pointer.set(s => ({...s, hoverPanel: panel.id}))}
      onPointerLeave={() => pointer.set(s => (s.hoverPanel === panel.id ? {...s, hoverPanel: null} : s))}
    >
      <header className={`${maximized ? '' : 'drag-handle '}flex h-[38px] flex-none items-center justify-between gap-2 pr-2.5 pl-3.5`}>
        <div className="flex min-w-0 items-baseline gap-2 whitespace-nowrap">
          <span className="self-center"><LinkMenu panel={panel} /></span>
          {!blank && <span className="flex-none text-[13px] font-semibold">{heading?.title}</span>}
          {/* 名称先截断，代码后截断就成「宁德时代 s…」了（WB-007 / v2.1 §7）：
              代码整段不缩、要么完整显示要么整段不显示；窄到放不下代码时整段隐藏。 */}
          {showSym?.name && <span className="min-w-0 truncate text-muted">{showSym.name}</span>}
          {showSym && <span className="num flex-none text-[11px] text-faint @max-[260px]/panel:hidden">{showSym.code}</span>}
        </div>
        <div className="tools flex flex-none items-center gap-1">
          <PanelFeedRefresh feedKeys={feedKeys} title={def.title} />
          {/* 组件自有的小开关（R-WB-057：日K 拖动平移），放在通用按钮之前 */}
          {HeaderTools && <HeaderTools panel={panel} />}
          {!blank && <ComponentPopover panelId={panel.id} kind="swap" />}
          {!inStage && (!blank || maximized) && (maximized ? (
            <button
              ref={maxBtn}
              type="button"
              className="ib inline-flex w-auto items-center gap-1 px-2"
              aria-label="还原"
              title="返回画布（Esc）"
              onClick={() => void execute('panel.restore')}
            >
              <Minimize2 size={14} />
              <span className="text-[12px]">返回</span>
            </button>
          ) : (
            <button
              ref={maxBtn}
              type="button"
              className="ib"
              aria-label={"放大"+def.title}
              title="放大到整窗"
              onClick={() => void execute('panel.maximize', {panelId: panel.id})}
            >
              <Maximize2 size={14} />
            </button>
          ))}
          <button
            type="button"
            className="ib"
            aria-label={inStage ? '从展台移除容器' : '移除容器'}
            title={inStage ? '从展台移除（不影响用户画布）' : '移除容器（可撤销）'}
            onClick={() => void (inStage ? removeStagePanel(panel.id) : removePanelWithUndo(panel.id, def.title))}
          >
            <X size={14} />
          </button>
        </div>
      </header>
      <PanelFeedRetry feedKeys={feedKeys} />
      {panel.note && !blank && <NoteRow panelId={panel.id} note={panel.note} />}
      {/* 注文跟着闪一圈一起出现（FR-01）：不挡操作（pointer-events-none），2s 后由 PointGuide 收掉 */}
      {flashing && flashNote && (
        <div className="pointer-events-none absolute inset-x-2 bottom-2 z-(--z-chart-hud) truncate rounded-ctl bg-float px-2 py-1 text-[11.5px] text-fg shadow-float ring-1 ring-line">
          {flashNote}
        </div>
      )}
      {/* 容器头在边界外：这一格内容坏了也还能拖动、换联动组、移除（WB-020）；唯一正文 RO 向下透传 PanelBoxContext */}
      <div ref={setBodyEl} className="flex min-h-0 flex-1 flex-col">
        <PanelBoxContext.Provider value={bodyBox}>
        {blank ? (
          // 卡 1：内容靠上（余高留底部，用户自己调格子高度），底行永远贴底（复盘版 BlankPanel.vue）
          <div className="flex min-h-0 flex-1 flex-col items-start gap-1.5 overflow-hidden px-3.5 pt-1 pb-2">
            <p className="text-[13px] font-medium">空白容器</p>
            <p className="text-[12px] leading-relaxed text-muted">从左侧组件库拖进来，或在这里选一个组件</p>
            <div className="pt-0.5"><ComponentPopover panelId={panel.id} kind="add" /></div>
            <p className="mt-auto w-full truncate text-[11px] text-faint" title={`${linkText} · 编辑布局时可右键换组件、拆分插入、删除`}>
              {linkText} · 编辑布局时可右键换组件、拆分插入、删除
            </p>
          </div>
        ) : (
          <PanelBoundary panelId={panel.id} title={def.title}>
            <View panel={panel} maximized={maximized} />
          </PanelBoundary>
        )}
        </PanelBoxContext.Provider>
      </div>
    </section>
    </FeedScope.Provider>
  )
}

/** 解读槽（core/panelNote.ts）：标题下一两行，所有组件都有。模型写的与用户写的用标签区分（不靠颜色单独区分）；
 *  全文、依据时点、写下时刻进 title；清除走 panel.setNote（可撤销）。 */
function NoteRow({panelId, note}: {panelId: string; note: PanelNote}) {
  const ai = note.by === 'ai'
  return (
    <div className="flex flex-none items-start gap-1.5 border-b border-inner px-2.5 pb-1.5 text-[11.5px] leading-[1.45]" title={noteTitle(note)}>
      <span className={`mt-px flex-none rounded px-1 text-[10.5px] leading-[16px] ${ai ? 'bg-link-bg text-link' : 'bg-inner text-muted'}`}>
        {noteLabel(note)}
      </span>
      <p className="line-clamp-2 min-w-0 flex-1 text-muted">{note.text}</p>
      <button
        type="button"
        className="ib size-[18px] flex-none"
        aria-label="清除解读"
        title="清除解读（可撤销）"
        onClick={() => void execute('panel.setNote', {panelId, text: null})}
      >
        <X size={12} />
      </button>
    </div>
  )
}
