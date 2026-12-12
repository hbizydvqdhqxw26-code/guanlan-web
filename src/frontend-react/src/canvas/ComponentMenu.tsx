import {useRef, useState} from 'react'
import {Plus, Repeat} from 'lucide-react'
import {defHint, groupedDefs} from '../core/library'
import {FloatingSurface} from '../ui/FloatingSurface'
import {fillInto} from './fill'

// 「添加组件 / 换组件」清单（卡 1 第 7 行，照复盘版 registry.js componentMenuOptions）：
// 二级菜单——左边大类，右边该类下的组件；空白容器的「＋ 添加组件」、标题栏「⇄ 换组件」、
// 右键菜单三处共用这一份，避免内容不一致。大类与组件都取自 panel.def（新增组件自动出现）。

export function ComponentMenu({onPick, className}: {onPick: (type: string) => void; className?: string}) {
  const groups = groupedDefs()
  const [sub, setSub] = useState<string>(groups[0]?.group ?? '')
  const defs = groups.find(g => g.group === sub)?.defs ?? []
  return (
    <div className={`flex text-[12px] ${className ?? ''}`}>
      <div className="w-[92px] flex-none border-r border-inner py-1" role="menu" aria-label="组件大类">
        {groups.map(g => (
          <button
            key={g.group}
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={sub === g.group}
            onPointerEnter={() => setSub(g.group)}
            onFocus={() => setSub(g.group)}
            onClick={() => setSub(g.group)}
            className={`flex w-full items-center justify-between rounded-ctl px-2 py-1 text-left hover:bg-hover ${sub === g.group ? 'bg-hover' : ''}`}
          >
            <span>{g.group}</span>
            <span className="text-faint">›</span>
          </button>
        ))}
      </div>
      <div className="max-h-[260px] w-[178px] overflow-y-auto py-1 pl-1" role="menu" aria-label={sub || '组件'}>
        {defs.map(d => (
          <button
            key={d.type}
            type="button"
            role="menuitem"
            data-lib-type={d.type}
            title={defHint(d)}
            onClick={() => onPick(d.type)}
            className="flex w-full flex-col items-start rounded-ctl px-2 py-1 text-left hover:bg-hover"
          >
            {/* 只留组件名；说明统一由悬停（title=defHint）展示，同一信息不占两处（R-WB-026） */}
            <span className="font-medium">{d.title}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

/** 弹层：按钮 + 二级菜单。统一由 FloatingSurface 托管 Body Portal、碰撞避让、退出与焦点归还，
 *  避免被容器的 overflow:hidden + transform 栈裁切（WB-041）。 */
export function ComponentPopover({panelId, kind}: {panelId: string; kind: 'add' | 'swap'}) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const pick = (type: string) => { setOpen(false); void fillInto(panelId, type) }

  return (
    <div className="relative">
      <button
        ref={btn}
        type="button"
        className={kind === 'add' ? 'btn inline-flex items-center gap-1' : 'ib'}
        aria-label={kind === 'add' ? '添加组件' : '换组件'}
        title={kind === 'add' ? '给这个容器添加组件' : '换组件'}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
      >
        {kind === 'add' ? (<><Plus size={14} />添加组件</>) : <Repeat size={14} />}
      </button>
      <FloatingSurface
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={btn}
        placement={kind === 'add' ? 'bottom-start' : 'bottom-end'}
        offsetPx={4}
        className="anim-float rounded-panel border border-field-line bg-float shadow-float"
      >
        <ComponentMenu onPick={pick} />
      </FloatingSurface>
    </div>
  )
}
