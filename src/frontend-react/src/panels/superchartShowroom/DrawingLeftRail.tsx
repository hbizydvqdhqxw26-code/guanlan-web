import {useState} from 'react'
import {
  ArrowRightFromLine,
  Crosshair,
  Eye,
  EyeOff,
  GitFork,
  Globe,
  Layers,
  Lock,
  Magnet,
  Minus,
  Pin,
  RectangleHorizontal,
  Ruler,
  Scale,
  SquareDashedMousePointer,
  Star,
  Trash2,
  TrendingDown,
  TrendingUp,
  Type,
  Unlock,
} from 'lucide-react'
import {cn} from '../../lib/cn'
import {PopoverPanel} from '../../ui/HoverCard'
import type {DrawingToolId, DrawingVisibility, MagnetMode} from './drawings'

// 左侧 40px 核心绘图工具竖栏（保留减法清单的 9 大高频工具 + 观潮式星标收藏与按单工具连续绘制钉）：
//  - 指针 / 框选直出；
//  - 趋势与水平 / 通道与区域 / 斐波与测距 / 文字标注 4 组精简分组弹层，每行含快捷键 + 星标收藏 + 连续绘制钉；
//  - 底部三档磁吸（关 / 弱 / 强 + Ctrl 临时强吸）、新建绘图显示范围（全周期 / 仅当前 / 及更大）、锁定、隐藏、绘图管理与清空。

export interface DrawingToolMeta {
  id: DrawingToolId
  label: string
  shortLabel: string
  shortcut?: string
  hint: string
  icon: typeof Crosshair
}

export const DRAWING_TOOL_META: Record<DrawingToolId, DrawingToolMeta> = {
  cursor: {id: 'cursor', label: '十字光标', shortLabel: '光标', hint: '默认十字线与拖动平移', icon: Crosshair},
  brush: {id: 'brush', label: '框选区间统计', shortLabel: '框选', hint: '拖动框选查看区间统计或局部放大', icon: SquareDashedMousePointer},
  level: {id: 'level', label: '水平线', shortLabel: '水平线', shortcut: 'Alt+H', hint: '单击落笔全宽支撑 / 压力水平线', icon: Minus},
  hray: {id: 'hray', label: '水平射线', shortLabel: '水平射线', hint: '从锚点向右延伸至末端的水平射线', icon: ArrowRightFromLine},
  trend: {id: 'trend', label: '趋势线', shortLabel: '趋势线', shortcut: 'Alt+T', hint: '点选两个锚点绘制趋势连线', icon: TrendingUp},
  channel: {id: 'channel', label: '平行通道', shortLabel: '通道', hint: '前两点定基线，第三点定通道宽度', icon: GitFork},
  rect: {id: 'rect', label: '矩形区域', shortLabel: '矩形', hint: '点选对角两点标出震荡箱体或密集成交区', icon: RectangleHorizontal},
  fib: {id: 'fib', label: '斐波那契 7 档', shortLabel: '斐波', shortcut: 'Alt+F', hint: '点选波段起止点绘制 7 档黄金回撤位', icon: Ruler},
  measure: {id: 'measure', label: '价格/日期测距', shortLabel: '测距', hint: '点选两点测算涨跌额、幅度与交易日根数', icon: Scale},
  longPos: {id: 'longPos', label: '多头盈亏尺', shortLabel: '多头尺', hint: '落笔即出止盈/止损两色区域与实时盈亏比 1:R，手柄可拖', icon: TrendingUp},
  shortPos: {id: 'shortPos', label: '空头盈亏尺', shortLabel: '空头尺', hint: '做空/对冲风控尺，拖动止盈止损手柄测算盈亏比', icon: TrendingDown},
  text: {id: 'text', label: '文字标注', shortLabel: '文字', shortcut: 'Alt+X', hint: '单击图面在指定价位添加文字批注', icon: Type},
}

interface ToolGroupDef {
  id: string
  label: string
  tools: readonly DrawingToolId[]
}

const TOOL_GROUPS: readonly ToolGroupDef[] = [
  {id: 'lines', label: '趋势与水平', tools: ['trend', 'level', 'hray']},
  {id: 'shapes', label: '通道与区域', tools: ['channel', 'rect']},
  {id: 'measure', label: '斐波与盈亏测距', tools: ['fib', 'measure', 'longPos', 'shortPos']},
  {id: 'notes', label: '文字标注', tools: ['text']},
]

