import {createElement, type FC} from 'react'
import type {PanelInstance} from './appState'
import type {BlockSpec} from './tier'

/** 组件库分组：按盯盘到复盘的决策顺序归类（大盘与资金 → 板块与连板 → 行情 → 图表 → 资讯 → 研究与复盘） */
export type PanelGroup = '大盘与资金' | '板块与连板' | '行情' | '图表' | '资讯' | '研究与复盘' | '其他'

/** 包质量（契约 §4）：ok / empty（源正常回来、确实没有数据，data 非 null）/ partial（同包部分来源失败）/
 *  stale（本次失败、展示上一份）/ unavailable（从未取到，data 为 null，不用空数组冒充「真的没有」）。 */
export type PacketStatus = 'ok' | 'empty' | 'partial' | 'stale' | 'unavailable'

export interface PanelProps {
  panel: PanelInstance
  /** 当前是否处于整窗放大（WB-PORT-10）；组件可据此调整自己的展示，不能据此改取数口径。
   *  放大不改 DOM 位置，同一个图表实例继续用 ResizeObserver 吃新尺寸。 */
  maximized?: boolean
}

export interface PanelDef {
  type: string
  title: string
  /** 一句说明，「＋」菜单与命令面板里显示 */
  description: string
  /** 拼音缩写等检索词，@ 与命令面板筛选用 */
  keywords?: string
  group: PanelGroup
  /** 取哪份投影；字段含义以原数据契约为准 */
  projection: string
  /** 本组件提供的命令 id */
  commands: string[]
  /** 缩放下限按像素给（自定）：列宽行高随窗口变，格数下限写死会让大窗上缩不动。
   *  Canvas 按当前列宽/行高换成格数，任何窗口下最小尺寸都是这个像素量级。 */
  minPxW: number
  minPxH: number
  defaultW: number
  defaultH: number
  /** 内容块清单（规范 v2.1 §7.2，R-WB-070）：按优先级声明「有哪些块、每块最小可用尺寸、
   *  放不下时先缩小/换排版成什么形态、再不行退成什么摘要」。声明是给组件自己用
   *  `core/tier.ts` 的 usePanelFits 消费的；不写 = 该组件还没接契约（按单块处理，行为不变），
   *  迁移时再补。 */
  blocks?: readonly BlockSpec[]
  /** 标题是否跟随组内标的（默认 true）。全市场统计、板块/榜单/成分股这类组件声明 false：
   *  标题只留组件名，不挂联动组标的，也不挂容器自己的固定标的（R-WB-116；WB-PORT-17 把原先
   *  `PanelFrame` 里按 type 的硬编码收口成组件自己的声明，新组件不用再回来改渲染层）。 */
  headerSymbol?: boolean
  /** 容器头按钮组里的组件自有开关（R-WB-057：日K 的「拖动平移」）。
   *  只画按钮，不动标题、通用按钮与显示规则；状态由组件自己管。 */
  HeaderTools?: FC<{panel: PanelInstance}>
  /** 兼容旧布局的别名组件（如已合入资金流向的 flowbars）：继续可渲染，但不出现在组件库与添加菜单中 */
  hidden?: boolean
  View: FC<PanelProps>
}

const defs = new Map<string, PanelDef>()

export function definePanel(def: PanelDef): PanelDef {
  defs.set(def.type, def)
  return def
}

/** 空白容器（type 为空）的占位定义：**不进组件库**（listPanelDefs / panelTypes 都不含它），
 *  只让画布这一格显示成「空的容器」而不是「未注册的组件」——未知与真实空不能互换（WB-030）。
 *  空容器不发出行情请求。 */
const BlankView: FC<PanelProps> = () =>
  createElement(
    'div',
    {className: 'flex h-full min-h-0 items-start p-3.5 text-[12.5px] text-faint'},
    '空白容器：还没有放组件。',
  )

const BLANK_DEF: PanelDef = {
  type: '',
  title: '空白容器',
  description: '还没有组件的空容器；填充组件后 id、联动组与固定标的都不变',
  group: '其他',
  projection: '',
  commands: [],
  // 自定：空白容器本身不显示数据，下限只保证拖缩时不会小到点不到
  minPxW: 120,
  minPxH: 90,
  defaultW: 4,
  defaultH: 8,
  View: BlankView,
}

/** 按类型查组件定义。空 type（null/空串）= 空白容器，返回占位定义（isBlank 可判）；
 *  非空但查不到 = 未注册的类型，返回 undefined，渲染层按坏格处理。 */
export function getPanelDef(type: string | null | undefined): PanelDef | undefined {
  if (!type) return BLANK_DEF
  return defs.get(type)
}

export function listPanelDefs(): PanelDef[] {
  return [...defs.values()].filter(d => !d.hidden)
}

export function panelTypes(): [string, ...string[]] {
  const t = [...defs.keys()]
  return (t.length ? t : ['none']) as [string, ...string[]]
}
