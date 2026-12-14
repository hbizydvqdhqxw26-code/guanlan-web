import { useMemo, useLayoutEffect, useRef } from 'react'
import type { WatchBook, WatchSpec } from '../../core/desk'
import { useFeed, refreshActiveFeed, rescheduleFeeds, peekFeed } from '../../core/feed'
import { useScene } from '../../core/projection'
import { boardQuery, members, type MemberList } from './members'

// Definition changes and replay cursors take effect immediately. The moving live
// version is sampled by the shared observer, independently of quote rendering.
export function useMembers(book: WatchBook, board: WatchSpec | undefined, automatic: boolean) {
  const { point, snapshot } = useScene()
  const source = board?.screen.scope
  const group = book.groups.find((g) => g.id === source?.groupId)
  const missing = source?.kind === 'group' && !group
  const partition = JSON.stringify([board?.id, point.date, point.until, !!point.asof])
  const key =
    board && snapshot.data && !missing ? 'web:members:' + JSON.stringify([partition, board.screen, group?.codes]) : null
  const auto = useRef(automatic)
  useLayoutEffect(() => {
    auto.current = automatic
    if (key) rescheduleFeeds(key)
  }, [automatic])
  const latest = useMemo(() => ({ current: point }), [key])
  useLayoutEffect(() => {
    latest.current = point
  })
  const feed = useFeed(
    key,
    async () => {
      const prior = key ? peekFeed<MemberList>(key).data : null
      if (prior?.asof && prior.asof === latest.current.asof)
        return { data: prior, asOf: prior.date + ' ' + prior.cutoff }
      const data = await members(boardQuery(board!, book.groups), latest.current)
      return { data, asOf: data.date + ' ' + data.cutoff }
    },
    () => (auto.current && latest.current.asof ? 60000 : 0),
    3600000,
  )
  const last = useRef<{ partition: string; data: MemberList }>(undefined)
  useLayoutEffect(() => {
    if (feed.data) last.current = { partition, data: feed.data }
  }, [feed.data, partition])
  const previous = last.current?.partition === partition ? last.current.data : undefined
  return {
    ...feed,
    data: missing ? null : (feed.data ?? previous),
    error: missing ? '来源分组不存在，请编辑条件' : !snapshot.data ? snapshot.error : feed.error,
    refresh: () => {
      if (key) refreshActiveFeed(key)
      else if (!missing && snapshot.error && snapshot.key) refreshActiveFeed(snapshot.key)
    },
  }
}
