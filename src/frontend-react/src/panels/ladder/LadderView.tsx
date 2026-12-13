import {useScene,useCycle} from '../../core/projection'
import {Fragment, useMemo, useRef, useState} from 'react'
import {FeedGate, PanelEmpty, PanelFoot, PanelStatusBar} from '../../canvas/PanelStates'
import {panelLink} from '../../core/appState'
import {execute} from '../../core/commands'
import type {PanelProps} from '../../core/panels'
import {usePanelBox} from '../../core/tier'
import {showToast} from '../../core/toast'
import {cn} from '../../lib/cn'
import {fmtMoneySummary, normalizeCode, shortDate, shortError} from '../../lib/format'
import {useStockCrossContext} from '../crossContext/useCrossContext'
import {poolSourceLine} from '../pool/model'
import {usePool} from '../pool/projection'
import {AddToWatchMenu, type AddToWatchTarget} from '../ranking/AddToWatchMenu'
import {ScrollArea} from '../../ui/ScrollArea'
import {
  buildTodayEnrichMap,
  compactBoardTypeTag,
  computeCycleSummary,
  dayMaxBoard,
  keyOfStock,
  ladderThemes,
  poolRowByKey,
  stockTrailInColumns,
  type StockEnrich,
} from './derived'
import {
  boardLevels,
  breadthTier,
  cellOf,
  chipLimit,
  chipsOf,
  COL_MIN_W,
  downLevels,
  errorText,
  isRoomy,
  labelWidth,
  layoutFor,
  levelTier,
  linkArg,
  maxBoardOf,
  maxBoardOfColumns,
  singleDayOf,
  visibleDayCount,
  type CellView,
  type LadderColumn,
} from './model'
import {useLadder} from './projection'

// 连板天梯：近十日涨停梯队矩阵（最新在左、最高板在上）+ 空间高度周期摘要 + 当日主线题材一键高亮 + 跨日晋级轨迹串联。
// 缺日列画斜纹轨道并标「缺」，与真实 0 家严格分开；点击股票名同步联动同组 K 线与盘口。

