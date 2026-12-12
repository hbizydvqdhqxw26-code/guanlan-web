import {cn} from '../lib/cn'
import {showToast} from '../core/toast'
import {FilePlus} from 'lucide-react'
import {useEffect} from 'react'
import {useLayoutEffect, useRef, useState} from 'react'
import {type LayoutDef} from '../core/appState'
import {execute, undo} from '../core/commands'
import {IDLE_ARM, inApproachBand, inXBand, nextArm, rearmOnSwitch, xClickAction, type ArmState} from './tabX'
import {FloatingSurface} from '../ui/FloatingSurface'
import {X} from 'lucide-react'
export function LayoutTabs({layouts, active}: {layouts: LayoutDef[]; active: string}) {
  const [menu, setMenu] = useState<{id: string; x: number; y: number} | null>(null)
  const [rename, setRename] = useState<{id: string; value: string} | null>(null)
  // 删除整套布局会连容器安排一起删，先问一句（复盘版 Workbench.vue:404-418 的 dialog.warning）；
  // 删完再留一条带「撤销」的提示，两道都留着
  const [confirmDel, setConfirmDel] = useState<LayoutDef | null>(null)
  // 拖动换位：dragId 是被拖的页签，dropAt 是当前落点（高亮用）
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)
  // 删除 X 的可点条件（WB-TABS-X-DBLCLICK-FE）：指针从带外移进来才可点；
  // 按下页签就把 X 收起，第二击因此穿透到页签、由 dblclick 走重命名。
  // 判定只看指针位置变化，不看时间——不给 X 的单击加等待窗口。
  const arm = useRef<ArmState>(IDLE_ARM)
  const [xArmed, setXArmed] = useState(false)
  // 指针最后所在的横坐标（离开页签时清空）与各页签槽位，用于换页签时按**新**几何重算 inBand。
  // 只记位置、不记时间：判定仍然只看「指针怎么变」，不给 X 的单击加等待窗口。
  const pointerX = useRef<number | null>(null)
  const slotEls = useRef(new Map<string, HTMLDivElement>())
  const armStep = (event: 'move' | 'down' | 'leave', inBand: boolean) => {
    arm.current = nextArm(arm.current, event, inBand)
    setXArmed(arm.current.armed)
  }
  const bandAt = (e: {clientX: number; currentTarget: HTMLElement}) => {
    pointerX.current = e.clientX
    return inXBand(e.clientX, e.currentTarget.getBoundingClientRect().right)
  }
  // 移动时按「接近带」判（命中带 + 8px）：选中页签会让带子右移，105→107 必然经过 106，
  // 中间那一个像素不该算成「离开带外再移进来」（WB-TABS-X 第 4 轮）。
  const approachAt = (e: {clientX: number; currentTarget: HTMLElement}) => {
    pointerX.current = e.clientX
    return inApproachBand(e.clientX, e.currentTarget.getBoundingClientRect().right)
  }
  // 换到别的页签时 X 是新出现的，先一律不可点；但指针若本来就在带内（选中它的那一下按下
  // 已经把 X 收起了），必须记住，否则两击之间 1~4px 手抖会被当成「从带外移进来」重新武装 X。
  // 首个页签选中后右缘外扩、带子右移，所以除了保留按下时的 inBand，还要按新几何再算一次——
  // 两者任一成立都算在带内（详见 tabX.rearmOnSwitch 的头注释）。
  useLayoutEffect(() => {
    const el = slotEls.current.get(active)
    arm.current = rearmOnSwitch(arm.current, pointerX.current, el?.getBoundingClientRect().right ?? null)
    setXArmed(false)
  }, [active])

  const dropOn = (to: number) => {
    const id = dragId
    setDragId(null)
    setDropAt(null)
    if (!id || layouts[to]?.id === id) return
    void execute('layout.reorder', {id, to})
  }

  const target = menu ? layouts.find(l => l.id === menu.id) : null

  return (
    <div className="flex items-center gap-0.5">
      <div className="seg" role="tablist" aria-label="布局">
        {layouts.map((l, i) => {
          const on = l.id === active
          const land = dragId !== null && dragId !== l.id && dropAt === i
          return (
            <div
              key={l.id}
              className="seg-slot group"
              ref={el => { if (el) slotEls.current.set(l.id, el); else slotEls.current.delete(l.id) }}
              onDragOver={e => { if (!dragId) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (dropAt !== i) setDropAt(i) }}
              onDrop={e => { e.preventDefault(); dropOn(i) }}
              onPointerMove={e => armStep('move', approachAt(e))}
              // 落在 X 上的按下不动它：不然 pointerdown 就把 X 改成不可点，mouseup 的落点变了，click 会丢
              onPointerDown={e => { if ((e.target as HTMLElement).closest('[data-wb-x]')) return; armStep('down', bandAt(e)) }}
              onPointerLeave={() => { pointerX.current = null; armStep('leave', false) }}
              // 双击改名挂在**槽位**上：双击的第二击可能落在 X 上（X 与页签按钮是兄弟），
              // 事件不会冒到按钮；挂在槽位后，落在页签或 X 上的 dblclick 都能到重命名。
              onDoubleClick={() => setRename({id: l.id, value: l.title})}
            >
              <button
                type="button"
                role="tab"
                aria-selected={on}
                draggable
                title={`Ctrl+${i + 1}${l.savedAt ? `；保存于 ${new Date(l.savedAt).toLocaleString('zh-CN', {hour12: false})}` : ''}（双击改名，拖动换位）`}
                className={cn('max-w-[160px]', land && 'shadow-[inset_2px_0_0_var(--accent)]')}
                onClick={() => { if (!on) execute('layout.switch', {layout: l.id}) }}
                onContextMenu={e => { e.preventDefault(); setMenu({id: l.id, x: e.clientX, y: e.clientY}) }}
                onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', l.id); setDragId(l.id) }}
                onDragEnd={() => { setDragId(null); setDropAt(null) }}
                onDragLeave={() => { if (dropAt === i) setDropAt(null) }}
              >
                {/*
                  固定宽度（R-WB-140）：宽度只由文字 + 左右留白决定，选中态不再加内边距，
                  所以未选中 / 选中 / 悬停出 X 三态的 width、left、right 完全相等，切页签零位移。
                  长名字按 max-w 截断成省略号，宽度同样不随状态变。
                */}
                <span className="block truncate">{l.title}</span>
              </button>
              {/* 删除 X：只挂在选中页签上，悬停该页签或焦点进入时才显示；点它走与右键「删除该布局」同一条路径 */}
              {on && (
                <button
                  type="button"
                  data-wb-x
                  aria-label={`删除布局「${l.title}」`}
                  title={layouts.length <= 1 ? '至少保留一套布局' : '删除该布局'}
                  disabled={layouts.length <= 1}
                  onClick={e => {
                    // 双击的第二击（detail>1）不弹删除，也不拦事件：这一次属于双击手势，
                    // dblclick 落到槽位上走重命名（WB-TABS-X 第 4 轮）。
                    if (xClickAction(e.detail, arm.current) !== 'delete') return
                    e.stopPropagation()
                    setConfirmDel(l)
                  }}
                  className={cn(
                    'absolute top-1/2 right-[3px] grid size-[14px] -translate-y-1/2 place-items-center rounded-[4px] text-faint transition-opacity duration-100',
                    // 显示照旧跟着悬停/焦点；**可点**另由 xArmed 决定（见 ./tabX.ts）
                    'opacity-0 hover:bg-hover hover:text-fg',
                    xArmed ? 'pointer-events-auto' : 'pointer-events-none',
                    'group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100',
                    'disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-faint',
                  )}
                >
                  <X size={11} />
                </button>
              )}
            </div>
          )
        })}
      </div>
      <button type="button" className="ib !h-[22px] !w-[20px]" aria-label="新建布局" title="新建空白布局" onClick={() => execute('layout.new', {})}>
        <FilePlus size={13} />
      </button>
      {menu && target && (
        <FloatingSurface
          open={true}
          onClose={() => setMenu(null)}
          anchorPoint={{x: menu.x, y: menu.y}}
          placement="bottom-start"
          offsetPx={4}
          role="menu"
          ariaLabel={`布局「${target.title}」`}
          className="w-[168px] rounded-panel border border-line bg-float p-1 shadow-float"
        >
          <button type="button" role="menuitem" className="flex w-full items-center rounded-ctl px-2 py-1.5 text-left text-[12px] hover:bg-hover"
            onClick={() => { setRename({id: target.id, value: target.title}); setMenu(null) }}>重命名</button>
          <button type="button" role="menuitem" className="flex w-full items-center rounded-ctl px-2 py-1.5 text-left text-[12px] hover:bg-hover"
            onClick={() => { void execute('layout.duplicate', {id: target.id}); setMenu(null) }}>另存为副本</button>
          <button type="button" role="menuitem" disabled={layouts.length <= 1} title={layouts.length <= 1 ? '至少保留一套布局' : ''}
            className="w-full rounded-ctl px-2 py-1.5 text-left text-[12px] hover:bg-hover disabled:opacity-40"
            onClick={() => { setConfirmDel(target); setMenu(null) }}>删除该布局</button>
        </FloatingSurface>
      )}
      {rename && <RenameDialog state={rename} onClose={() => setRename(null)} />}
      {confirmDel && (
        <div className="fixed inset-0 z-(--z-modal) grid place-items-center bg-black/25 px-6" role="dialog" aria-modal="true" aria-label="删除布局"
          onPointerDown={() => setConfirmDel(null)}>
          <div className="w-full max-w-[380px] rounded-panel border border-line bg-float p-4 shadow-float" onPointerDown={e => e.stopPropagation()}
            onKeyDown={e => { if (e.key === 'Escape') setConfirmDel(null) }}>
            <p className="text-[13px] font-medium text-fg">确定删除「{confirmDel.title}」？</p>
            <p className="pt-1 text-[12px] text-muted">该布局里的组件安排会一起删除；删除后 5 秒内可以撤销。</p>
            <div className="flex justify-end gap-2 pt-4">
              <button type="button" className="btn" autoFocus onClick={() => setConfirmDel(null)}>取消</button>
              <button type="button" className="btn btn-pri" onClick={() => { void deleteLayout(confirmDel); setConfirmDel(null) }}>删除</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** 删掉一套布局：命令照常记进操作记录，界面上再给一条 5 秒的「撤销」。 */
async function deleteLayout(l: LayoutDef) {
  const r = await execute('layout.remove', {id: l.id})
  if (!r.ok) {
    showToast(r.error, {tone: 'error'})
    return
  }
  showToast(`已删除布局「${l.title}」`, {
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

function RenameDialog({state, onClose}: {state: {id: string; value: string}; onClose: () => void}) {
  const [value, setValue] = useState(state.value)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { ref.current?.focus(); ref.current?.select() }, [])
  const submit = () => {
    const t = value.trim()
    if (t && t !== state.value) void execute('layout.rename', {id: state.id, title: t})
    onClose()
  }
  return (
    <div className="fixed inset-0 z-(--z-modal) grid place-items-center bg-black/25" onPointerDown={onClose}>
      <form
        role="dialog"
        aria-label="重命名布局"
        className="w-[320px] rounded-panel border border-line bg-float p-4 shadow-float"
        onPointerDown={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); submit() }}
        onKeyDown={e => { if (e.key === 'Escape') onClose() }}
      >
        <label className="block pb-2 text-[12px] text-muted" htmlFor="wb-layout-name">布局名称</label>
        <input id="wb-layout-name" ref={ref} value={value} onChange={e => setValue(e.target.value)} className="field w-full" />
        <div className="flex justify-end gap-2 pt-3">
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="submit" className="btn btn-pri" disabled={!value.trim()}>确定</button>
        </div>
      </form>
    </div>
  )
}
