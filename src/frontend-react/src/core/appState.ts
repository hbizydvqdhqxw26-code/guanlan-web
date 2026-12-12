import type {PanelNote} from './panelNote'
import {createStore} from './store'

// 应用状态：只由命令改写。视图读，布局和联动命令写。

export type PageId = 'board' | 'fupan' | 'review' | 'screener' | 'market' | 'map' | 'backtest' | 'store' | 'ai' | 'settings'
export type ThemePref = 'light' | 'dark' | 'system'

/** 已存会话中的旧发送模式。 */

/** 画布上的一个容器实例。 */
export interface SymbolRef {
  code: string
  name?: string
  /** stock / sector（板块）；成分股等组件据此换算 secid */
  type?: 'stock' | 'sector'
}

/** 联动组：同组容器跟随同一标的；'none' 表示该容器自己固定（如大盘参照）。 */
export type LinkId = '1' | '2' | '3' | '4' | 'none'
export const LINK_IDS = ['1', '2', '3', '4'] as const

/** 一组联动持有的标的两路：symbol 给日K/分时/盘口，sector 给成分股（点成分股时 sector 不变）。 */
export interface LinkGroup {
  symbol: SymbolRef | null
  sector: {bk: string; name: string} | null
}

export type LinkGroups = Record<(typeof LINK_IDS)[number], LinkGroup>

export const DEFAULT_SYMBOL: SymbolRef = {code: 'sh000001', name: '上证指数', type: 'stock'}

export function blankLinks(): LinkGroups {
  const one = (): LinkGroup => ({symbol: null, sector: null})
  return {'1': one(), '2': one(), '3': one(), '4': one()}
}

export interface PanelInstance {
  id: string
  /** 组件类型。**null = 空白容器**：还没放组件，但 id、params 槽和联动组已经存在（WB-030）。
   *  与「类型未注册」（字符串查不到组件定义，旧存档/新版本带来）是两回事，读侧必须分开报。 */
  type: string | null
  /** 组件自己的参数槽。空白容器保留 `{}`；填充/替换组件时整份换掉，不沿用上一个组件的参数。 */
  params?: Record<string, unknown>
  /** 所属联动组；缺省 '1'。'none' 时用自身 symbol，再退到全局选中。 */
  link?: LinkId
  /** link 为 'none' 时的固定证券 */
  symbol?: SymbolRef
  /** 解读槽：一两句话，容器框统一渲染在标题下方（core/panelNote.ts）；没有就不占位 */
  note?: PanelNote
}

export interface GridItem {
  i: string
  x: number
  y: number
  w: number
  h: number
}

/** 画布网格：12 列 × 24 行，一屏放下不滚动（与复盘版一致，见 canvas/Canvas.tsx）。 */
export const GRID = {cols: 12, rows: 24} as const

export interface LayoutDef {
  id: string
  title: string
  items: GridItem[]
  /** 联动组按布局保存：换一套布局就换一组标的（同花顺式） */
  links: LinkGroups
  /** 左侧组件库收起状态，随布局存档；没存过时按窗口宽度与侧栏开合取默认（core/library.ts） */
  library?: 'open' | 'closed'
  /** 最后一次真正写入成功的时刻（保存失败不回写） */
  savedAt?: string
}

export interface AppState {
  page: PageId
  theme: ThemePref
  upDown: 'red-up' | 'green-up'
  density: 'standard' | 'compact'
  refreshMs: number
  navMini: boolean
  activeLayout: string
  layouts: LayoutDef[]
  panels: Record<string, PanelInstance>
  /** 全局最近选中：「点过谁」的记录，给 AI 与命令用；**不再**兜底成容器的显示标的（会把联动组串在一起，见 panelSymbol） */
  selection: SymbolRef | null
}

import {demoState} from './demoLayouts'
export const app=createStore<AppState>({page:'board',theme:'light',density:'standard',upDown:'red-up',refreshMs:35000,navMini:false,selection:null,...demoState()})
export function activeLayout(s: AppState = app.get()): LayoutDef {
  return s.layouts.find(l => l.id === s.activeLayout) ?? s.layouts[0]
}

/** 容器所属联动组；缺省 '1'。 */
export function panelLink(p: PanelInstance): LinkId {
  return p.link ?? '1'
}

/** 容器在哪个布局里：按容器 id 找。读别的页签里的容器（快照、引用）时，按它自己的布局解析联动组，
 *  不能一律拿当前页签——那会把另一套布局的标的串进来。找不到（还没上画布）才退到当前页签。 */
function layoutOfPanel(p: PanelInstance, s: AppState): LayoutDef | undefined {
  return s.layouts.find(l => l.items.some(it => it.i === p.id)) ?? s.layouts.find(l => l.id === s.activeLayout)
}

/** 展台只读桥接：core/stage.ts 加载时注册，避免 appState → stage 循环依赖。
 *  面板落在展台里时，panelSymbol / panelSector 自动读展台自己的独立联动组，与主画布互不串扰。 */
interface StageLinkView {
  panels: Record<string, PanelInstance>
  links: LinkGroups
}
let readStageLinkView: () => StageLinkView | null = () => null

export function registerStageLinkReader(reader: () => StageLinkView | null): void {
  readStageLinkView = reader
}

/** 联动组空着时容器看什么：参照指数。**不再回退到全局选中**——全局选中是「最近点过谁」，
 *  别的组换股会写它，回退过来就等于两组串在一起（WB-018）。 */
export const REF_SYMBOL: SymbolRef = DEFAULT_SYMBOL

/** 容器实际显示的证券：联动组有标的就用它，空组看参照指数；「无」用容器自己的固定标的。
 *  展台容器只读展台自己的独立联动组，绝不串读主画布。 */
export function panelSymbol(p: PanelInstance, s: AppState = app.get()): SymbolRef | null {
  const link = panelLink(p)
  const st = readStageLinkView()
  if (st?.panels[p.id]) {
    if (link !== 'none') {
      return st.links[link]?.symbol ?? p.symbol ?? REF_SYMBOL
    }
    return p.symbol ?? REF_SYMBOL
  }
  if (link !== 'none') {
    const group = layoutOfPanel(p, s)?.links?.[link]
    return group?.symbol ?? REF_SYMBOL
  }
  return p.symbol ?? REF_SYMBOL
}

/** 容器看哪个板块：联动组给的 sector；"无"不看板块。展台容器读展台自己的独立联动组。 */
export function panelSector(p: PanelInstance, s: AppState = app.get()): {bk: string; name: string} | null {
  const link = panelLink(p)
  if (link === 'none') return null
  const st = readStageLinkView()
  if (st?.panels[p.id]) {
    return st.links[link]?.sector ?? null
  }
  return layoutOfPanel(p, s)?.links?.[link]?.sector ?? null
}

let seq = 0
export function newId(prefix: string): string {
  seq += 1
  return `${prefix}${Date.now().toString(36)}${seq}`
}
