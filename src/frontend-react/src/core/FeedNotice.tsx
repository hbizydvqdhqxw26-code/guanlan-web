import { useEffect, useState, useRef, createContext, useContext } from 'react'
import { wakeActiveFeeds, feedStats } from './feed'
import { useScene } from './projection'

type Notice = {
  version: number
  date?: string
  at?: string
  sampleAt?: string
  sampleReceived?: boolean
  samplePublishedMs?: number
  phase?: string
  preferLive?: boolean
  publishedMs?: number
  stale?: boolean
  end?: string
  stError?: string
  level1Gaps?: number
  staleCodes?: number
  error?: string
  indexError?: string
  limitError?: string
  priorError?: string
  minute?: { time: string; covered?: number; error?: string; swError?: string }
}

// One connection per visible current workspace. A reconnect always receives the latest version.
export const CurrentSession = createContext(false)
export function FeedNotice() {
  const active = useContext(CurrentSession)
  const { snapshot, point } = useScene()
  const [notice, set] = useState<Notice>()
  const [lost, offline] = useState(false)
  const rendered = useRef(snapshot.data?.at)
  rendered.current = snapshot.data?.at
  useEffect(() => {
    if (!active) return
    let link: EventSource | undefined,
      last = '',
      closed = ''
    const connect = () => {
      link?.close()
      if (document.hidden) return
      const source = (link = new EventSource('/api/versions'))
      source.onerror = () => offline(true)
      source.onmessage = (ev) => {
        if (source !== link) return
        const n: Notice = JSON.parse(ev.data)
        offline(false)
        set(n)
        if (n.date && (n.date !== point.date || !n.preferLive)) {
          window.dispatchEvent(new Event('market-calendar'))
          return
        }
        const at = n.sampleAt ?? n.at
        if (at && at !== last && at !== rendered.current) {
          performance.clearMarks('quote-received')
          performance.mark('quote-received', { detail: { at, published: n.sampleAt ? n.samplePublishedMs : n.publishedMs } })
          performance.clearMarks('quote-rendered')
          if (last || !feedStats().some((x) => x.key.startsWith('web:observe:') && x.inflight))
            wakeActiveFeeds((k) => k.startsWith('web:observe:'))
        }
        const minute = n.minute?.time && n.minute.time + String(n.minute.covered ?? '')
        if (minute && closed !== minute && rendered.current && last) {
          wakeActiveFeeds((k) => k.startsWith('web:pulse:') || k.includes('"group":"sw"'))
        }
        if (minute) closed = minute
        last = at || ''
      }
    }
    connect()
    document.addEventListener('visibilitychange', connect)
    return () => {
      link?.close()
      document.removeEventListener('visibilitychange', connect)
    }
  }, [active, point.date])
  useEffect(() => {
    if (!active || !snapshot.data?.at) return
    const id = requestAnimationFrame(() => {
      performance.clearMarks('quote-rendered')
      performance.mark('quote-rendered', { detail: { at: snapshot.data?.at } })
      performance.clearMarks('quote-received')
    })
    return () => cancelAnimationFrame(id)
  }, [active, snapshot.data?.at])
  if (!snapshot.data && !lost && (!active || !notice?.error)) {
    return <span>{snapshot.error || '读取交易日行情…'}</span>
  }
  if (!active) return null
  const warning = lost
    ? '通知中断，正在重连'
    : notice?.error ||
      (notice?.stale ? '源行情已过期' : notice?.stError || notice?.indexError || notice?.limitError || notice?.priorError)
  return (
    <span
      data-quote-frame={snapshot.data?.at}
      data-quote-version={notice?.version}
      className={warning ? 'text-warn' : 'text-muted'}
      title={notice?.minute?.error || '行情版本由服务发布，分钟按实际返回时点更新'}
    >
      {notice?.sampleAt ? (lost ? '部分行情 · 通知中断' : notice.sampleReceived ? '部分行情' : '更新失败 · 保留上次样本') : warning ? (notice?.at ? '保留上次结果 ' + (notice.end ?? '') : '市场行情尚不可用') + ' · ' + warning : notice?.at ? '行情 v' + notice.version : '等待首帧'}
      {!!notice?.level1Gaps && ' · 盘口缺项 ' + notice.level1Gaps + ' 家'}
      {!!notice?.staleCodes && ' · 滞后或异日 ' + notice.staleCodes + ' 家'}
      {notice?.minute?.error
        ? ' · 闭合分钟缺失'
        : notice?.minute?.covered
          ? ' · 分钟 ' + notice.minute.time + ' / ' + notice.minute.covered
          : ''}
    </span>
  )
}
