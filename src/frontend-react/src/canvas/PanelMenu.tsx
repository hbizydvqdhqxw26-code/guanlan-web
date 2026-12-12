import {useState} from 'react'
import {activeLayout, app, panelLink, type LinkId} from '../core/appState'
import {execute} from '../core/commands'
import {getPanelDef} from '../core/panels'
import {findPanel, isStagePanel, stage} from '../core/stage'
import {showToast} from '../core/toast'
import {FloatingSurface} from '../ui/FloatingSurface'
import {linkColor} from '../commands/link'
import {ComponentMenu} from './ComponentMenu'
import {removePanelWithUndo, removeStagePanel} from './PanelFrame'

// 容器右键短菜单（卡 1 第 8 行，照复盘版 Workbench.vue:157-250）：
// 添加/换组件 ▸、展开组件库、上方/下方/左侧/右侧插入容器、加入联动组 ▸、删除该容器。
// 完整组件清单收进「添加/换组件」子菜单；四向插入接 canvas.insertAt（把目标对半分，原内容留一半）。
// 菜单开着时 Esc 先收菜单（复盘版 onKeydown 的第一档），不往上冒成退出别的。

const LINK_OPTIONS: {id: LinkId; label: string}[] = [
  {id: '1', label: '联动组 1'},
  {id: '2', label: '联动组 2'},
  {id: '3', label: '联动组 3'},
  {id: '4', label: '联动组 4'},
  {id: 'none', label: '不联动（固定当前标的）'},
]

const INSERTS: {dir: 'up' | 'down' | 'left' | 'right'; label: string}[] = [
  {dir: 'up', label: '上方插入容器'},
  {dir: 'down', label: '下方插入容器'},
  {dir: 'left', label: '左侧插入容器'},
  {dir: 'right', label: '右侧插入容器'},
]

export function PanelMenu({panelId, x, y, onClose}: {panelId: string; x: number; y: number; onClose: () => void}) {
  const [sub, setSub] = useState<'components' | 'link' | 'swap' | null>(null)
  const inStage = isStagePanel(panelId)
  const panel = findPanel(panelId)
  const collapsed = !inStage && app.get().layouts.find(l => l.id === activeLayout(app.get()).id)?.library === 'closed'

  if (!panel) return null
  const blank = !panel.type
  const title = blank ? '空白容器' : (getPanelDef(panel.type)?.title ?? panel.type ?? '未知组件')

  const pick = (type: string) => { onClose(); void execute('panel.fill', {panelId, type}) }
  const insert = (dir: 'up' | 'down' | 'left' | 'right') => {
    onClose()
    void execute('canvas.insertAt', {target: panelId, direction: dir}).then(r => {
      if (!r.ok) showToast(r.error, {tone: 'error'})
    })
  }
  const setLink = (id: LinkId) => { onClose(); void execute('panel.setLink', {panelId, link: id}) }
  // 互换位置（R-WB-122）：列出当前布局里的其它容器，选一个就换位；容器本身与内容不重建
  const swapWith = (id: string) => {
    onClose()
    void execute('canvas.swap', {a: panelId, b: id}).then(r => {
      if (!r.ok) showToast(r.error, {tone: 'error'})
    })
  }
  const others = (inStage ? (stage.get()?.items ?? []) : activeLayout(app.get()).items)
    .filter(it => it.i !== panelId)
    .map(it => {
      const p = inStage ? stage.get()?.panels[it.i] : app.get().panels[it.i]
      const name = p?.type ? (getPanelDef(p.type)?.title ?? p.type) : '空白容器'
      return {id: it.i, name, area: `${it.w}×${it.h}`}
    })

  const item = 'flex w-full items-center justify-between rounded-ctl px-2 py-1.5 text-left text-[12px] hover:bg-hover'
  const divider = <div className="my-1 h-px bg-inner" role="separator" />

  return (
    <FloatingSurface
      open={true}
      onClose={onClose}
      anchorPoint={{x, y}}
      placement="bottom-start"
      offsetPx={2}
      role="menu"
      ariaLabel={`容器「${title}」`}
      className="anim-float w-[184px] rounded-panel border border-line bg-float p-1 text-left shadow-float"
    >
      <div
        className="relative"
        onPointerEnter={() => setSub('components')}
      >
        <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={sub === 'components'} className={item} onClick={() => setSub(s => (s === 'components' ? null : 'components'))}>
          <span>{blank ? '添加组件' : '换组件'}</span><span className="text-faint">›</span>
        </button>
        {sub === 'components' && (
          <div className="absolute top-[-4px] left-full z-(--z-floating) rounded-panel border border-line bg-float p-1 shadow-float">
            <ComponentMenu onPick={pick} />
          </div>
        )}
      </div>
      {!inStage && (
        <button
          type="button"
          role="menuitem"
          className={item}
          onClick={() => { onClose(); if (collapsed) void execute('canvas.setLibrary', {collapsed: false}) }}
        >
          <span>展开组件库</span>
        </button>
      )}
      {divider}
      {INSERTS.map(i => (
        <button key={i.dir} type="button" role="menuitem" className={item} onClick={() => insert(i.dir)}>
          <span>{i.label}</span>
        </button>
      ))}
      {divider}
      <div className="relative" onPointerEnter={() => setSub('link')}>
        <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={sub === 'link'} className={item} onClick={() => setSub(s => (s === 'link' ? null : 'link'))}>
          <span>加入联动组</span><span className="text-faint">›</span>
        </button>
        {sub === 'link' && (
          <div role="menu" aria-label="联动组" className="absolute top-[-4px] left-full z-(--z-floating) w-[168px] rounded-panel border border-line bg-float p-1 shadow-float">
            {LINK_OPTIONS.map(o => (
              <button
                key={o.id}
                type="button"
                role="menuitemradio"
                aria-checked={panelLink(panel) === o.id}
                onClick={() => setLink(o.id)}
                className={item}
              >
                <span className="flex items-center gap-2">
                  <i className="size-2 rounded-full" style={{background: linkColor(o.id)}} />
                  {o.label}
                </span>
                {panelLink(panel) === o.id && <span className="text-faint">·</span>}
              </button>
            ))}
          </div>
        )}
      </div>
      {divider}
      <div className="relative" onPointerEnter={() => setSub('swap')}>
        <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={sub === 'swap'} className={item}
          disabled={!others.length} title={others.length ? '换的是位置：容器、组件、参数、联动组都跟着容器走' : '当前布局只有这一个容器'}
          onClick={() => setSub(s => (s === 'swap' ? null : 'swap'))}>
          <span>与其它容器互换位置</span><span className="text-faint">›</span>
        </button>
        {sub === 'swap' && others.length > 0 && (
          <div role="menu" aria-label="互换位置" className="absolute top-[-4px] left-full z-(--z-floating) w-[188px] max-h-[280px] overflow-y-auto rounded-panel border border-line bg-float p-1 shadow-float">
            {others.map(o => (
              <button key={o.id} type="button" role="menuitem" className={item} onClick={() => swapWith(o.id)}>
                <span className="truncate">{o.name}</span>
                <span className="pl-2 text-[11px] text-faint">{o.area}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {divider}
      <button
        type="button"
        role="menuitem"
        className={item}
        onClick={() => {
          onClose()
          void (inStage ? removeStagePanel(panelId) : removePanelWithUndo(panelId, title))
        }}
      >
        <span>删除该容器</span>
      </button>
    </FloatingSurface>
  )
}
