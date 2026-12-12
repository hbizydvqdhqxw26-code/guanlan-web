import {createStore} from './store'

// 短提示（规范 v2.1 §11.2）：删除这类可撤销的动作做完要留一条 5 秒的条子，条子上带「撤销」，
// 撤销是真的恢复快照，不是只提示成功。提示条不抢焦点（组件挂载时不 focus）。

export type ToastTone = 'info' | 'warn' | 'error'
export interface ToastAction {
  label: string
  run: () => void
}
export interface ToastItem {
  id: number
  text: string
  tone: ToastTone
  action?: ToastAction
}

export const toasts = createStore<ToastItem[]>([])

let seq = 0
const timers = new Map<number, ReturnType<typeof setTimeout>>()

/** 出一条提示。带动作的默认留 5 秒（规范 v2.1 §11.2），普通提示 3.5 秒。 */
export function showToast(text: string, opts: {tone?: ToastTone; action?: ToastAction; ms?: number} = {}): number {
  seq += 1
  const id = seq
  const item: ToastItem = {id, text, tone: opts.tone ?? 'info', action: opts.action}
  toasts.set(list => [...list, item].slice(-3))
  const ms = opts.ms ?? (opts.action ? 5000 : 3500)
  if (ms > 0) timers.set(id, setTimeout(() => dismissToast(id), ms))
  return id
}

export function dismissToast(id: number): void {
  const t = timers.get(id)
  if (t) {
    clearTimeout(t)
    timers.delete(id)
  }
  toasts.set(list => list.filter(x => x.id !== id))
}

/** 点「撤销」这类动作：先收条子再执行，避免动作失败时条子已经过期。 */
export function runToastAction(id: number): void {
  const item = toasts.get().find(x => x.id === id)
  dismissToast(id)
  item?.action?.run()
}