export function LadderView({panel}: PanelProps) {
  const {snapshot}=useScene()
  const history=useCycle()
  const feed = useLadder()
  const poolFeed = usePool()
  const {stockMap} = useStockCrossContext(poolFeed.data?.date)
  const link = panelLink(panel)
  const rootRef = useRef<HTMLDivElement>(null)
  const {w, h} = usePanelBox(rootRef)

  const [menu, setMenu] = useState<AddToWatchTarget | null>(null)
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)
  const [lockedKey, setLockedKey] = useState<string | null>(null)
  const [activeTheme, setActiveTheme] = useState<string | null>(null)

  const data = feed.data
  const pool = poolFeed.data
  const enrichMap = useMemo(() => buildTodayEnrichMap(pool), [pool])
  const themes = useMemo(() => ladderThemes(pool, 6), [pool])
  const themeCodeSet = useMemo(
    () => (activeTheme ? themes.find(t => t.name === activeTheme)?.codes ?? null : null),
    [activeTheme, themes],
  )
  const cycle = useMemo(() => (data ? computeCycleSummary(data) : null), [data])

  const focusKey = hoveredKey ?? lockedKey

  function pick(code: string, name: string) {
    const sk = keyOfStock(code, name)
    setLockedKey(prev => (prev === sk ? null : sk))
    if (link === 'none') {
      showToast('本格未加入联动组：右键容器 → 联动组，选 1–4 后再点名字')
      return
    }
    if (!code) {
      showToast(`「${name || '这只'}」没有股票代码，无法联动`)
      return
    }
    const arg = linkArg(code, name, normalizeCode)
    void execute('link.setSymbol', {link, panelId: panel.id, code: arg.code, name: arg.name})
  }

  function openMenu(code: string, name: string, x: number, y: number,day:string,level:number) {
    const list=(day===snapshot.data?.date?snapshot.data.emotion.zt:history.data?.rows.find(r=>r.date===day)?.zt)?.filter(r=>r.level===level)
    setMenu({code, name, x, y,list,day,origin:'连板天梯 · '+level+' 板'})
  }

  const cols = data?.columns ?? []
  const latest = data ? singleDayOf(data.days) : null
  const layout = layoutFor(cols.length, w, h)
  const roomy = isRoomy(w, h)
  const shown = layout === 'matrix' ? cols.slice(0, visibleDayCount(w, labelWidth(w, h), cols.length)) : cols
  const top = layout === 'matrix' ? maxBoardOfColumns(shown) : data ? maxBoardOf(latest) : 0
  const levels = layout === 'matrix' ? boardLevels(shown) : []
  const singleLevels = downLevels(maxBoardOf(latest))
  const limit = chipLimit(roomy, layout === 'single')
  const shownTotals = shown.map(c => c.day?.total ?? null)
  const allTotals = cols.map(c => c.day?.total ?? null)
  const maxDayTotal = Math.max(1, ...shownTotals.map(v => v ?? 0))

  const focusTrail = useMemo(
    () => (focusKey && cols.length ? stockTrailInColumns(cols, focusKey) : []),
    [focusKey, cols],
  )
  const focusPoolRow = useMemo(() => (focusKey ? poolRowByKey(pool, focusKey) : null), [focusKey, pool])

  const missing = data?.missing ?? []
  const missText = [
    missing.length
      ? `缺 ${missing.length} 日：${missing.slice(0, 4).map(shortDate).join('、')}${missing.length > 4 ? '…' : ''}`
      : `近 ${cols.length} 日`,
    shown.length < cols.length ? `只画最近 ${shown.length} 日` : '',
  ].filter(Boolean).join(' · ')

  const breadthClass = (t: -1 | 0 | 1 | 2) => (t === 2 ? 'text-up font-semibold' : t === 1 ? 'text-fg' : 'text-faint')

  return (
    <div ref={rootRef} className="@container relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <FeedGate feed={feed} loading="正在取近十日涨停梯队…">
        {d => (
          <>
            {d.tradeDatesError && (
              <PanelStatusBar tone="error" title={d.tradeDatesError}>
                取交易日失败：{shortError(d.tradeDatesError, 64)}
              </PanelStatusBar>
            )}
            {!d.tradeDatesError && missing.length > 0 && (
              <PanelStatusBar tone="partial">
                {missing.length} 个交易日涨停池未取到（对应列标「缺」，与 0 家严格区分）
              </PanelStatusBar>
            )}

            {/* 空间高度周期带 + 当日主线题材一键高亮 + 跨日轨迹读数 */}
            {d.columns.length > 0 && layout !== 'mini' && (
              <div className="flex flex-none flex-col gap-1.5 border-b border-row-line px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]">
                  <div className="num flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    <span>
                      <span className="text-faint">当前空间 </span>
                      <b className="text-[13px] font-semibold text-up">
                        {cycle?.latestMaxBoard != null ? `${cycle.latestMaxBoard}板` : '—'}
                      </b>
                      {cycle?.heightDelta != null && (
                        <span className={cn('ml-1 text-[11px]', cycle.heightDelta > 0 ? 'text-up' : cycle.heightDelta < 0 ? 'text-down' : 'text-faint')}>
                          {cycle.heightDelta > 0 ? `+${cycle.heightDelta}` : cycle.heightDelta < 0 ? `${cycle.heightDelta}` : '持平'}
                        </span>
                      )}
                    </span>
                    {cycle?.phaseLabel && (
                      <span
                        className={cn(
                          'rounded-[4px] px-1.5 py-0.5 text-[10.5px] leading-none font-medium',
                          cycle.phaseLabel === '高度拓展'
                            ? 'bg-up-bg text-up'
                            : cycle.phaseLabel === '高度压缩'
                              ? 'bg-down-bg text-down'
                              : 'bg-tile text-muted',
                        )}
                      >
                        {cycle.phaseLabel}
                      </span>
                    )}
                    <span className="text-faint">
                      近 {d.columns.length} 日最高 <b className="font-medium text-fg">{cycle?.periodMaxBoard ? `${cycle.periodMaxBoard}板` : '—'}</b>
                    </span>
                  </div>

                  {themes.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1" role="group" aria-label="按主线题材高亮">
                      <span className="text-[10.5px] text-faint">题材高亮</span>
                      <button
                        type="button"
                        onClick={() => setActiveTheme(null)}
                        className={cn(
                          'cursor-pointer rounded-[4px] px-1.5 py-0.5 text-[10.5px] leading-none',
                          activeTheme == null ? 'bg-row-on font-medium text-fg' : 'text-faint hover:bg-hover hover:text-muted',
                        )}
                      >
                        全部
                      </button>
                      {themes.map(t => {
                        const on = activeTheme === t.name
                        return (
                          <button
                            key={t.name}
                            type="button"
                            onClick={() => setActiveTheme(prev => (prev === t.name ? null : t.name))}
                            className={cn(
                              'cursor-pointer rounded-[4px] px-1.5 py-0.5 text-[10.5px] leading-none',
                              on ? 'bg-up-bg font-medium text-up' : 'bg-tile text-muted hover:bg-hover hover:text-fg',
                            )}
                          >
                            {t.name}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* 常驻单行轨迹读数槽（固定高度，悬停/锁定原位更新，杜绝矩阵上下跳动） */}
                <div className="flex min-h-[26px] flex-wrap items-center justify-between gap-2 rounded-[6px] bg-tile px-2.5 py-1 text-[11px]">
                  {focusKey && focusTrail.length > 0 ? (
                    <>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <b className="font-semibold text-fg">
                          {focusPoolRow?.name ?? enrichMap.get(focusKey)?.name ?? focusKey}
                        </b>
                        <span className="num text-muted">
                          {focusTrail.map(st => `${st.label} ${st.boards}板`).join(' → ')}
                        </span>
                        {focusPoolRow?.reason && (
                          <span className="text-fg">· {focusPoolRow.reason}</span>
                        )}
                        {focusPoolRow?.sealFund != null && focusPoolRow.sealFund > 0 && (
                          <span className="num text-up">· 封单 {fmtMoneySummary(focusPoolRow.sealFund)}</span>
                        )}
                        {focusPoolRow?.boardType && (
                          <span className="text-faint">· {focusPoolRow.boardType}</span>
                        )}
                      </div>
                      {lockedKey && (
                        <button
                          type="button"
                          onClick={() => setLockedKey(null)}
                          className="cursor-pointer text-[10.5px] text-faint hover:text-fg"
                        >
                          取消锁定
                        </button>
                      )}
                    </>
                  ) : (
                    <span className="truncate text-faint">
                      {layout === 'single'
                        ? '悬停/点击股票看晋级轨迹与题材封单'
                        : `悬停或点击任意股票，串联高亮其近 ${d.columns.length} 日晋级轨迹`}
                    </span>
                  )}
                </div>
              </div>
            )}

            {d.columns.length === 0 ? (
              <PanelEmpty>
                {d.tradeDatesError ? '取交易日失败，没有可画的交易日。' : '近十日没有涨停数据。'}
              </PanelEmpty>
            ) : layout === 'mini' ? (
              <div className="flex flex-1 items-center justify-center gap-3 px-2 text-[11.5px] text-muted">
                <span>最高 <b className="num text-[15px] font-semibold text-up">{top ? `${top} 板` : '—'}</b></span>
                <span>涨停 <b className="num text-[15px] font-semibold text-fg">{latest?.total ?? '—'}</b></span>
                {missing.length > 0 && <span className="text-warn">缺 {missing.length} 日</span>}
              </div>
            ) : layout === 'single' ? (
              latest ? (
                <ScrollArea className="overflow-x-hidden px-3 py-2">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-faint">
                    <span className="num">{shortDate(latest.date)}</span>
                    <span className={cn('num', latest.total != null && breadthClass(breadthTier(latest.total, allTotals)))}>
                      {latest.total == null ? '涨停 —' : `涨停 ${latest.total} 家`}
                    </span>
                  </div>
                  {singleLevels.map(lv => {
                    const cell = cellOf(latest, lv)
                    return (
                      <div key={lv} className="flex items-start gap-2 border-b border-row-line py-1.5 last:border-b-0">
                        <span className={cn('w-[36px] flex-none pt-px text-[11px] font-medium', lv === top ? 'font-semibold text-up' : 'text-muted')}>
                          {lv === 1 ? '首板' : `${lv} 板`}
                        </span>
                        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                          {lv === 1 ? (
                            <span className="num text-[11.5px] text-fg">{cell ? <Roster date={latest.date} level={lv}>{cell.count} 只</Roster> : '—'}</span>
                          ) : cell ? (
                            <NameChips date={latest.date}
                              cell={cell}
                              limit={limit}
                              roomy={roomy}
                              isLatestCol
                              enrichMap={enrichMap}
                              stockMap={stockMap}
                              focusKey={focusKey}
                              themeCodeSet={themeCodeSet}
                              onHover={setHoveredKey}
                              onPick={pick}
                              onMenu={openMenu}
                            />
                          ) : (
                            <span className="text-faint">—</span>
                          )}
                        </span>
                        {lv > 1 && (
                          <span className="num flex-none pt-px text-[10.5px] text-faint">
                            {cell ? <Roster date={latest.date} level={lv}>{cell.count} 只</Roster> : '—'}
                          </span>
                        )}
                      </div>
                    )
                  })}
                </ScrollArea>
              ) : (
                <PanelEmpty>近十日没有取到涨停数据。</PanelEmpty>
              )
            ) : (
              /* 多日连板矩阵（最新在左、最高板在上） */
              <ScrollArea className="overflow-x-hidden p-2">
                <div
                  className={cn('grid w-full gap-px bg-inner', roomy ? 'text-[12px] leading-[18px]' : 'text-[11px] leading-[16px]')}
                  style={{
                    gridTemplateColumns: `${Math.max(42, labelWidth(w, h))}px repeat(${shown.length}, minmax(${COL_MIN_W}px, 1fr))`,
                    gridTemplateRows: `auto repeat(${Math.max(1, levels.length)}, minmax(${roomy ? 34 : 26}px, auto))`,
                  }}
                >
                  <div className="sticky top-0 z-(--z-sticky) flex items-center justify-center bg-panel py-1 text-[10.5px] font-medium text-muted">
                    板位
                  </div>
                  {shown.map((c, colIdx) => {
                    const dMax = dayMaxBoard(c)
                    const totalPct = c.day?.total != null ? Math.min(100, Math.max(8, (c.day.total / maxDayTotal) * 100)) : 0
                    const bTier = c.missing ? -1 : breadthTier(c.day?.total, shownTotals)
                    return (
                      <div
                        key={`h-${c.date}`}
                        title={c.day ? poolSourceLine(c.day, c.date) : '该日涨停池未取到'}
                        className={cn(
                          'sticky top-0 z-(--z-sticky) flex flex-col items-center gap-0.5 bg-panel px-1 py-1 text-center',
                          c.missing && 'bg-tile wb-hatch',
                          colIdx === 0 && !c.missing && 'bg-tile/55',
                        )}
                      >
                        <div className="num flex items-center gap-1 text-[10.5px]">
                          <span className={colIdx === 0 ? 'font-semibold text-fg' : 'text-muted'}>{shortDate(c.date)}</span>
                          {!c.missing && dMax != null && dMax > 0 && (
                            <span className="rounded-[3px] bg-up-bg px-1 text-[10px] leading-[13px] font-medium text-up">
                              {dMax}板
                            </span>
                          )}
                        </div>
                        <div
                          className={cn('num text-[10px]', c.missing ? 'text-warn' : breadthClass(bTier))}
                          data-ladder-breadth={bTier}
                        >
                          {c.missing ? '缺' : c.day?.total == null ? '—' : <Roster date={c.date}>{c.day.total} 家</Roster>}
                        </div>
                        {!c.missing && (
                          <div className="h-[3px] w-[72%] overflow-hidden rounded-full bg-tile">
                            <div className="h-full rounded-full bg-up/65" style={{width: `${totalPct}%`}} />
                          </div>
                        )}
                      </div>
                    )
                  })}

                  {levels.map(lv => (
                    <Fragment key={lv}>
                      <div
                        className={cn(
                          'flex items-center justify-center bg-panel py-1 text-[11px] font-medium',
                          lv === top ? 'font-semibold text-up' : 'text-muted',
                        )}
                      >
                        {lv === 1 ? '首板' : `${lv} 板`}
                      </div>
                      {shown.map((c, colIdx) => (
                        <div
                          key={`${lv}-${c.date}`}
                          className={cn(
                            'flex flex-wrap items-center bg-panel',
                            lv === 1 ? 'content-center justify-center' : 'content-start',
                            roomy ? 'min-h-[32px] gap-1 px-1.5 py-1' : 'min-h-[24px] gap-1 px-1 py-1',
                            c.missing && 'bg-tile wb-hatch',
                            colIdx === 0 && !c.missing && 'bg-tile/35',
                          )}
                        >
                          <MatrixCell
                            col={c}
                            boards={lv}
                            limit={limit}
                            roomy={roomy}
                            isLatestCol={colIdx === 0}
                            enrichMap={enrichMap}
                            stockMap={stockMap}
                            focusKey={focusKey}
                            themeCodeSet={themeCodeSet}
                            onHover={setHoveredKey}
                            onPick={pick}
                            onMenu={openMenu}
                          />
                        </div>
                      ))}
                    </Fragment>
                  ))}
                </div>
              </ScrollArea>
            )}

            <PanelFoot
              left={missText}
              right={latest ? <span title={poolSourceLine(latest, latest.date)}>{latest.date} · {snapshot.data?.estimated?'限价推算':'正式涨停池'}</span> : undefined}
            />
            <span
              className="sr-only"
              data-ladder={layout}
              data-days={d.columns.length}
              data-missing={d.missing.length}
              data-top={top}
              data-err={errorText(d.errors) || ''}
            />
          </>
        )}
      </FeedGate>
      {menu && <AddToWatchMenu target={menu} onClose={() => setMenu(null)} />}
    </div>
  )
}

// Resolve drill-down against the displayed day, including first boards.
function Roster({date,level,children}:{date:string;level?:number;children:React.ReactNode}){
  const {snapshot,pick}=useScene()
  const cycle=useCycle()
  const live=snapshot.data
  const source=date===live?.date?live.emotion.zt:cycle.data?.rows.find(d=>d.date===date)?.zt
  const label=level===1?'首板':level?level+' 板':'涨停'
  if(!source)return <span title="名单缺失">{children}</span>
  return <button type="button" data-roster={date+'-'+(level??'all')} title={date+' · 查看'+label+'全部股票'}
    className="cursor-pointer hover:text-accent hover:underline"
    onClick={()=>pick(label+' · '+(date===live?.date&&live.estimated?'末价推算':'正式涨停池'),level?source.filter(r=>r.level===level):source,undefined,date)}>
    {children}</button>
}

function MatrixCell({
  col,
  boards,
  limit,
  roomy,
  isLatestCol,
  enrichMap,
  stockMap,
  focusKey,
  themeCodeSet,
  onHover,
  onPick,
  onMenu,
}: {
  col: LadderColumn
  boards: number
  limit: number
  roomy: boolean
  isLatestCol: boolean
  enrichMap: ReadonlyMap<string, StockEnrich>
  stockMap: ReturnType<typeof useStockCrossContext>['stockMap']
  focusKey: string | null
  themeCodeSet: ReadonlySet<string> | null
  onHover: (k: string | null) => void
  onPick: (code: string, name: string) => void
  onMenu: (code: string, name: string, x: number, y: number,day:string,level:number) => void
}) {
  if (col.missing) {
    return <span className="text-[10.5px] text-faint" title="该日涨停池没取到（不是 0 家）">缺</span>
  }
  const cell = cellOf(col.day, boards)
  if (!cell) {
    return <span className="text-faint/60" title="当日该板级为空">—</span>
  }
  if (boards === 1) {
    return (
      <span className={cn('num text-fg', roomy ? 'text-[12.5px]' : 'text-[11px]')} title={`首板 ${cell.count} 只`}>
        <Roster date={col.date} level={1}>{cell.count} 只</Roster>
      </span>
    )
  }
  return (
    <NameChips date={col.date}
      cell={cell}
      limit={limit}
      roomy={roomy}
      isLatestCol={isLatestCol}
      enrichMap={enrichMap}
      stockMap={stockMap}
      focusKey={focusKey}
      themeCodeSet={themeCodeSet}
      onHover={onHover}
      onPick={onPick}
      onMenu={onMenu}
    />
  )
}

function NameChips({
  date,cell,
  limit,
  roomy,
  isLatestCol,
  enrichMap,
  stockMap,
  focusKey,
  themeCodeSet,
  onHover,
  onPick,
  onMenu,
}: {
  date:string
  cell: CellView
  limit: number
  roomy: boolean
  isLatestCol: boolean
  enrichMap: ReadonlyMap<string, StockEnrich>
  stockMap: ReturnType<typeof useStockCrossContext>['stockMap']
  focusKey: string | null
  themeCodeSet: ReadonlySet<string> | null
  onHover: (k: string | null) => void
  onPick: (code: string, name: string) => void
  onMenu: (code: string, name: string, x: number, y: number,day:string,level:number) => void
}) {
  const {chips, more} = chipsOf(cell, limit)
  const tier = levelTier(cell.boards)
  const tint = tier === 3 ? 'bg-ladder-lv5' : tier === 2 ? 'bg-ladder-lv4' : tier === 1 ? 'bg-ladder-lv3' : 'bg-hover'

  return (
    <>
      {chips.map((c, i) => {
        const sk = keyOfStock(c.code, c.name)
        const enrich = isLatestCol ? enrichMap.get(sk) : undefined
        const cross = isLatestCol ? stockMap.get(sk) : undefined
        const typeTag = compactBoardTypeTag(enrich?.boardType)
        const isPathHit = focusKey != null && sk === focusKey
        const isThemeHit = themeCodeSet != null && themeCodeSet.has(sk)
        const dimmed =
          (focusKey != null && !isPathHit) ||
          (focusKey == null && themeCodeSet != null && !isThemeHit)

        const tipParts = [
          `${c.name}${c.code ? ` (${c.code})` : ''}`,
          enrich?.theme ? `题材：${enrich.theme}` : null,
          enrich?.boardType ? `形态：${enrich.boardType}` : null,
          enrich?.sealFund ? `封单：${fmtMoneySummary(enrich.sealFund)}` : null,
        ].filter(Boolean)

        return (
          <button
            key={`${sk}-${i}`}
            type="button"
            title={tipParts.join(' · ')}
            data-ladder-tier={tier}
            data-superchart-code={c.code || undefined}
            data-superchart-name={c.name}
            onMouseEnter={() => onHover(sk)}
            onMouseLeave={() => onHover(null)}
            onFocus={() => onHover(sk)}
            onBlur={() => onHover(null)}
            onClick={() => onPick(c.code, c.name)}
            onContextMenu={e => {
              e.preventDefault()
              e.stopPropagation()
              onMenu(c.code, c.name, e.clientX, e.clientY,date,cell.boards)
            }}
            className={cn(
              'inline-flex max-w-full cursor-pointer items-center gap-0.5 overflow-hidden rounded-[4px] text-fg hover:bg-row-on focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
              tint,
              roomy ? 'px-1.5 text-[12px] leading-[18px]' : 'px-1 text-[11px] leading-[17px]',
              isPathHit && 'ring-1 ring-accent font-semibold',
              isThemeHit && !isPathHit && 'ring-1 ring-up/70 font-medium',
              dimmed && 'opacity-35',
            )}
          >
            {cross?.inWatchlist && <span className="text-[10px] text-warn" aria-label="自选">★</span>}
            <span className="truncate">{c.name}</span>
            {typeTag && (
              <span className="flex-none text-[10px] text-muted">{typeTag}</span>
            )}
          </button>
        )
      })}
      {more > 0 && (
        <span
          className={cn(
            'num ml-auto rounded-[4px] bg-hover text-faint',
            roomy ? 'px-1.5 text-[10px] leading-[17px]' : 'px-1 text-[10px] leading-[15px]',
          )}
          title={cell.names.join(' ')}
        >
          <Roster date={date} level={cell.boards}>+{more}</Roster>
        </span>
      )}
    </>
  )
}
