// 新增容器的落点（R-WB-212）：只有一条——接在现有内容最低处，落位由库的纵向压紧算。
//
// 2026-11-10 之前的「空位优先 → 改一排 → 加一排」整段自写算法已按用户原话「容器算法全部用开源的」删除；
// 那时它只扫已有排右侧的剩余，看不见内容底下那一整行空行，把 12×1 报成能放下一张图（R-WB-211）。
// 现在新格一律整宽接在 max(y+h) 处，再由 `core/layoutAuto.ts` 的 compactItems 交给库压紧——
// 有整行空着它就升上去，没有就留在下面，画布向下长（R-WB-168 的个数不限仍在）。
//
// 合法性校验留在 `core/grid.ts` 的 checkItems 一份（越界、重叠、整数、重复 id），命令层共用，
// 这里不再保第二份副本。

export interface Cell {
  i: string
  x: number
  y: number
  w: number
  h: number
}

/** 内容最低处：所有格子 y+h 的最大值；空画布为 0。 */
export function contentBottom(items: readonly Cell[]): number {
  return items.reduce((m, it) => Math.max(m, it.y + it.h), 0)
}

/**
 * 把新格接在内容最低处、整宽左对齐，返回新数组（不改入参）。
 * 真正落在哪由库的压紧决定，这里只给一个「接在下面」的起点。
 */
export function appendBottom<T extends Cell>(items: readonly T[], cell: {i: string; w: number; h: number}): T[] {
  const y = contentBottom(items)
  return [...items.map(it => ({...it})), {i: cell.i, x: 0, y, w: cell.w, h: cell.h} as T]
}
