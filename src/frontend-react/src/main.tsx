import { lazy, Suspense } from 'react'
import { blindRun, chartSelection, resumeChart, openChart } from './panels/superchart/open'
const ChartHost = lazy(() => import('./panels/superchart'))
import { useState, useEffect, useLayoutEffect, useContext } from 'react'
import './panels'
import './commands/canvas'
import './commands/layout'
import './commands/link'
import './commands/nav'
import './commands/panelView'
import './commands/stage'
import { Canvas } from './canvas/Canvas'
import { MaximizeHost } from './canvas/MaximizeHost'
import { StageHost } from './canvas/StageHost'
import { LayoutCenter, openLayoutCenter } from './canvas/LayoutCenter'
import { PanelLibrary } from './canvas/PanelLibrary'
import { addBlank } from './canvas/fill'
import { ToastHost } from './shell/ToastHost'
import { LayoutTabs } from './shell/LayoutTabs'
import { Search } from './shell/Search'
import { ReplaySlider } from './shell/ReplaySlider'
import { app } from './core/appState'
import { useStore } from './core/store'
import { hydrate, startAutoSave, saveState } from './core/persist'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Sun, Moon, X, RefreshCw } from 'lucide-react'
import './styles/base.css'
import { backend, iso, type Calendar, type Point } from './core/backend'
import { Context, useMarket, type Pick } from './core/projection'
import { wakeActiveFeeds } from './core/feed'
import { queryClient } from './core/queryClient'
import { Members, type Sample } from './views/Members'

