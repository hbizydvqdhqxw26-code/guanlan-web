import {createStore} from './store'

// 从组件库往画布里拖（卡 1）：拖的是哪一类组件、这一次有没有落成。
// 松手后没落成才出提示（落点由 Canvas 判断：格子就填/换，画布空处就在鼠标处新建一格）。
// 落点描边与「替换为 X」是旧派单带来的表现，用户没要过，已撤（R-WB-023 之后随主会话要求）。

/** 拖拽携带的类型；dataTransfer 里也放一份（跨窗口/浏览器默认行为更稳）。 */
export const LIB_MIME = 'application/x-wb-lib'

export const libDrag = createStore<{
  /** 正在拖的组件类型；没在拖就是 null */
  type: string | null
  /** 这一次拖拽有没有落成（dragend 用它决定出不出提示） */
  dropped: boolean
}>({type: null, dropped: false})

export function startLibDrag(type: string): void {
  libDrag.set({type, dropped: false})
}

export function markDropped(): void {
  libDrag.set(s => ({...s, dropped: true}))
}

/** 拖拽结束（成或没成）：清掉类型；没落成时返回当时拖的组件类型，调用方据此提示。 */
export function endLibDrag(): string | null {
  const s = libDrag.get()
  libDrag.set({type: null, dropped: false})
  return s.dropped ? null : s.type
}
