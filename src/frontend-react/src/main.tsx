import { lazy, Suspense } from 'react'
import { blindRun, chartSelection, resumeChart, openChart } from './panels/superchart/open'
const ChartHost = lazy(() => import('./panels/superchart'))
import { useState, useEffect, useLayoutEffect } from 'react'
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
import { app } from './core/appState'
import { useStore } from './core/store'
import { hydrate, startAutoSave, saveState } from './core/persist'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Sun, Moon, X, RefreshCw } from 'lucide-react'
import './styles/base.css'
import { backend, iso, type Calendar, type Point } from './core/backend'
import { Context, useMarket, useScene, type Pick } from './core/projection'
import { wakeActiveFeeds } from './core/feed'
import { queryClient } from './core/queryClient'
import { Members, type Sample } from './views/Members'

function Workspace() {
  const { snapshot, process, trend, pick } = useScene()
  const s = snapshot.data,
    p = process.data
  return (
    <>
      <div className="num flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-1 text-[11.5px] text-muted" role="status">
        {s ? (
          <>
            <b className="font-medium text-fg">
              {iso(s.date)} {s.live ? s.start + '–' + s.end : s.cutoff} ·{' '}
              {s.postPending
                ? '已收盘，盘后待齐'
                : s.live && !s.current
                  ? '非当前报价'
                  : s.replay
                    ? '回放'
                    : s.phase === '休市' || s.phase === '盘前'
                      ? s.phase + ' · 上日收盘'
                      : s.phase}
            </b>
            {snapshot.error && <span className="text-warn">更新失败 · 保留上次报价 {snapshot.error}</span>}
            <span>{s.market.total.toLocaleString('zh-CN')} 家有效成交</span>
            <span>
              {s.estimated
                ? '限价推算 ' + s.limitCoverage + ' 家 · ' + (s.replay ? '含 ST' : '不含 ST') + ' · 非正式池'
                : '盘后正式池 · 不含 ST'}
            </span>
            <span>
              {process.error ||
                p?.unavailable ||
                (p ? `15 分钟重算 · ${p.returnedCodes} / ${p.requestedCodes}` : '全市场分钟重算中，首次约需一分钟')}
            </span>
            {!!p?.differences?.length && (
              <button
                className="text-link"
                title="按行情源原始时间戳比较，15:00 之后的记录不回填。点击查看日线与分钟末价。"
                onClick={() => pick('15:00 末价与日线不同', p.differences!)}
              >
                {p.differences.length} 股分钟末价与日线不同
              </button>
            )}
            <Search />
            <span title={'请求 ' + s.requested}>Tushare · 上海时间</span>
          </>
        ) : (
          snapshot.error || '读取交易日行情…'
        )}
      </div>
      <div className="flex min-h-0 flex-1">
        <PanelLibrary />
        <Canvas />
      </div>
      <MaximizeHost />
      <StageHost />
      <LayoutCenter />
      <ToastHost />
      <footer className="flex flex-wrap items-center gap-x-5 border-t border-line px-4 py-1.5 text-[11px] text-muted">
        <span>{trend.error || '指数、沪深成交每分钟 · 中位与触板按 15 分钟末，含 ST'}</span>
        <span>触板未封按累计最高价与末价判断，与正式炸板池分列</span>
        <span className="ml-auto">连板基数取上日正式涨停池</span>
      </footer>
    </>
  )
}
function Market({ point, change }: { point: Point; change: (day: string) => void }) {
  const cursor = useStore(blindRun, (s) => s?.point)
  const scene = useMarket(cursor ?? point, !!cursor)
  const chart = useStore(chartSelection, (s) => s)
  const [selection, show] = useState<Sample | null>(null)
  const pick: Pick = (title, rows, base, date) => show({ title, rows, base, date })
  return (
    <Context.Provider value={{ ...scene, blind: !!cursor, pick, change }}>
      {!cursor && <Workspace />}
      {chart && (
        <Suspense fallback={<div className="fixed inset-0 z-50 bg-panel p-6">加载超级图表…</div>}>
          <ChartHost />
        </Suspense>
      )}
      {!cursor && selection && (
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
        const c = await backend().calendar()
        if (disposed) return
        setCalendar(c)
        error('')
        if (
          calendar?.date === c.date &&
          (c.preferLive || calendar.preferLive) &&
          !selected.until &&
          (!selected.date || selected.date === c.date)
        ) {
          wakeActiveFeeds((key) => key.startsWith('web:observe:'))
        }
      } catch (e) {
        if (!disposed) error(String(e))
      }
    }
    if (!calendar) void update()
    document.addEventListener('visibilitychange', update)
    const timer = setInterval(update, calendar?.preferLive ? 35000 : 60000)
    return () => {
      disposed = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('popstate', back)
    }
  }, [selected.date, selected.until, calendar?.preferLive, calendar?.date])
  useLayoutEffect(() => {
    app.set((s) => ({ ...s, theme: dark ? 'dark' : 'light' }))
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    localStorage.setItem('market-theme', dark ? 'dark' : 'light')
  }, [dark])
  if (!calendar) return <div className="grid h-full place-items-center">{err || '读取交易日历…'}</div>
  const point = { ...selected, date: selected.date || calendar.date }
  const i = calendar.days.indexOf(point.date)
  const change = (date: string, until?: string) => {
    const params = new URLSearchParams()
    if (date === calendar.date && until && until > calendar.cutoff) until = undefined
    if (date) params.set('date', date)
    if (until) params.set('until', until)
    history.pushState(null, '', '/' + (params.size ? '?' + params : ''))
    select({ date, until })
  }
  const last = point.date === calendar.date ? calendar.cutoff : '15:00'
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
            <select
              className="rounded-ctl bg-tile px-2 py-1"
              aria-label="观察时点"
              value={point.until || ''}
              onChange={(e) => change(point.date, e.target.value || undefined)}
            >
              <option value="">{calendar.preferLive && point.date === calendar.date ? '当日快照' : '盘后收盘'}</option>
              {calendar.slots
                .filter((k) => k <= last)
                .map((k) => (
                  <option key={k} value={k}>
                    {k} 回放
                  </option>
                ))}
            </select>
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
      {err && <div className="text-warn">{err}</div>}
      <Market key={JSON.stringify(point) + version} point={point} change={(d) => change(d)} />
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
