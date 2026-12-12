import type {CSSProperties} from 'react'
import type {TableColPlan} from './tableCols'

// 列规划的界面侧三件小事（R-WB-195）：这一档留哪些列、按规划给表头/单元格写宽度、
// 列被收起后把排序入口留在工具条上。滚动口实测宽由 ui/ScrollArea 的唯一 ResizeObserver 供给。

/** 这一档的列视图：视图按 visible 整列增删，主列宽度取 mainW。 */
export interface ColView {
  visible: Set<string>
  mainW: number
}

export function colView(plan: TableColPlan, width: number): ColView {
  return {visible: plan.visibleAt(width), mainW: plan.mainWidthAt(width)}
}

/** 表头与单元格的行内宽度：固定列用这一档的实际宽（可压缩列已按优先级压过），主列用这一档分到的主列宽。
 *  不传 width 时退回声明宽（不压缩），供没有声明 min 的视图沿用。 */
export function cellStyle(plan: TableColPlan, key: string, mainW: number, width?: number): CSSProperties {
  return {width: plan.widthAt(key, width) ?? mainW}
}

/** 只给固定列写行内宽；主列不给（table-layout:fixed 下它自然吃剩余宽度，截断照常）。 */
export function fixedStyle(plan: TableColPlan, key: string): CSSProperties {
  const w = plan.widthOf(key)
  return w == null ? {} : {width: w}
}

/** 当前排序列被收起时，工具条上留一个下拉：可排序列全在，当前排序照常生效，不因为收起就没法改。 */
export function SortFallback({options, value, onChange}: {
  options: {key: string; label: string}[]
  value: string
  onChange: (key: string) => void
}) {
  return (
    <select
      value={value}
      onChange={e => onChange(e.target.value)}
      aria-label="排序字段"
      title="这一档宽度下排序列已收起，排序仍在这里改"
      className="field h-7 !px-1.5 text-[11.5px]"
    >
      {options.map(o => <option key={o.key} value={o.key}>{`按${o.label}`}</option>)}
    </select>
  )
}