import { ObservationArchive } from './shell/ObservationArchive'
import { FeedNotice, CurrentSession, wakeClosingFeeds } from './core/FeedNotice'
function Workspace() {
  return (
    <>
      <div className="flex min-h-0 flex-1">
        <PanelLibrary />
        <Canvas />
      </div>
      <MaximizeHost />
      <StageHost />
      <LayoutCenter />
      <ToastHost />
    </>
  )
}
function Market({ point, change, calendarError }: { point: Point; change: (day: string) => void; calendarError: string }) {
  const cursor = useStore(blindRun, (s) => s?.point)
  const scene = useMarket(cursor ?? point, !!cursor, useContext(CurrentSession))
  const chart = useStore(chartSelection, (s) => s)
  const [selection, show] = useState<Sample | null>(null)
  useEffect(() => show(null), [point.date, point.until])
  const pick: Pick = (title, rows, base, date) => show({ title, rows, base, date })
  return (
    <Context.Provider value={{ ...scene, blind: !!cursor, pick, change, calendarError }}>
      {!cursor && (
        <div className="flex shrink-0 items-center gap-3 px-4 py-1 text-xs text-muted">
          <FeedNotice key={point.date + (point.until ?? '')} />
          {!chart && <Search />}
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {!cursor && <Workspace />}
        {chart && (
          <Suspense fallback={<div className="absolute inset-0 z-50 bg-panel p-6">加载超级图表…</div>}>
            <ChartHost />
          </Suspense>
        )}
      </div>
      {!cursor && scene.snapshot.data && selection && (
        <Members key={selection.title} sample={selection} close={() => show(null)} icon={<X size={16} />} />
      )}
    </Context.Provider>
  )
}
function readPoint() {
  const p = new URLSearchParams(location.search)
  return { date: p.get('date') || '', until: p.get('until') || undefined }
}
function App() {
  const cursor = useStore(blindRun, (s) => s?.point)
  const layouts = useStore(app, (s) => s.layouts),
    active = useStore(app, (s) => s.activeLayout)
  useEffect(() => {
    chartSelection.set(null)
  }, [active])
  useEffect(() => {
    const code = new URLSearchParams(location.search).get('chart')?.toUpperCase()
    if (code && /^[0-9]{6}\.(SH|SZ|BJ)$/.test(code)) {
      const item = { code, name: code }
      const { date, until } = readPoint()
      openChart(item, [item], '个股', date, until)
    }
  }, [])
  const saved = useStore(saveState, (s) => s.status)
  const [calendar, setCalendar] = useState<Calendar>()
  const [selected, select] = useState(readPoint)
  const [dark, toggle] = useState(localStorage.getItem('market-theme') === 'dark')
  const [version, refresh] = useState(0)
  const [err, error] = useState('')
  useEffect(() => {
    const back = () => select(readPoint())
    window.addEventListener('popstate', back)
    let disposed = false
    const update = async () => {
      if (blindRun.get() || document.hidden || document.querySelector('dialog[open]')) return
      try {
        const c = await backend().calendar(!calendar)
        if (disposed) return
        setCalendar(c)
        error('')
        if (
          calendar?.date === c.date &&
          (calendar.phase !== c.phase || calendar.preferLive !== c.preferLive || calendar.stage !== c.stage || JSON.stringify(calendar.closeStatus) !== JSON.stringify(c.closeStatus)) &&
          !selected.until &&
          (!selected.date || selected.date === c.date)
        ) {
          if (c.phase === '已收盘') wakeClosingFeeds()
          else wakeActiveFeeds((key) => key.startsWith('web:observe:'))
        }
      } catch (e) {
        if (!disposed) error(String(e))
      }
    }
    if (!calendar || (calendar.phase === '已收盘' && !calendar.closeStatus)) void update()
    document.addEventListener('visibilitychange', update)
    window.addEventListener('market-calendar',update)
    const timer = setInterval(update,60000)
    return () => {
      disposed = true
      clearInterval(timer)
      window.removeEventListener('market-calendar',update)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('popstate', back)
    }
  }, [selected.date, selected.until, calendar?.preferLive, calendar?.date, calendar?.stage, calendar?.closeStatus])
  useLayoutEffect(() => {
    app.set((s) => ({ ...s, theme: dark ? 'dark' : 'light' }))
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    localStorage.setItem('market-theme', dark ? 'dark' : 'light')
  }, [dark])
  if (!calendar) return <div className="grid h-full place-items-center">{err || '读取交易日历…'}</div>
  const point = { ...selected, date: selected.date || calendar.date }
  const i = calendar.days.indexOf(point.date)
  const change = (date: string, until?: string) => {
    const params = new URLSearchParams(location.search)
    if (date === calendar.date && until && until > calendar.cutoff) until = available.at(-1)
    if (date) params.set('date', date)
    else params.delete('date')
    if (until) params.set('until', until)
    else params.delete('until')
    history.pushState(null, '', '/' + (params.size ? '?' + params : ''))
    select({ date, until })
  }
  const available = calendar.slots.filter((k) => k <= calendar.cutoff)
  const slots = point.date === calendar.date ? available : calendar.slots
  return (
    <div className="flex h-full flex-col">
      <header className="flex min-h-12 flex-wrap items-center gap-2 border-b border-line bg-panel px-4 py-2">
        <strong className="mr-2 text-[15px] font-semibold tracking-wider">观澜</strong>
        {cursor ? (
          <>
            <strong className="text-accent" data-blind-point="">
              {iso(cursor.date)} {cursor.until ?? '收盘'} · 历史盲训
            </strong>
            <span className="text-muted">已隔离来源名单与工作台，搜索可切股</span>
            <button className="btn ml-auto" onClick={() => blindRun.set(null)}>
              退出盲训
            </button>
          </>
        ) : (
          <>
            <LayoutTabs layouts={layouts} active={active} />
            <button className="btn" onClick={() => void addBlank()}>
              ＋ 容器
            </button>
            <button className="btn" onClick={() => resumeChart()}>
              超级图表
            </button>
            <button className="btn" onClick={() => openLayoutCenter()}>
              布局中心
            </button>
            <span className="text-xs text-muted">
              {saved === 'saved' ? '已保存' : saved === 'error' ? '保存失败' : '保存中'}
            </span>

            <div className="num ml-auto flex items-center gap-1">
              <button
                aria-label="上一交易日"
                disabled={i < 0 || i + 1 >= calendar.days.length}
                className="ib"
                onClick={() => change(calendar.days[i + 1], point.until)}
              >
                <ChevronLeft size={14} />
              </button>
              <select
                aria-label="交易日"
                className="rounded-ctl bg-tile px-2 py-1"
                value={point.date}
                onChange={(e) => change(e.target.value, point.until)}
              >
                {calendar.days.map((day) => (
                  <option key={day} value={day}>
                    {iso(day)}
                  </option>
                ))}
              </select>
              <button
                aria-label="下一交易日"
                disabled={i <= 0}
                className="ib"
                onClick={() => change(calendar.days[i - 1], point.until)}
              >
                <ChevronRight size={14} />
              </button>
            </div>
            <button
              className={point.until ? 'btn btn-pri' : 'btn'}
              aria-expanded={!!point.until}
              aria-controls={point.until ? 'market-replay' : undefined}
              disabled={!point.until && !slots.length}
              title={!point.until && !slots.length ? '尚无可回放的观察时点' : undefined}
              onClick={() => point.until
                ? change(point.date === calendar.date ? '' : point.date)
                : change(point.date, slots.at(-1))}
            >
              {point.until ? '关闭回放' : '回放'}
            </button>
            <ObservationArchive key={point.date} date={point.date}
              rebuild={slots.length ? () => change(point.date, slots.at(-1)) : undefined} />
            <button className="px-2 text-link" onClick={() => change('')}>
              最新交易日
            </button>
            <button className="ib" aria-label="刷新" onClick={() => refresh((x) => x + 1)}>
              <RefreshCw size={15} />
            </button>
            <button className="ib" aria-label="切换主题" onClick={() => toggle(!dark)}>
              {dark ? <Sun size={15} /> : <Moon size={15} />}
            </button>
          </>
        )}
      </header>
      {!cursor && point.until && (
        <ReplaySlider key={point.date} slots={slots} until={point.until} onCommit={(time) => change(point.date, time)} />
      )}
      <CurrentSession.Provider value={(!!calendar.preferLive || calendar.phase === '已收盘') && point.date === calendar.date && !point.until}>
        <Market key={version} point={point} change={(d) => change(d)} calendarError={err} />
      </CurrentSession.Provider>
    </div>
  )
}
hydrate()
startAutoSave()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <App />
  </QueryClientProvider>,
)
