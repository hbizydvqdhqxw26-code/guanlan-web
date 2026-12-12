// AI 展台的运行态（《AI展台》FR-02、FR-05、FR-06）。
//
// 展台是**不存档的临时布局**：结构与 LayoutDef 相同（items、links），容器实例另放 stage.panels
// （id 带 st_ 前缀），与用户画布的 app.panels 完全分开。本文件是这份状态的唯一读写处：
//   · 展台命令（commands/stage.ts）写这里，不写 app.layouts / app.panels；
//   · chart.* / table.* 等命令经 findPanel / updatePanel 也能作用在展台容器上（真组件）；
//   · 自己的撤销栈（stageUndo）与用户画布的撤销历史（core/commands.ts 的 opsLog）互不可见，
//     关闭展台时一起清掉（FR-06）。
// 纯计划与几何在 core/stageModel.ts（可单测）；这里只做 store 与归属判定。

import {app, newId, registerStageLinkReader, type GridItem, type LinkGroups, type PanelInstance} from './appState'
import {createStore} from './store'
import {cellsOf, type ContextKind, type ContextMeta, type Stage, type StageDef, type StageUndoEntry} from './stageModel'

export type {ContextKind, ContextMeta, Stage, StageDef, StageUndoEntry}

/** 同一时间只有一个展台；null = 没开。 */
export const stage = createStore<Stage | null>(null)

registerStageLinkReader(() => stage.get())

/** 展台自己的撤销栈（FR-06）：每次改动前压一份快照，关闭时清空。 */
export const stageUndo = createStore<StageUndoEntry[]>([])

/** 最近一次关掉的展台定义：消息里的「重新打开展台」按它重开（重开按当前数据取数）。 */
export const stageClosed = createStore<StageDef | null>(null)

export function isStagePanel(id: string): boolean {
  return !!stage.get()?.panels[id]
}

/** 命令解析容器：展台优先，其次用户画布。两处都不存在返回 undefined（调用方如实报「没有容器」）。 */
export function findPanel(id: string): PanelInstance | undefined {
  const st = stage.get()
  const inStage = st?.panels[id]
  if (inStage) return inStage
  return app.get().panels[id]
}

/** 容器实例的唯一写回口：谁的容器写回谁那份 store。
 *  chart.* 的标注、panel.setParams、panel.setSymbol 共用它——展台容器不能被写进用户画布的 panels。 */
export function updatePanel(next: PanelInstance): boolean {
  const st = stage.get()
  if (st?.panels[next.id]) {
    stage.set(s => (s ? {...s, panels: {...s.panels, [next.id]: next}} : s))
    return true
  }
  if (app.get().panels[next.id]) {
    app.set(s => ({...s, panels: {...s.panels, [next.id]: next}}))
    return true
  }
  return false
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

/** 改动前压一份快照（stage.update / 展台内拖动缩放 / 删除展台容器共用）。 */
export function pushStageUndo(): void {
  const st = stage.get()
  if (st) pushStageUndoOf(st)
}

/** 压一份指定快照：命令改完才知道它动的是展台时（core/commands.ts 按 panelId 归属），
 *  改动前先 clone 一份，成功后用它补记——用户画布的操作记录与撤销栈不受影响（FR-06）。 */
export function pushStageUndoOf(prev: Stage): void {
  const entry: StageUndoEntry = {title: prev.title, items: clone(prev.items), panels: clone(prev.panels)}
  stageUndo.set(list => [...list.slice(-49), entry])
}

/** 撤销展台的最后一次改动：只动展台，用户画布的撤销历史不受影响。 */
export function undoStage(): boolean {
  const list = stageUndo.get()
  const entry = list[list.length - 1]
  if (!entry) return false
  stageUndo.set(list.slice(0, -1))
  stage.set(s => (s ? {...s, title: entry.title, items: entry.items, panels: entry.panels} : s))
  return true
}

/** 打开/替换展台（已有展台时整份换成新的，旧的定义由调用方留在消息上）。 */
export function openStage(next: Stage): void {
  stageUndo.set([])
  stage.set(next)
}

export function closeStage(): Stage | null {
  const st = stage.get()
  if (!st) return null
  stageClosed.set(stageDefOf(st))
  stageUndo.set([])
  stage.set(null)
  return st
}

/** 展台内拖动/缩放的提交（StageHost 用）：几何由库压紧后整份写回，进自己的撤销栈。 */
export function setStageItems(items: GridItem[]): void {
  const st = stage.get()
  if (!st) return
  const same = items.length === st.items.length && items.every((it, i) => {
    const a = st.items[i]
    return a && a.i === it.i && a.x === it.x && a.y === it.y && a.w === it.w && a.h === it.h
  })
  if (same) return
  pushStageUndo()
  stage.set(s => (s ? {...s, items} : s))
}

/** 展台定义（消息里留的那一份；不存数据，重开时重新取当前数据）。 */
export function stageDefOf(st: Stage): StageDef {
  const links: Record<string, string> = {}
  for (const [g, group] of Object.entries(st.links)) {
    if (group?.symbol?.code) links[g] = group.symbol.code
  }
  return {title: st.title, cells: cellsOf(st), links, messageId: st.messageId}
}

/** 更新展台自己的独立联动组（与主画布完全隔离）。 */
export function updateStageLinks(fn: (links: LinkGroups) => LinkGroups): LinkGroups | null {
  const st = stage.get()
  if (!st) return null
  const prev = st.links
  stage.set(s => (s ? {...s, links: fn(s.links)} : s))
  return prev
}

/** 展台容器 id 的生成口：st_ 前缀，与用户画布容器分开（FR-02）。 */
export function newStagePanelId(): string {
  return newId('st_')
}
