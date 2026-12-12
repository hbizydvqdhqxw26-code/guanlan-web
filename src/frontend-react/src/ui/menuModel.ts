// 浮层菜单与下拉框的纯键盘索引模型（无 DOM 依赖，直接单测）。
// 浮层位置与碰撞避让已由 ui/FloatingSurface.tsx（@floating-ui/dom）完整托管，不再维护手写数学定位函数。

export type MenuKey = 'ArrowDown' | 'ArrowUp' | 'Home' | 'End'

/** 键盘移动高亮项：空列表回 -1；首尾循环，Home/End 直达两端。 */
export function nextMenuIndex(current: number, count: number, key: MenuKey): number {
  if (count <= 0) return -1
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (current < 0 || current >= count) return key === 'ArrowUp' ? count - 1 : 0
  if (key === 'ArrowDown') return (current + 1) % count
  return (current - 1 + count) % count
}
