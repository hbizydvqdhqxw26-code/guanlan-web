// 「AI 一次排好画布」的落点：坐标由 react-grid-layout 自己的纵向压紧算（R-WB-212）。
// 纯函数：只依赖库的压缩器与类型，便于 node --experimental-strip-types 直接单测。
//
// 分工（契约 T06 第 2 条，按 R-WB-212 更正）：
//   1. 给了 x/y 的格子是固定格——交给库时标 `static: true`，压缩时不动；
//   2. 没给 x/y 的格子只带 w/h，落点全交给库：全放进压缩器、由它按数组顺序自上而下压紧排开，
//      不自写按行填排，也不为了分布去拼起始 x/y（用户 2026-11-10「先全盘接受」）；
//   3. 自动格与固定格撞上时，库把它整张让到下方，高度不变、互不重叠。
//
// compactItems 是画布几何的唯一来源：applyLayout、addPanel、removePanel、swap、setLayout 与读档
// 都经它把矩形压成库认可的样子，不再有第二条自己算的路径。
//
// 尺寸口径（契约 T06 第 2 条）：w/h 给了就用给的，没给取组件自己的 defaultW×defaultH；
// 空白容器取占位定义的那一对。x/y 要么都给（固定落位），要么都不给（自动摆）——只给一个无法判断意图，
// 直接点名第几格退回，不猜。
//
// 固定格的坐标在这里只做合法性检查（整数、非负、x+w ≤ 列数）；类型是否已注册由命令层按同一份
// 组件表判（命令层才知道可用的组件清单），这里只收 `defaults(type)`：查不到就点名第几格。

import {verticalCompactor} from 'react-grid-layout/core'

/** 一格的目标描述：坐标与尺寸都可省，type 决定缺省尺寸（null/省略 = 空白容器）。 */
export interface LayoutCell {
  x?: number
  y?: number
  w?: number
  h?: number
  type?: string | null
}

export interface GridRect {
  i: string
  x: number
  y: number
  w: number
  h: number
}

export interface PlacedRect {
  x: number
  y: number
  w: number
  h: number
  /** 坐标是调用方给的（压缩时不动），还是交给库压紧摆的 */
  fixed: boolean
}

export type PlaceResult =
  | {ok: true; rects: PlacedRect[]}
  | {ok: false; reason: string}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

/**
 * 库的纵向压紧（`verticalCompactor.compact`）：把一组矩形压成「每个都升到撞上别人为止」的落位。
 * 返回数组与入参同序（库按入参下标回填），元素的额外字段（static、容器 id 之外的属性）原样保留。
 */
export function compactItems<T extends GridRect>(items: readonly T[], cols: number): T[] {
  if (!items.length) return []
  const compacted = verticalCompactor.compact(items.map(it => ({...it})), cols)
  return items.map((it, n) => {
    const c = compacted[n]
    return c ? {...it, x: c.x, y: c.y, w: c.w, h: c.h} : {...it}
  })
}

/** 自动摆放：cells 的顺序就是压紧顺序（数组在前的落在上面）。 */
export function placeCells(
  cells: readonly LayoutCell[],
  opts: {
    cols: number
    /** 组件的缺省尺寸；未注册的类型返回 undefined（命令层按同一份组件表给） */
    defaults: (type: string | null) => {w: number; h: number} | undefined
  },
): PlaceResult {
  const {cols, defaults} = opts
  if (!cells.length) return {ok: false, reason: 'cells 不能为空：目标布局至少要有一个容器'}

  // 1. 逐格定尺寸与坐标，消息带第几格（1 起数）
  const sized: {x?: number; y?: number; w: number; h: number}[] = []
  for (let n = 0; n < cells.length; n++) {
    const c = cells[n]!
    const at = `第 ${n + 1} 格`
    const type = c.type ?? null
    const def = defaults(type)
    if (type != null && !def) return {ok: false, reason: `${at}：未注册的组件 ${type}`}
    const d = def ?? {w: 4, h: 8}
    const w = c.w ?? d.w
    const h = c.h ?? d.h
    if (!isInt(w) || !isInt(h)) return {ok: false, reason: `${at}：宽高必须是整数`}
    if (w < 1 || h < 1) return {ok: false, reason: `${at}：宽高至少 1 格（给了 w=${w}、h=${h}）`}
    if (w > cols) return {ok: false, reason: `${at}：宽 ${w} 超过画布 ${cols} 列`}
    const hasX = c.x != null
    const hasY = c.y != null
    if (hasX !== hasY) return {ok: false, reason: `${at}：x/y 要么都给（固定落位），要么都不给（自动摆）`}
    if (hasX && hasY) {
      if (!isInt(c.x) || !isInt(c.y)) return {ok: false, reason: `${at}：坐标必须是整数`}
      if (c.x! < 0 || c.y! < 0) return {ok: false, reason: `${at}：坐标不能为负（给了 x=${c.x}、y=${c.y}）`}
      if (c.x! + w > cols) return {ok: false, reason: `${at}：x+w=${c.x! + w} 超出 ${cols} 列`}
      sized.push({x: c.x, y: c.y, w, h})
    } else {
      sized.push({w, h})
    }
  }

  // 2. 固定格带原坐标标 static；其余格子只带尺寸，起点交给压缩器（同一个起点，谁在上由数组顺序定）
  const items = sized.map((c, n) =>
    c.x != null && c.y != null
      ? {i: String(n), x: c.x, y: c.y, w: c.w, h: c.h, static: true}
      : {i: String(n), x: 0, y: 0, w: c.w, h: c.h},
  )

  // 3. 纵向压紧：固定格不动，自动格按数组顺序自上而下排开，撞上固定格时由库让它让到下方
  const byId = new Map(compactItems(items, cols).map(it => [it.i, it]))
  const rects = sized.map((c, n) => {
    const it = byId.get(String(n))
    if (!it) throw new Error(`压缩后丢了第 ${n + 1} 格`)
    return {x: it.x, y: it.y, w: it.w, h: it.h, fixed: c.x != null && c.y != null}
  })
  return {ok: true, rects}
}