interface DrawingLeftRailProps {
  tool: DrawingToolId
  favoriteTools: ReadonlySet<DrawingToolId>
  pinnedTools: ReadonlySet<DrawingToolId>
  magnetMode: MagnetMode
  defaultVisibility: DrawingVisibility
  allLocked: boolean
  hideDrawings: boolean
  drawingsCount: number
  objectsOpen: boolean
  onSelectTool: (id: DrawingToolId) => void
  onToggleFavoriteTool: (id: DrawingToolId) => void
  onTogglePinnedTool: (id: DrawingToolId) => void
  onChangeMagnet: (mode: MagnetMode) => void
  onChangeDefaultVisibility: (vis: DrawingVisibility) => void
  onToggleLockAll: () => void
  onToggleHideAll: () => void
  onToggleObjectsPanel: () => void
  onClearDrawings: () => void
}

export function DrawingLeftRail({
  tool,
  favoriteTools,
  pinnedTools,
  magnetMode,
  defaultVisibility,
  allLocked,
  hideDrawings,
  drawingsCount,
  objectsOpen,
  onSelectTool,
  onToggleFavoriteTool,
  onTogglePinnedTool,
  onChangeMagnet,
  onChangeDefaultVisibility,
  onToggleLockAll,
  onToggleHideAll,
  onToggleObjectsPanel,
  onClearDrawings,
}: DrawingLeftRailProps) {
  // 记住每个分组上次选中的工具，作为主按钮图标
  const [groupActive, setGroupActive] = useState<Record<string, DrawingToolId>>({
    lines: 'trend',
    shapes: 'channel',
    measure: 'fib',
    notes: 'text',
  })

  const selectInGroup = (groupId: string, toolId: DrawingToolId) => {
    setGroupActive(prev => ({...prev, [groupId]: toolId}))
    onSelectTool(toolId)
  }

  return (
    <div
      role="toolbar"
      aria-orientation="vertical"
      aria-label="核心画线与测量工具"
      className="flex h-full w-[40px] flex-none flex-col items-center justify-between border-r border-line bg-tile/40 py-2"
    >
      {/* 上半：指针 + 框选 + 4 组高频工具 */}
      <div className="flex flex-col items-center gap-1">
        {(['cursor', 'brush'] as const).map(id => {
          const meta = DRAWING_TOOL_META[id]
          const Icon = meta.icon
          const active = tool === id
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTool(id)}
              title={`${meta.label}：${meta.hint}`}
              aria-label={meta.label}
              aria-pressed={active}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-[7px] transition-[background-color,color,transform] duration-150 active:scale-[0.96]',
                active ? 'bg-row-on text-accent ring-1 ring-accent/25' : 'text-muted hover:bg-hover hover:text-fg',
              )}
            >
              <Icon size={15} />
            </button>
          )
        })}

        <div className="my-0.5 h-px w-5 bg-line-soft" aria-hidden />

        {TOOL_GROUPS.map(group => {
          const currentId = group.tools.includes(tool)
            ? tool
            : (groupActive[group.id] ?? group.tools[0]!)
          const meta = DRAWING_TOOL_META[currentId]
          const Icon = meta.icon
          const isActiveGroup = group.tools.includes(tool)
          const hasPinned = pinnedTools.has(currentId)

          return (
            <PopoverPanel
              key={group.id}
              ariaLabel={`${group.label}工具`}
              align="start"
              width={236}
              trigger={({open, toggle, ref}) => (
                <button
                  ref={ref}
                  type="button"
                  onClick={() => {
                    if (!isActiveGroup) {
                      selectInGroup(group.id, currentId)
                    } else {
                      toggle()
                    }
                  }}
                  onContextMenu={e => {
                    e.preventDefault()
                    e.stopPropagation()
                    toggle()
                  }}
                  title={`${meta.label}${meta.shortcut ? ` (${meta.shortcut})` : ''} · 再次点击或右键展开「${group.label}」`}
                  aria-label={`${group.label}：${meta.label}`}
                  aria-pressed={isActiveGroup || open}
                  className={cn(
                    'relative flex h-8 w-8 items-center justify-center rounded-[7px] transition-[background-color,color,transform] duration-150 active:scale-[0.96]',
                    isActiveGroup || open
                      ? 'bg-row-on text-accent ring-1 ring-accent/25'
                      : 'text-muted hover:bg-hover hover:text-fg',
                  )}
                >
                  <Icon size={15} />
                  {group.tools.length > 1 && (
                    <span
                      aria-hidden
                      className="pointer-events-none absolute bottom-0.5 right-0.5 border-b-[4px] border-l-[4px] border-b-current border-l-transparent opacity-55"
                    />
                  )}
                  {hasPinned && (
                    <span
                      aria-hidden
                      title="该工具已开启连续绘制"
                      className="pointer-events-none absolute right-0.5 top-0.5 size-1.5 rounded-full bg-accent"
                    />
                  )}
                </button>
              )}
            >
              {close => (
                <div className="flex flex-col gap-0.5 text-[12px]">
                  <div className="flex items-center justify-between px-2 pb-1 text-[10.5px] font-medium text-faint">
                    <span>{group.label}</span>
                    <span>星标收藏 · 钉连画</span>
                  </div>
                  {group.tools.map(tid => {
                    const m = DRAWING_TOOL_META[tid]
                    const TIcon = m.icon
                    const active = tool === tid
                    const fav = favoriteTools.has(tid)
                    const pinned = pinnedTools.has(tid)
                    return (
                      <div
                        key={tid}
                        className={cn(
                          'flex items-center gap-1 rounded-[6px] px-1.5 py-1 transition-colors',
                          active ? 'bg-row-on text-accent' : 'text-fg hover:bg-hover',
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            selectInGroup(group.id, tid)
                            close()
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <TIcon size={13} className="flex-none" />
                          <span className="truncate font-medium">{m.label}</span>
                          {m.shortcut && (
                            <span className="num ml-auto flex-none text-[10px] text-faint">{m.shortcut}</span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleFavoriteTool(tid)}
                          aria-label={fav ? `取消收藏 ${m.label}` : `收藏 ${m.label} 到悬浮快捷栏`}
                          aria-pressed={fav}
                          title={fav ? '已收藏到悬浮快捷栏' : '收藏到悬浮快捷栏'}
                          className={cn(
                            'flex h-5 w-5 flex-none items-center justify-center rounded transition-colors hover:bg-panel',
                            fav ? 'text-warn' : 'text-faint/60 hover:text-fg',
                          )}
                        >
                          <Star size={11} fill={fav ? 'currentColor' : 'none'} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onTogglePinnedTool(tid)
                            selectInGroup(group.id, tid)
                          }}
                          aria-label={pinned ? `关闭 ${m.label} 连续绘制` : `开启 ${m.label} 连续绘制`}
                          aria-pressed={pinned}
                          title={pinned ? '连续绘制已开启（点击关闭）' : '点击钉住以连续绘制该工具'}
                          className={cn(
                            'flex h-5 w-5 flex-none items-center justify-center rounded transition-colors hover:bg-panel',
                            pinned ? 'bg-accent/15 text-accent' : 'text-faint/60 hover:text-fg',
                          )}
                        >
                          <Pin size={11} />
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </PopoverPanel>
          )
        })}
      </div>

      {/* 下半：三档磁吸 / 新建显示范围 / 锁定 / 隐藏 / 绘图管理 / 清空 */}
      <div className="flex flex-col items-center gap-1 border-t border-line-soft pt-2">
        {/* 三档磁吸 */}
        <PopoverPanel
          ariaLabel="磁吸吸附强度"
          align="start"
          width={204}
          trigger={({open, toggle, ref}) => (
            <button
              ref={ref}
              type="button"
              onClick={toggle}
              aria-pressed={magnetMode !== 'off' || open}
              title={
                magnetMode === 'strong'
                  ? '强磁吸（总是贴合 OHLC）· 按住 Ctrl 临时强吸'
                  : magnetMode === 'weak'
                    ? '弱磁吸（靠近 OHLC 自动贴合）· 按住 Ctrl 临时强吸'
                    : '磁吸已关（按住 Ctrl 临时强吸）'
              }
              aria-label="磁铁吸附强度"
              className={cn(
                'relative flex h-8 w-8 items-center justify-center rounded-[7px] transition-colors',
                magnetMode !== 'off' || open ? 'bg-row-on text-accent' : 'text-muted hover:bg-hover hover:text-fg',
              )}
            >
              <Magnet size={14} />
              {magnetMode !== 'off' && (
                <span className="pointer-events-none absolute bottom-0.5 right-0.5 text-[8px] font-semibold leading-none">
                  {magnetMode === 'strong' ? '强' : '弱'}
                </span>
              )}
            </button>
          )}
        >
          {close => (
            <div className="flex flex-col gap-0.5 text-[11.5px]">
              <div className="px-2 pb-1 text-[10.5px] font-medium text-faint">磁吸吸附 OHLC</div>
              {([
                {id: 'off', label: '关闭', desc: '自由落笔，不吸附开高低收'},
                {id: 'weak', label: '弱磁吸（推荐）', desc: '指针靠近 K 线四价时自动贴合'},
                {id: 'strong', label: '强磁吸', desc: '始终吸附到当前 K 线最近四价'},
              ] as const).map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => { onChangeMagnet(opt.id); close() }}
                  className={cn(
                    'flex flex-col rounded-[6px] px-2 py-1.5 text-left transition-colors',
                    magnetMode === opt.id ? 'bg-row-on text-accent' : 'text-fg hover:bg-hover',
                  )}
                >
                  <span className="font-medium">{opt.label}</span>
                  <span className="text-[10px] text-faint">{opt.desc}</span>
                </button>
              ))}
              <div className="mt-1 border-t border-inner px-2 pt-1.5 text-[10px] text-faint">
                快捷：画线时按住 Ctrl 临时启用强磁吸
              </div>
            </div>
          )}
        </PopoverPanel>

        {/* 新建绘图显示范围 */}
        <PopoverPanel
          ariaLabel="新建绘图显示范围"
          align="start"
          width={204}
          trigger={({open, toggle, ref}) => (
            <button
              ref={ref}
              type="button"
              onClick={toggle}
              aria-pressed={open || defaultVisibility !== 'all'}
              title={`新建绘图显示范围：${defaultVisibility === 'all' ? '全周期通用' : defaultVisibility === 'current' ? '仅当前周期' : '当前及更大周期'}`}
              aria-label="新建绘图周期可见性"
              className={cn(
                'relative flex h-8 w-8 items-center justify-center rounded-[7px] transition-colors',
                open || defaultVisibility !== 'all' ? 'bg-row-on text-accent' : 'text-muted hover:bg-hover hover:text-fg',
              )}
            >
              <Globe size={13} />
            </button>
          )}
        >
          {close => (
            <div className="flex flex-col gap-0.5 text-[11.5px]">
              <div className="px-2 pb-1 text-[10.5px] font-medium text-faint">新建绘图显示范围</div>
              {([
                {id: 'all', label: '全周期通用', desc: '切日/周/分钟线均可见'},
                {id: 'current', label: '仅当前周期', desc: '只出现在画下去的那个周期'},
                {id: 'gte', label: '当前及更大周期', desc: '如 60 分画则在日/周线显示，15 分隐藏'},
              ] as const).map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => { onChangeDefaultVisibility(opt.id); close() }}
                  className={cn(
                    'flex flex-col rounded-[6px] px-2 py-1.5 text-left transition-colors',
                    defaultVisibility === opt.id ? 'bg-row-on text-accent' : 'text-fg hover:bg-hover',
                  )}
                >
                  <span className="font-medium">{opt.label}</span>
                  <span className="text-[10px] text-faint">{opt.desc}</span>
                </button>
              ))}
            </div>
          )}
        </PopoverPanel>

        <button
          type="button"
          onClick={onToggleLockAll}
          disabled={drawingsCount === 0}
          aria-pressed={allLocked}
          title={allLocked ? '已锁定全部绘图（点击解锁）' : '锁定全部绘图'}
          aria-label={allLocked ? '解锁全部绘图' : '锁定全部绘图'}
          className={cn(
            'flex h-8 w-8 items-center justify-center rounded-[7px] transition-colors disabled:opacity-35',
            allLocked ? 'bg-row-on text-accent' : 'text-muted hover:bg-hover hover:text-fg',
          )}
        >
          {allLocked ? <Lock size={13} /> : <Unlock size={13} />}
        </button>
        <button
          type="button"
          onClick={onToggleHideAll}
          aria-pressed={hideDrawings}
          title={hideDrawings ? '已隐藏全部绘图（点击恢复）' : '隐藏全部绘图'}
          aria-label={hideDrawings ? '显示全部绘图' : '隐藏全部绘图'}
          className={cn(
            'flex h-8 w-8 items-center justify-center rounded-[7px] transition-colors',
            hideDrawings ? 'bg-warn-bg text-warn' : 'text-muted hover:bg-hover hover:text-fg',
          )}
        >
          {hideDrawings ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
        <button
          type="button"
          onClick={onToggleObjectsPanel}
          aria-pressed={objectsOpen}
          title="打开绘图管理（对象列表与绘图组合）"
          aria-label="绘图管理"
          className={cn(
            'flex h-8 w-8 items-center justify-center rounded-[7px] transition-colors',
            objectsOpen ? 'bg-row-on text-accent' : 'text-muted hover:bg-hover hover:text-fg',
          )}
        >
          <Layers size={14} />
        </button>
        <button
          type="button"
          onClick={onClearDrawings}
          disabled={drawingsCount === 0}
          title="清除当前标的未锁定绘图"
          aria-label="清除当前标的绘图"
          className="flex h-8 w-8 items-center justify-center rounded-[7px] text-muted transition-colors hover:bg-hover hover:text-[var(--red)] disabled:opacity-35"
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  )
}
