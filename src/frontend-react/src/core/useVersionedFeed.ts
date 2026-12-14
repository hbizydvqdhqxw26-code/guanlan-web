import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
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
  versionOf?: (data: T) => string | undefined,
) {
  // A dormant observer can still retry during the tab-switch grace period.
  // Keep its reader bound to its own selection, even after a symbol switch.
  const latest = useMemo(() => ({ current: read }), [key])
  useLayoutEffect(() => {
    latest.current = read
  })
  const result = useFeed<T>(
    key,
    () => latest.current(),
    () => 0,
    timeout,
  )
  const previous = useRef<{ key: string | null; version?: string }>({ key: null })
  useEffect(() => {
    const last = previous.current
    // A remounted desk may inherit a pending request from the previous layout.
    // Compare its returned version before deciding whether a new read is needed.
    if (last.key !== key && version && versionOf && result.refreshing) return
    previous.current = { key, version }
    if (!key || (!version && !versionOf) || scheduled.has(key)) return
    if (last.key === key) {
      if (last.version === version) return
    } else if (!version || !versionOf || !result.data || versionOf(result.data) === version) return
    scheduled.add(key)
    queueMicrotask(() => {
      scheduled.delete(key)
      wakeActiveFeeds((k) => k === key)
    })
  }, [key, version, result.refreshing])
  return result
}
