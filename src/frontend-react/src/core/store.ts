import {useSyncExternalStore} from 'react'

// 最小外部状态容器：zustand 装不上时的替代。只放可序列化的数据，便于交给模型读。
export interface Store<T> {
  get(): T
  set(next: T | ((prev: T) => T)): void
  subscribe(fn: () => void): () => void
}

export function createStore<T>(initial: T): Store<T> {
  let state = initial
  const subs = new Set<() => void>()
  return {
    get: () => state,
    set(next) {
      const v = typeof next === 'function' ? (next as (p: T) => T)(state) : next
      if (Object.is(v, state)) return
      state = v
      subs.forEach(fn => fn())
    },
    subscribe(fn) {
      subs.add(fn)
      return () => { subs.delete(fn) }
    },
  }
}

/** selector 必须返回 state 里已有的引用或原始值，不能每次新建对象。 */
export function useStore<T, S>(store: Store<T>, selector: (s: T) => S): S {
  return useSyncExternalStore(store.subscribe, () => selector(store.get()), () => selector(store.get()))
}
