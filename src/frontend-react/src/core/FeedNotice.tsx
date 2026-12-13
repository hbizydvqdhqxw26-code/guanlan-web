import { useEffect, useRef, createContext, useContext } from 'react'
import { wakeActiveFeeds, feedStats } from './feed'
import { useScene } from './projection'
import { iso } from './backend'

export type Notice = {
  version: number
  disconnected?: boolean
  date?: string
  day?: string
  at?: string
  sampleAt?: string
  preferLive?: boolean
  stale?: boolean
  staleCodes?: number
  error?: string
  stockError?: string
  indexError?: string
  limitError?: string
  minute?: { time: string; covered?: number; error?: string; swError?: string }
}

// One connection per visible current workspace. A reconnect always receives the latest version.
export const CurrentSession = createContext(false)
export function FeedNotice() {
  const active = useContext(CurrentSession)
  const { snapshot, point, notice: latest, setNotice } = useScene()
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
      source.onerror = () => {
        if (source === link) setNotice((prev) => ({ version: 0, ...prev, disconnected: true }))
      }
      source.onmessage = (ev) => {
        if (source !== link) return
        const n: Notice = JSON.parse(ev.data)
        setNotice(n)
        if (n.date && (n.date !== point.date || !n.preferLive)) {
          window.dispatchEvent(new Event('market-calendar'))
          return
        }
        const at = n.sampleAt ?? n.at
        if (at && at !== last && at !== rendered.current) {
          performance.clearMarks('quote-received')
          performance.mark('quote-received', { detail: { at } })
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
      link = undefined
      document.removeEventListener('visibilitychange', connect)
    }
  }, [active, point.date, setNotice])
  useEffect(() => {
    if (!active || !snapshot.data?.at) return
    const id = requestAnimationFrame(() => {
      performance.clearMarks('quote-rendered')
      performance.mark('quote-rendered', { detail: { at: snapshot.data?.at } })
      performance.clearMarks('quote-received')
    })
    return () => cancelAnimationFrame(id)
  }, [active, snapshot.data?.at])
  const s = snapshot.data
  const notice = active ? latest ?? s?.feed : s?.feed
  return (
    <div role="status" data-quote-frame={s?.at} data-quote-version={notice?.version}
      className="num flex flex-wrap items-center gap-x-3 gap-y-1">
      <MarketAlerts />
    </div>
  )
}

// The workstation and fullscreen chart share the same clock and coverage.
export function MarketAlerts() {
  const { snapshot, point, streamStatus, calendarError } = useScene()
  const s = snapshot.data
  const notice = streamStatus ?? s?.feed
  const coverage = s?.market.coverage
  const dates = [s?.date, notice?.date, notice?.day]
  const error = snapshot.error || notice?.error || notice?.stockError || notice?.indexError ||
    notice?.limitError || notice?.minute?.error || notice?.minute?.swError
  const warnings = [
    calendarError && '交易日历更新失败',
    dates.some((d) => d && d !== point.date) && '行情日期不一致',
    notice?.disconnected && '行情通知中断，正在重连',
    (notice?.stale || (s?.live && s.current === false && (s.phase === '盘中' || s.phase === '午休'))) && '行情已过期',
    !!notice?.staleCodes && '部分报价滞后或异日',
    (s?.sampleOnly || coverage?.truncated || coverage?.state === 'partial' || notice?.sampleAt) && '样本不全',
    s?.market.error && '当日日线未到',
    error && ('更新失败 · ' + error),
  ].filter(Boolean)
  const phase = s?.replay ? '回放' : s?.stage || s?.phase
  const covered = coverage?.valid ?? s?.market.traded ?? s?.market.total
  const expected = coverage?.expected
  return (
    <div className="num flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <span className="font-medium text-fg">
        {iso(s?.date || point.date)} {s ? (s.live ? s.end || s.cutoff : s.cutoff) : point.until}
        {phase && ' · ' + phase}
        {!s && !snapshot.error && ' 读取交易日行情…'}
      </span>
      {covered != null && <span>已覆盖 {covered.toLocaleString('zh-CN')}{expected ? '/' + expected.toLocaleString('zh-CN') : ''}</span>}
      {!!warnings.length && (
        <strong role="alert" className="rounded-ctl bg-warn-bg px-2 py-1 text-warn ring-1 ring-warn/20">
          {warnings.join(' · ')}
        </strong>
      )}
    </div>
  )
}
