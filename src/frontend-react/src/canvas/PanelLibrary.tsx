import {useState} from 'react'
import {PanelLeftClose, PanelLeftOpen} from 'lucide-react'
import {activeLayout, app} from '../core/appState'
import {execute} from '../core/commands'
import {LIB_MIME, endLibDrag, startLibDrag} from '../core/drag'
import {defHint, groupedDefs, libraryCollapsed} from '../core/library'
import {useStore} from '../core/store'
import {fillFromLibrary} from './fill'

// 左侧纵列组件库（卡 1 第 3–4 行，照复盘版 Workbench.vue:909-923）：
// 顶上四行用法；按行情/图表/资讯/研究/复盘/其他分组，每项只有名字；悬停出一行说明（取 def.description）。
// 放的是组件，不放「加空白容器」（R-WB-021：加容器的入口只有顶栏与空白画布两处）。
// 收起入口在库自身顶部右侧（R-WB-024）：收起时库的位置留一条窄轨，展开按钮还在原处，
// 上顶栏不重复放开关。折叠状态随存档（LayoutDef.library）。
// 点选 = 填数组里第一个空白容器，没有就新建一格；拖到某一格 = 填/替换那一格；
// 拖到画布空处 = 在鼠标处新建一格并填入（落点在 Canvas 里判断）。

export function PanelLibrary() {
  const layout = useStore(app, activeLayout)
  const collapsed = libraryCollapsed(layout)
  const [hint, setHint] = useState<string | null>(null)

  // 收起后原区域留一条窄轨 + 展开按钮（R-WB-024「收起后的原区域留展开入口」），
  // 不复用展开态的 aside 标签，免得测试/读屏把两条轨当成同一个东西
  if (collapsed) {
    return (
      <aside aria-label="组件库（收起）" className="flex w-[30px] flex-none flex-col items-center border-r border-inner bg-bg pt-1.5">
        <button
          type="button"
          className="ib !h-[24px] !w-[24px]"
          aria-label="展开组件库"
          title="展开组件库"
          onClick={() => void execute('canvas.setLibrary', {collapsed: false})}
        >
          <PanelLeftOpen size={15} />
        </button>
      </aside>
    )
  }

  return (
    <aside aria-label="组件库" className="flex w-[176px] flex-none flex-col border-r border-inner bg-bg">
      {/* 库自己的标题行与收起入口（R-WB-024：入口放在用户最先找它的地方，即库顶部） */}
      <div className="flex h-[28px] flex-none items-center justify-between border-b border-inner pr-1 pl-2.5">
        <span className="text-[11px] font-medium text-muted">组件</span>
        <button
          type="button"
          className="ib !h-[22px] !w-[22px]"
          aria-label="收起组件库"
          title="收起组件库，给画布让出宽度"
          onClick={() => void execute('canvas.setLibrary', {collapsed: true})}
        >
          <PanelLeftClose size={14} />
        </button>
      </div>
      {/* 复盘版库顶四行用法（Workbench.vue:910-915） */}
      <div className="flex-none border-b border-inner px-2.5 py-2 text-[11px] leading-[17px] text-faint">
        <p>点选＝填入空白容器，没有空白就新建</p>
        <p>拖入画布＝放到该位置</p>
        <p>拖标题栏＝移动容器；右下角＝只改这个容器</p>
        <p>右键容器＝换组件、联动组、删除</p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {groupedDefs().map(g => (
          <div key={g.group} className="pt-1.5">
            <div className="px-1.5 pb-0.5 text-[11px] text-faint">{g.group}</div>
            {g.defs.map(d => (
              <button
                key={d.type}
                type="button"
                draggable
                data-lib-type={d.type}
                aria-label={`添加组件：${d.title}`}
                title={defHint(d)}
                onPointerEnter={() => setHint(defHint(d))}
                onPointerLeave={() => setHint(null)}
                onClick={() => void fillFromLibrary(d.type)}
                onDragStart={e => {
                  // 浏览器要 setData 才会启动拖拽；类型放两份，落点只认自己这份
                  e.dataTransfer.setData(LIB_MIME, d.type)
                  e.dataTransfer.setData('text/plain', d.type)
                  e.dataTransfer.effectAllowed = 'copy'
                  startLibDrag(d.type)
                }}
                onDragEnd={() => {
                  // 松手后清掉拖拽态；落没落成、失败提示都由落点那边（Canvas / 命令 notice）给
                  endLibDrag()
                  setHint(null)
                }}
                className="flex w-full items-center rounded-ctl px-2 py-1 text-left hover:bg-hover"
              >
                <span className="truncate">{d.title}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
      {/* 悬停一行说明；没悬停时留白（复盘版也不在这里写别的话） */}
      <div className="min-h-[30px] flex-none border-t border-inner px-2.5 py-1.5 text-[11px] leading-[16px] text-faint" aria-live="polite">
        {hint ?? ''}
      </div>
    </aside>
  )
}
