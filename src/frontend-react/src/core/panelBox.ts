import {createContext, useContext} from 'react'

// 面板外壳共享容器尺寸与 4 档标准宽度语义（由 canvas/PanelFrame.tsx 单一 ResizeObserver 供给）。
// 硬边界：纯排版隐藏/换行/列数调整一律走 CSS @container/panel；仅在结构切档、虚拟化列数或像素级绘图时消费本上下文。

export interface PanelContainerSize {
  w: number
  h: number
}

export type PanelWidthTier = 'xs' | 'sm' | 'md' | 'lg'

/** 全站 4 档容器宽度语义：xs < 320 | sm 320..479 | md 480..719 | lg >= 720 */
export function panelWidthTier(width: number): PanelWidthTier {
  if (width < 320) return 'xs'
  if (width < 480) return 'sm'
  if (width < 720) return 'md'
  return 'lg'
}

export const PanelBoxContext = createContext<PanelContainerSize>({w: 0, h: 0})

/** 读取外层 PanelFrame 正文区的共享宽高（0 个额外 ResizeObserver）。 */
export function usePanelContainerSize(): PanelContainerSize {
  return useContext(PanelBoxContext)
}
