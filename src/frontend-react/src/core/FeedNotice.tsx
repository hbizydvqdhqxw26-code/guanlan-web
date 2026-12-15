import { ModalDialog } from '../ui/Dialog'
import { useState, useEffect, useRef, createContext, useContext } from 'react'
import { wakeActiveFeeds, feedStats } from './feed'
import { useScene } from './projection'
import { iso, observationLabels } from './backend'

export type Notice = {
  version: number
  revision?: number
  minuteRevision?: number
  phase?: string
  disconnected?: boolean
  date?: string
  day?: string
  at?: string
  sampleOnly?: boolean
  preferLive?: boolean
  stale?: boolean
  staleCodes?: number
  error?: string
  stockError?: string
  indexError?: string
  limitError?: string
  archiveError?: string
}

// One connection per visible current workspace. A reconnect always receives the latest version.
export const CurrentSession = createContext(false)
export function wakeClosingFeeds() {
  wakeActiveFeeds((key) => /^web:(observe|trend|desk|screen|chart|cycle|pulse|members):/.test(key)
    && key !== 'web:desk:watchlist' && !key.includes('"until":"') && !key.includes('"asof":"'))
}
export function FeedNotice() {
  const active = useContext(CurrentSession)
  const { snapshot, point, notice: latest, setNotice } = useScene()
  const rendered = useRef(snapshot.data?.at)
  rendered.current = snapshot.data?.at
  useEffect(() => {
    let minutes: number | undefined, minuteTimer: number | undefined
    let link: EventSource | undefined,
      last = '', closed = '', timer: number | undefined
    const connect = () => {
      link?.close()
      if (document.hidden) return
      const source = (link = new EventSource('/api/versions'))
      source.onerror = () => {
        if (active && source === link) setNotice((prev) => ({ version: 0, ...prev, disconnected: true }))
      }
      source.onmessage = (ev) => {
        if (source !== link) return
        const n: Notice = JSON.parse(ev.data)
        // A pinned cut can acquire better minutes without moving its clock.
        if (minutes !== n.minuteRevision && (minutes !== undefined || n.minuteRevision)) {
          window.clearTimeout(minuteTimer)
          minuteTimer = window.setTimeout(() => wakeActiveFeeds((key) =>
            /^(web:(observe|trend|desk|chart|cycle|pulse|screen):|sparks:|cons-sparks:)/.test(key)
            && key !== 'web:desk:watchlist'), 90)
        }
        minutes = n.minuteRevision
        if (!active) return
        setNotice(n)
        if (n.date === point.date && n.phase === '已收盘') {
          const id = [n.date, n.at, n.revision].join('|')
          if (id !== closed) {
            if (!closed) window.dispatchEvent(new Event('market-calendar'))
            closed = id
            // Coalesce adjacent commits. An in-flight feed queues one trailing read.
            window.clearTimeout(minuteTimer)
            window.clearTimeout(timer)
            timer = window.setTimeout(wakeClosingFeeds, 60)
          }
          return
        }
        if (n.date && (n.date !== point.date || !n.preferLive)) {
          window.dispatchEvent(new Event('market-calendar'))
          return
        }
        const at = n.at
        if (at && at !== last && at !== rendered.current) {
          performance.clearMarks('quote-received')
          performance.mark('quote-received', { detail: { at } })
          performance.clearMarks('quote-rendered')
          if (last || !feedStats().some((x) => x.key.startsWith('web:observe:') && x.inflight))
            wakeActiveFeeds((k) => k.startsWith('web:observe:'))
        }
        last = at || ''
      }
    }
    connect()
    document.addEventListener('visibilitychange', connect)
    return () => {
      link?.close()
      link = undefined
      window.clearTimeout(timer)
      window.clearTimeout(minuteTimer)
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
  const [open, setOpen] = useState(false)
  const [search,setSearch] = useState('')
  useEffect(()=>setSearch(''),[open,point.date])
  const coverage = s?.market.coverage
  const last = s?.lastCoverage
  const detail = [snapshot.error, notice?.error, notice?.stockError, notice?.indexError, notice?.limitError, notice?.archiveError, s?.archiveError].filter(Boolean)
  const dates = [s?.date, notice?.date, notice?.day]
  const error = snapshot.error || notice?.error || notice?.stockError || notice?.indexError ||
    notice?.limitError
  const warnings = [
    (notice?.archiveError || s?.archiveError) && '归档异常',
    calendarError && '交易日历更新失败',
    dates.some((d) => d && d !== point.date) && '行情日期不一致',
    notice?.disconnected && '行情通知中断，正在重连',
    (notice?.stale ?? (s?.live && s.current === false && (s.phase === '盘中' || s.phase === '午休'))) && '行情已过期',
    !!coverage?.badTime && coverage.badTime + ' 只时间异常',
    (s?.sampleOnly || coverage?.truncated || coverage?.state === 'partial') && '样本不全',
    s?.market.error && '当日日线未到',
    error && (snapshot.error || notice?.error ? '更新失败' : '部分数据待更新'),
  ].filter(Boolean)
  const meta = s?.observation
  const phase = s?.replay ? '回放' : s?.stage || s?.phase
  const covered = coverage?.valid ?? s?.market.traded ?? s?.market.total
  const expected = coverage?.expected
  const daily = s?.closeStatus?.daily
  return (
    <div className="num flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <span className="font-medium text-fg">
        {iso(s?.date || point.date)} {s ? (s.live ? s.end || s.cutoff : s.cutoff) : point.until}
        {s?.replay && s.end && s.end.slice(0,5) !== s.cutoff && ' · 市场数据至 ' + s.end.slice(0,5)}
        {phase && ' · ' + phase}
        {!s && !snapshot.error && ' 读取交易日行情…'}
      </span>
      {s && <>
        <button type="button" className="text-link hover:underline" onClick={()=>setOpen(true)} title="查看覆盖和缺失名单">
          {covered != null ? '已覆盖 ' + covered.toLocaleString('zh-CN') + (expected ? '/' + expected.toLocaleString('zh-CN') : '') : '覆盖详情'}
          {expected && covered != null && expected > covered ? ' · 缺 ' + (expected-covered) : ''}
          {last && s.estimated && last.valid < last.expected ? ' · 收盘快照缺 ' + (last.expected-last.valid) : ''}
        </button>
        <ModalDialog open={open} onOpenChange={setOpen} title="行情覆盖" description={iso(s.date)+' · '+s.cutoff+' · '+(meta ? observationLabels[meta.kind] : phase)}>
          <div className="space-y-3 text-xs">
            <p>有效报价 {covered ?? '—'} / {expected ?? '—'}　涨跌可比 {s.market.total ?? '—'}　停牌 {coverage?.suspended ?? '—'}</p>
            <input className='w-full rounded border border-line bg-panel px-2 py-1' aria-label='搜索覆盖详情' placeholder='输入代码或名称筛选' value={search} onChange={e=>setSearch(e.target.value)}/>
            {[{label:'最近请求失败，原快照保留',rows:s.failedDetails},{label:'当前统计',rows:s.coverageDetails},{label:'最后实时快照 '+(s.lastObservation?.slice(11,19) ?? ''),rows:s.lastDetails}].map(({label,rows})=>({label,rows:rows?.filter(r=>(r.code+' '+r.name+' '+r.reason).toUpperCase().includes(search.trim().toUpperCase()))})).map(({label,rows})=>rows?.length ? (
              <section key={label}>
                <b>{label}</b>
                <table className="tbl mt-2 w-full"><thead><tr><th>证券</th><th>原因</th><th>源时间</th><th>前次</th></tr></thead>
                  <tbody>{rows.slice(0,200).map((r,i)=><tr key={r.code+i}><td>{r.name} {r.code}</td><td>{r.reason}</td><td>{r.stamp?.slice(11) || r.stamp || '—'}</td><td>{r.previous?.slice(11) || '—'}</td></tr>)}</tbody>
                </table>
                {rows.length>200 && <p>共 {rows.length} 条，仅显示前 200 条，输入代码或名称筛选</p>}
              </section>
            ):null)}
            {expected && covered != null && covered<expected && !s.coverageDetails?.length ? <p>本次未留存逐股原因。</p> : null}
            {meta && <p className="break-all text-faint">{meta.source} · 市场 {meta.marketAt || '—'} · 取得 {meta.acquiredAt || '—'} · 版本 {meta.version}</p>}
            {detail.length>0 && <p className="break-all text-warn">{detail.join(' · ')}</p>}
          </div>
        </ModalDialog>
      </>}
      {s?.live && s.phase === '已收盘' && <span>最后观察{daily?.valid ? ' · 正式样本 ' + daily.valid + '/' + daily.expected : ' · 日线待发布'}</span>}
      {!!warnings.length && (
        <strong role="alert" className="rounded-ctl bg-warn-bg px-2 py-1 text-warn ring-1 ring-warn/20">
          {warnings.join(' · ')}
        </strong>
      )}
    </div>
  )
}
