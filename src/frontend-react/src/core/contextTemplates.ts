import {createStore} from './store'
import type {ContextKind, Stage} from './stageModel'
import {
  extractContextTemplate,
  materializeContextCells,
  parseTemplateMap,
  type ContextTemplateCell,
  type ContextTemplateMap,
} from './contextTemplateModel'

// 个股上下文 / 板块上下文自定义布局模板的 localStorage 持久化与响应式 store。
// 纯逻辑在 contextTemplateModel.ts（单测直跑，不依赖 store/localStorage）。

export {
  extractContextTemplate,
  materializeContextCells,
  parseTemplateMap,
  type ContextTemplateCell,
  type ContextTemplateMap,
}

const STORAGE_KEY = 'wb.contextTemplates.v1'

function readFromStorage(): ContextTemplateMap {
  try {
    if (typeof localStorage === 'undefined') return {}
    return parseTemplateMap(localStorage.getItem(STORAGE_KEY))
  } catch {
    return {}
  }
}

function writeToStorage(map: ContextTemplateMap): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    // 禁用存储或空间满时不阻断交互
  }
}

export const contextTemplates = createStore<ContextTemplateMap>(readFromStorage())

export function loadContextTemplate(kind: ContextKind): ContextTemplateCell[] | null {
  return contextTemplates.get()[kind] ?? null
}

export function hasContextTemplate(kind: ContextKind | undefined): boolean {
  return !!kind && !!contextTemplates.get()[kind]?.length
}

export function saveContextTemplate(kind: ContextKind, st: Stage): void {
  if (!st.items.length) return
  const cells = extractContextTemplate(st)
  contextTemplates.set(prev => {
    const next: ContextTemplateMap = {...prev, [kind]: cells}
    writeToStorage(next)
    return next
  })
}

export function resetContextTemplate(kind: ContextKind): void {
  contextTemplates.set(prev => {
    if (!(kind in prev)) return prev
    const next: ContextTemplateMap = {...prev}
    delete next[kind]
    writeToStorage(next)
    return next
  })
}

/** 仅当当前展台是可自定义的上下文展台（个股/板块）时，把最新结构自动落盘。 */
export function persistStageTemplateIfContext(st: Stage | null): void {
  if (!st?.contextKind || !st.items.length) return
  saveContextTemplate(st.contextKind, st)
}
