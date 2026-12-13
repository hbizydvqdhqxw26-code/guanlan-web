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

import { FeedNotice, CurrentSession } from './core/FeedNotice'
function Settlement({ data }: { data: NonNullable<Calendar['closeStatus']> }) {
  const label = (v: typeof data.dailyBasic) =>
    v.state === 'observed' ? '已报' : v.state === 'pending' || v.state === 'unknown' ? '待核' : v.state === 'partial' ? '部分' : v.state === 'empty' ? '空' : v.state === 'reported' ? '已报' : '齐'
  const pools = [data.pools.zt, data.pools.zb, data.pools.dt, data.pools.yzt]
  const pending = pools.some((p) => p.state === 'unknown' || p.state === 'partial')
  return (
    <span title={'涨停 / 炸板 / 跌停 / 昨板反馈 ' + pools.map((p) => label(p) + (p.rows ?? '')).join(' / ') + '。炸板仅按正式源返回，无法从日线确认完整性。'}>
      日线{label(data.daily)}{!!data.daily.unconfirmed && ' · 未证实 ' + data.daily.unconfirmed}{!!data.daily.conflicts && ' · 成交冲突 ' + data.daily.conflicts} · 停牌 {data.daily.suspended} · 指标{label(data.dailyBasic)} · 四池{pending ? '待核' : '已报'} · 资金{label(data.moneyflow)}
    </span>
  )
}
function Workspace() {
  const { snapshot, process, trend, pick } = useScene()
  const s = snapshot.data,
    p = process.data
  return (
    <>
      <div
        className="num flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-1 text-[11.5px] text-muted"
        role="status"
      >
        <FeedNotice />
        {s ? (
          <>
            <b className="font-medium text-fg">
              {iso(s.date)} {s.live ? s.start + '–' + s.end : s.cutoff} ·{' '}
              {s.replay ? '回放' : s.stage}
              {(s.phase === '盘前' || s.phase === '休市') && ' · 上日收盘'}
              {s.live && !s.current && (s.phase === '盘中' || s.phase === '午休') && ' · 非当前报价'}
            </b>
            {snapshot.error && <span className="text-warn">更新失败 · 保留上次报价 {snapshot.error}</span>}
            <span>
              {s.market.error ? <strong className="text-warn">当日日线未到　</strong> : s.sampleOnly && <strong className="text-warn">样本行情 · 非全市场　</strong>}
              {(s.market.traded ?? s.market.total).toLocaleString('zh-CN')} 家有效成交
              {!!s.market.coverage?.expected && <span> / 应观察 {s.market.coverage.expected} 家</span>}
              {s.market.traded !== undefined && s.market.traded !== s.market.total && ' · 可算涨跌 ' + s.market.total}
              {s.market.amountCount != null && s.market.traded != null && s.market.amountCount < s.market.traded && ' · 有成交额 ' + s.market.amountCount + ' 家'}
              {!!s.market.coverage?.noTrade && ' · 未成交 ' + s.market.coverage.noTrade}
              {!!s.market.coverage?.firstDayReferences && ' · 首日按参考价 ' + s.market.coverage.firstDayReferences + ' 家'}
            </span>
            <span>
              {s.estimated
                ? '限价推算 ' + s.limitCoverage + ' 家 · ' + (s.replay ? '含 ST' : '不含 ST') + ' · 非正式池'
                : '盘后 · 池不含 ST'}
            </span>
            {s.closeStatus && <Settlement data={s.closeStatus} />}
            {p?.closeDetails?.length ? (
              <button className="text-link" title="查看收盘数据详情。分时保留原始时间，回放不回填。"
                onClick={() => pick('收盘数据详情 · 15:01 末价及累计额与日线一致', p.closeDetails!)}>
                15 分钟重算 · {p.returnedCodes} / {p.requestedCodes} · 数据详情
              </button>
            ) : (
              <span>
                {s.live && p?.closedCount ? (p.closedCount+" 个闭合分钟 · "+(p.unavailable || "与历史序列合并")) : process.error ||
                  p?.unavailable ||
                  (p ? `15 分钟重算 · ${p.returnedCodes} / ${p.requestedCodes}` : '正在恢复分钟过程')}
              </span>
            )}
            {!!p?.differences?.length && (
              <button
                className="text-warn"
                title="按行情源原始时间戳比较，15:00 之后的记录不回填。点击查看日线与分钟末价。"
                onClick={() => pick('15:00 末价与日线不同', p.differences!)}
              >
                {p.differences.length} 股分钟末价与日线不同
              </button>
            )}
            <Search />
            <span title={'请求 ' + s.requested}>Tushare · 上海时间</span>
          </>
        ) : null}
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
        <span>{trend.error || '指数与成交按分钟 · 广度优先取 15 分钟，实时补闭合末价 · 含 ST'}</span>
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
          (c.phase === '已收盘' || calendar.preferLive !== c.preferLive || calendar.stage !== c.stage || JSON.stringify(calendar.closeStatus) !== JSON.stringify(c.closeStatus)) &&
          !selected.until &&
          (!selected.date || selected.date === c.date)
        ) {
          wakeActiveFeeds((key) => key.startsWith('web:observe:') ||
            (c.phase === '已收盘' && (key.startsWith('web:desk:') || key.startsWith('web:chart:') || key.startsWith('web:cycle:') || key.startsWith('web:pulse:')) &&
             !key.includes('"until":"') && !key.includes('"asof":"')))
        }
      } catch (e) {
        if (!disposed) error(String(e))
      }
    }
    if (!calendar) void update()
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
      <CurrentSession.Provider value={!!calendar.preferLive && point.date === calendar.date && !point.until}>
        <Market key={JSON.stringify(point) + version} point={point} change={(d) => change(d)} />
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
