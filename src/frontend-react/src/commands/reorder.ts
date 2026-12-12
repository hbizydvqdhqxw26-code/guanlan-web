// 布局页签拖动换位：把 id 对应项移到第 to 位（按移出后的列表算），返回新数组、不改原数组。
// 纯函数、无依赖，便于用 node --experimental-strip-types 直接跑单测（R-WB-121）。
// 顺序本身存在 layouts 数组里，随存档（persist 的 layouts 整份写入）一起持久化。

/** 与 core/appState.LayoutDef 相容的最小形状；不 import 核心模块，保持可单测。 */
export interface OrderableLike {
  id: string
}

/**
 * @param list 当前顺序
 * @param id 被拖动的项
 * @param to 落点下标（0 起，按移出后的列表算；超界夹到两端）
 * @returns 新顺序；id 不在 list 里时原样返回
 */
export function moveItem<T extends OrderableLike>(list: T[], id: string, to: number): T[] {
  const from = list.findIndex(x => x.id === id)
  if (from < 0) return list
  const next = [...list]
  const [moved] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(to, next.length)), 0, moved)
  return next
}

/** 两个 id 序列是否同一顺序（用于「拖回原位不记一条操作」）。 */
export function sameOrder<T extends OrderableLike>(a: T[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x.id === b[i])
}
