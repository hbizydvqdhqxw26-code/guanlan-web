import { useEffect, useLayoutEffect, useRef } from 'react'
import { useFeed, wakeActiveFeeds, type FeedResult } from './feed'

// One subscription per view + selection, regardless of the number of frames.
// A slow table stays mounted. If a newer version arrives in flight the shared
// feed coalesces updates and then reads the most recent committed arguments.
const scheduled = new Set<string>()
export function useVersionedFeed<T>(
  key: string | null,
  version: string | undefined,
  read: () => Promise<FeedResult<T>>,
  timeout: number,
) {
  const latest = useRef(read)
  useLayoutEffect(() => {
    latest.current = read
  })
  const result = useFeed<T>(
    key,
    () => latest.current(),
    () => 0,
    timeout,
  )
  const previous = useRef({ key, version })
  useEffect(() => {
    const last = previous.current
    previous.current = { key, version }
    if (!key || !version || last.key !== key || last.version === version || scheduled.has(key)) return
    scheduled.add(key)
    queueMicrotask(() => {
      scheduled.delete(key)
      wakeActiveFeeds((k) => k === key)
    })
  }, [key, version])
  return result
}
