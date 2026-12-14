import {useScene} from '../../core/projection'
import {tsCode} from '../../core/desk'
import {stage} from '../../core/stage'
import {useMemo, useState} from 'react'
import {ArrowDown, LayoutDashboard, LineChart, MoreHorizontal} from 'lucide-react'
import {app, panelLink, panelSector, panelSymbol} from '../../core/appState'
import {execute} from '../../core/commands'
import type {PanelProps} from '../../core/panels'
import {isStagePanel} from '../../core/stage'
import {useStore} from '../../core/store'
import {usePanelContainerSize} from '../../core/panelBox'
import {FeedGate, PanelEmpty, PanelFoot, PanelStatusBar} from '../../canvas/PanelStates'
import {InlineCitation, PopoverPanel} from '../../ui/HoverCard'
import {ScrollArea} from '../../ui/ScrollArea'
import {Segmented} from '../../ui/Segmented'
import {SelectMenu} from '../../ui/SelectMenu'
import {PanelToolbar} from '../../ui/Toolbar'
import {ChangeDistribution} from '../../views/ChangeDistribution'
import {ChartLegend, type LegendItem} from '../../views/ChartLegend'
import {MiniTrendGrid} from '../../views/MiniTrendGrid'
import {lastKnown} from '../../views/series'
import {asOfText, dirClass, fmtMoney, fmtNum, fmtPct, fmtPrice, fmtRate, footProvenance, parseAsOf} from '../../lib/format'
import {cn} from '../../lib/cn'
import {AddToWatchMenu, type AddToWatchTarget} from '../ranking/AddToWatchMenu'
import {planColumns, type TableColSpec} from '../../lib/tableCols'
import {cellStyle, colView} from '../../lib/tableColsUi'
import {useStockCrossContext,bareCode6,type StockCrossProfile} from '../crossContext/useCrossContext'
import {normDate} from './sparks'
import {
  codeText, defaultSortKey, fixedSector, sortRows,
  useConstituents, useSparks, type ConstituentRow, type SortKey,
} from './projection'
import {SPARK_LIMIT, sparkHalf, overlaySeries, priceSeries} from './sparks'
import {EMPTY_TEXT, UNAVAILABLE_TEXT, errorsText, partialText} from './packet'
import {ConstituentOverlay} from './ConstituentOverlay'

// 板块成分股（跨源复合视图）：
//  1. 顶栏与分布区同时消费板块自身涨幅、板块内涨停梯队爆发力与盘中异动脉搏，直观对照「板块涨幅 vs 成分中位数」；
//  2. 同组分时小图（共用对称纵轴）消费四池首封时点、连板高度、炸板、龙虎榜与百亿容量中军身位，先锋/中军/跟风/掉队一眼分层；
//  3. 明细表内联消费自选星标、四池身位与龙虎榜底牌微胶囊（悬停即看席位与封板证据）。

interface Col {
  key: 'name' | 'price' | 'pe' | 'pb' | SortKey
  label: string
  width?: number
  min?: number
  keep?: number
  left?: boolean
  sortable?: boolean
}

const COLS: Col[] = [
  {key: 'name', label: '名称', min: 138, left: true},
  {key: 'changePercent', label: '涨幅', width: 68, keep: 1, sortable: true},
  {key: 'price', label: '现价', width: 68, keep: 2},
  {key: 'mainNetInflow', label: '主力净流入', width: 86, keep: 3, sortable: true},
  {key: 'dealAmount', label: '成交额', width: 80, keep: 4, sortable: true},
  {key: 'flowMarketCap', label: '流通市值', width: 86, keep: 5, sortable: true},
  {key: 'turnoverRate', label: '换手', width: 62, keep: 6, sortable: true},
  {key: 'volumeRatio', label: '量比', width: 58, keep: 7, sortable: true},
  {key: 'mainNetInflowPct', label: '主力占比', width: 72, keep: 8, sortable: true},
  {key: 'pe', label: '市盈率', width: 62, keep: 9},
  {key: 'pb', label: '市净率', width: 58, keep: 10},
]

type Presentation = 'table' | 'overlay' | 'mini'
const VIEW_OPTIONS: readonly {value: Presentation; label: string}[] = [
  {value: 'table', label: '表格'},
  {value: 'overlay', label: '叠加'},
  {value: 'mini', label: '小图'},
]

const SORT_OPTIONS = COLS.filter(c => c.sortable).map(c => ({value: c.key as SortKey, label: c.label}))

const MINI_LEGEND: readonly LegendItem[] = [
  {key: 'zero', label: '昨收 0%', swatch: 'dashed', color: 'var(--faint)', optional: true},
  {key: 'limit', label: '涨停底色', swatch: 'tint', color: 'var(--up)'},
  {key: 'hatch', label: '斜纹=分时未取到', swatch: 'hatch'},
]

function shortProvider(p: string | null | undefined): string | null {
  const s = (p ?? '').trim()
  if (!s) return null
  if (s.includes('东财')) return '东财'
  return s
}

/** 同组小图右上角角色短签：先锋连板首封 > 触板未封 > 大额成交 */
function sparkRoleBadge(r: ConstituentRow, cross: StockCrossProfile | undefined): string | undefined {
  if (cross?.pool?.kind === 'zt') {
    return cross.pool.firstSeal ? `${cross.pool.shortLabel} ${cross.pool.firstSeal}` : cross.pool.shortLabel
  }
  if (cross?.pool?.kind === 'zb') return cross.pool.shortLabel
  if (cross?.pool?.kind === 'dt') return '跌停'
  if ((r.dealAmount ?? 0) >= 5e9) return '成交≥50亿'
  return undefined
}

function cellOf(r: ConstituentRow, key: Col['key']): string {
  switch (key) {
    case 'price': return fmtPrice(r.price)
    case 'changePercent': return fmtPct(r.changePct)
    case 'dealAmount': return fmtMoney(r.dealAmount)
    case 'turnoverRate': return fmtRate(r.turnover)
    case 'volumeRatio': return fmtNum(r.volumeRatio)
    case 'flowMarketCap': return fmtMoney(r.flowMv)
    case 'pe': return fmtNum(r.pe)
    case 'pb': return fmtNum(r.pb)
    case 'mainNetInflow': return fmtMoney(r.mainNet)
    case 'mainNetInflowPct': return fmtPct(r.mainNetPct)
    default: return ''
  }
}

function cellDir(r: ConstituentRow, key: Col['key']): number | null {
  switch (key) {
    case 'price':
    case 'changePercent': return r.changePct
    case 'mainNetInflow': return r.mainNet
    case 'mainNetInflowPct': return r.mainNetPct
    default: return null
  }
}

export function ConstituentsView({panel}: PanelProps) {
  const {pick:openBand}=useScene()
  useStore(stage,s=>s?.links)
  const params = useStore(app, s => s.panels[panel.id]?.params ?? panel.params)
  const sortKey = defaultSortKey(params?.sortKey)
  const presentation: Presentation = params?.view === 'mini' || params?.view === 'overlay' ? params.view : 'table'
  const mini = presentation === 'mini'
  const link = panelLink(panel)
  const linkedSector = useStore(app, s => panelSector(panel, s))
  const fixed = useMemo(() => fixedSector(params), [params])
  const sector = link !== 'none' ? (linkedSector ?? fixed) : (fixed ?? linkedSector)
  const current = useStore(app, s => panelSymbol(panel, s)?.code ?? null)
  const {w, h} = usePanelContainerSize()
  const [scrollW, setScrollW] = useState(0)
  const tableW = scrollW > 0 ? scrollW : w || 640

  const feed = useConstituents(sector?.bk ?? null)
  const page = feed.data
  const memberDay = normDate(feed.asOf)
  const memberTime = parseAsOf(feed.asOf).time?.slice(0, 5)
  const {stockMap} = useStockCrossContext(feed.asOf)
  const sectorChangePct=feed.sectorPct
  const rows = useMemo(() => sortRows(page?.rows ?? [], sortKey), [page, sortKey])
  const limitUpCount = useMemo(() => rows.filter(r => r.limitUp).length, [rows])
  const sparkRows = mini ? rows.slice(0, SPARK_LIMIT) : []
  const sparkCodes = useMemo(() => sparkRows.map(r => r.code), [sparkRows.map(r => r.code).join(',')]) // eslint-disable-line react-hooks/exhaustive-deps
  const sparks = useSparks(sparkCodes)
  const series = overlaySeries(sparks.data, memberDay)
  const prices = priceSeries(sparks.data, memberDay)
  const half = sparkHalf(series.values(), sparkRows)
  const [menu, setMenu] = useState<AddToWatchTarget | null>(null)
  const [summaryCollapsed, setSummaryCollapsed] = useState(false)

  const focus = typeof params?.focus === 'string' && params.focus ? params.focus.toLowerCase() : null
  const activeCode = (link !== 'none' ? (current ?? focus) : (focus ?? current))?.toLowerCase() ?? null
  const selectedRow = useMemo(
    () => (activeCode ? rows.find(r => r.code.toLowerCase() === activeCode) ?? null : null),
    [rows, activeCode],
  )
  const sortLabel = SORT_OPTIONS.find(o => o.value === sortKey)?.label ?? '涨幅'

  function openStock(r: {code: string; name: string}) {
    void execute('stock.openContext', {code: r.code, name: r.name, ...(sector ? {bk: sector.bk, sector: sector.name} : {})})
  }
  function clickStock(r: ConstituentRow) {
    if (fixed && link === 'none') openStock(r)
    else pick(r)
  }

  function setView(v: Presentation) {
    if (v === presentation) return
    const p = app.get().panels[panel.id] ?? panel
    void execute('panel.setParams', {panelId: panel.id, params: {...p.params, view: v}})
  }

  function setSort(k: SortKey) {
    if (k === sortKey) return
    const p = app.get().panels[panel.id] ?? panel
    void execute('panel.setParams', {panelId: panel.id, params: {...p.params, sortKey: k}})
  }

  function pick(r: {code: string; name: string}) {
    if (link === 'none') return
    void execute('link.setSymbol', {link, panelId: panel.id, code: r.code, name: r.name})
  }

  function backToSector() {
    if (link === 'none' || !sector) return
    void execute('link.setSector', {link, panelId: panel.id, bk: sector.bk, name: sector.name})
  }

  function openMenu(e: {clientX: number; clientY: number}, r: {code: string; name: string}) {
    setMenu({code: r.code, name: r.name,list:rows,origin:sector?.name||'板块成分', x: e.clientX, y: e.clientY})
  }

  const updated = asOfText(feed.asOf, feed.fetchedAt)
  const columnPlan = useMemo(() => planColumns(
    COLS.map((c, i): TableColSpec => c.min != null
      ? {key: c.key, main: true}
      : {key: c.key, width: c.width!, keep: c.key === sortKey && c.key !== 'changePercent' ? 1.5 : c.keep ?? i + 1}),
    {mainMin: COLS[0].min},
  ), [sortKey])
  const view = colView(columnPlan, tableW)
  const cols = COLS.filter(c => view.visible.has(c.key) && (feed.anchor===memberDay||!['mainNetInflow','mainNetInflowPct','turnoverRate','volumeRatio','flowMarketCap'].includes(c.key)))
  const sortHidden = !cols.some(c => c.sortable && c.key === sortKey)
  const status = page?.status ?? null
  const keepSummaryVisible = h >= 310 && w >= 310
  const distribution = (
    <ChangeDistribution
      stats={feed.distribution} count={rows.length}
      onBand={(i,label)=>openBand(sector?.name+' · '+label,rows.filter(r=>r.band===i).map(r=>({code:tsCode(r.code),name:r.name,pct:r.changePct??undefined,close:r.price??undefined,amount:r.dealAmount??undefined})))}
      sourceTotal={page?.sourceTotal ?? null}
      partial={status === 'partial'}
      limitUpCount={limitUpCount}
      sectorChangePct={sectorChangePct}
      asOfTime={memberTime}
      compact={presentation === 'overlay'}
      collapsed={summaryCollapsed}
      onToggleCollapse={() => setSummaryCollapsed(v => !v)}
      selected={selectedRow ? {name: selectedRow.name, changePct: selectedRow.changePct} : null}
    />
  )
  const errText = page ? errorsText(page.errors) : ''
  const footLeft = !page
    ? (feed.error ? '未取到' : '')
    : status === 'partial' ? partialText(page)
    : status === 'unavailable' ? '未取到'
    : `${rows.length} 只 · ${sector?.name ?? ''}`
  const timePrefix = page?.asOf ? '截至' : '取于'
  const providerLabel = page ? shortProvider(page.provider) : null
  const footRight = !page ? (
    feed.error ? '未取到' : ''
  ) : (
    <InlineCitation
      tone={status === 'partial' || updated === '—' ? 'warn' : 'muted'}
      label={footProvenance(providerLabel, updated === '—' ? null : updated)}
      heading={`${sector?.name ?? '板块'}成分股依据`}
      badge={status === 'partial' ? '部分返回' : '完整快照'}
      facts={[
        {label: '数据通道', value: providerLabel ?? '来源未记录'},
        {label: '数据时刻', value: updated === '—' ? '时点未知' : `${timePrefix} ${updated}`},
        {label: '样本覆盖', value: `已取 ${rows.length} / 源共 ${page.sourceTotal ?? '—'} 只`},
        {label: '排序口径', value: `按${sortLabel}降序（缺值排末）`},
      ]}
    >
      {errText && <div className="text-[11px] text-warn">{errText}</div>}
    </InlineCitation>
  )

  return (
    <div className="@container relative flex min-h-0 flex-1 flex-col">
      {sector && (
        <PanelToolbar className="flex-wrap gap-y-1">
          <span className="min-w-0 max-w-full truncate text-[14px] font-semibold text-fg" title={sector.name}>{sector.name}</span>
          <span className="num flex-none text-[11px] text-faint @max-[320px]:hidden">{sector.bk}</span>
          {feed.anchor&&feed.anchor!==memberDay&&<span className="text-[11px] text-warn">{feed.anchor.slice(4,6)}-{feed.anchor.slice(6)} 名单</span>}
          <span className="flex-1" />
          <Segmented
            ariaLabel="成分股画法"
            value={presentation}
            options={VIEW_OPTIONS}
            onChange={setView}
          />
          {(mini || (presentation === 'table' && sortHidden)) && (
            <SelectMenu
              ariaLabel="排序字段"
              variant="quiet"
              prefix="按"
              value={sortKey}
              options={SORT_OPTIONS}
              onChange={setSort}
              title={mini ? '小图按所选字段降序取前 40 只' : '这一档宽度下排序列已收起，排序仍在这里切换'}
            />
          )}
          <PopoverPanel
            ariaLabel="板块关联动作"
            width={196}
            trigger={({open, toggle, ref}) => (
              <button
                ref={ref}
                type="button"
                aria-label="板块更多动作"
                aria-expanded={open}
                title="看板块走势 / 展开板块看板"
                onClick={toggle}
                className={cn('ib flex-none', open && 'bg-hover text-fg')}
              >
                <MoreHorizontal size={14} />
              </button>
            )}
          >
            {close => (
              <div className="flex flex-col gap-0.5">
                <button
                  type="button"
                  onClick={() => {
                    close()
                    backToSector()
                  }}
                  title={link === 'none' ? '本格未加入联动组，先右键容器设一个联动组' : '同组日K/分时切回板块走势'}
                  className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12px] text-fg transition-colors hover:bg-hover"
                >
                  <LineChart size={13} className="flex-none text-muted" />
                  <span>看板块走势</span>
                </button>
                {!fixed && !isStagePanel(panel.id) && (
                  <button
                    type="button"
                    onClick={() => {
                      close()
                      void execute('board.openContext', {bk: sector.bk, name: sector.name})
                    }}
                    title="查看板块排行、日 K 和成分股分时叠加"
                    className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12px] text-fg transition-colors hover:bg-hover"
                  >
                    <LayoutDashboard size={13} className="flex-none text-muted" />
                    <span>铺开板块看板</span>
                  </button>
                )}
              </div>
            )}
          </PopoverPanel>
        </PanelToolbar>
      )}

      {!sector ? (
        <PanelEmpty>在「板块」里点一个行业或概念，这里列出它的成分股。</PanelEmpty>
      ) : (
        <FeedGate feed={feed} loading={`正在取 ${sector.name} 成分股…`} showPartial>
          {() => (
            status === 'unavailable' ? (
              <PanelEmpty>
                <div>{UNAVAILABLE_TEXT}</div>
                {page?.note && <div className="mt-1">{page.note}</div>}
                {errText && <div className="mt-1 text-faint">{errText}</div>}
              </PanelEmpty>
            ) : status === 'empty' ? (
              <PanelEmpty>
                <div>{EMPTY_TEXT}（0 只）</div>
                {errText && <div className="mt-1 text-faint">{errText}</div>}
              </PanelEmpty>
            ) : rows.length === 0 ? (
              <PanelEmpty>没有取到成分股。</PanelEmpty>
            ) : presentation === 'overlay' ? (
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                {distribution}
                <ConstituentOverlay
                  key={`${sector.bk}:${memberDay ?? ''}`}
                  rows={rows}
                  day={memberDay}
                  activeCode={activeCode}
                  compact={h < 340}
                  onPick={clickStock}
                />
              </div>
            ) : (
              <>
                {keepSummaryVisible && distribution}
                <ScrollArea onWidthChange={setScrollW}>
                  {!keepSummaryVisible && distribution}
                  {mini ? (
                    <div className="px-3.5 pb-3 pt-1">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                        <span className="num text-muted">
                          前 {sparkRows.length} 只（按{sortLabel}） · 各股独立缩放（虚线为昨收 0%）
                        </span>
                        <ChartLegend items={MINI_LEGEND} />
                      </div>
                      {sparks.quality === 'error' && !sparks.data && (
                        <PanelStatusBar tone="partial" className="mx-0 mb-2">
                          分时未取到（{sparks.error}），各股小图以斜纹占位，不画平线
                        </PanelStatusBar>
                      )}
                      {sparks.quality === 'partial' && sparks.error && (
                        <PanelStatusBar tone="partial" className="mx-0 mb-2">
                          {sparks.error}，缺失个股以斜纹占位
                        </PanelStatusBar>
                      )}
                      <MiniTrendGrid
                        lo={-half}
                        hi={half}
                        onPick={code => { const r = rows.find(x => x.code === code); if (r) clickStock(r) }}
                        onOpen={code => { const r = rows.find(x => x.code === code); if (r) openStock(r) }}
                        items={sparkRows.map(r => {
                          const absolute = prices.get(r.code)
                          const cross = stockMap.get(bareCode6(r.code))
                          const badge = sparkRoleBadge(r, cross)
                          const extraHint = [
                            cross?.pool ? `${cross.pool.shortLabel}${cross.pool.firstSeal ? `(${cross.pool.firstSeal}封)` : ''}` : null,
                            r.dealAmount != null ? `成交 ${fmtMoney(r.dealAmount)}` : null,
                          ].filter(Boolean).join(' · ')
                          return {
                            key: r.code,
                            title: r.updated === false && r.price != null ? r.name + ' · 上次 ' + (r.lastTime?.slice(11,19) || '') : r.name,
                            value: absolute ? fmtPrice(lastKnown(absolute)?.y ?? null) + ' 元' : fmtPct(r.changePct),
                            tone: r.changePct == null || r.changePct === 0 ? 'flat' : r.changePct > 0 ? 'up' : 'down',
                            points: sparks.data ? absolute ?? series.get(r.code) ?? [] : null,
                            absolute: !!absolute,
                            limit: r.limitUp,
                            highlight: activeCode === r.code.toLowerCase(),
                            badge,
                            hint: `${r.name} ${r.code} ${fmtPct(r.changePct)}${extraHint ? ` · ${extraHint}` : ''}${fixed && link === 'none' ? ' · 点击：切到这只的个股看板' : ' · 点击：同组标的切过去 · 双击：打开个股看板'}`,
                          }
                        })}
                      />
                    </div>
                  ) : (
                    <table className="tbl">
                      <thead className="sticky top-0 z-(--z-sticky) bg-panel">
                        <tr>
                          {cols.map(c => {
                            const active = c.sortable && c.key === sortKey
                            return (
                              <th
                                key={c.key}
                                data-align={c.left ? 'left' : undefined}
                                style={cellStyle(columnPlan, c.key, view.mainW)}
                                aria-sort={c.sortable ? (active ? 'descending' : 'none') : undefined}
                                title={c.sortable ? `点击按${c.label}降序（未知值排最后）` : undefined}
                                className={cn('group/th', c.left && 'text-left')}
                              >
                                {c.sortable ? (
                                  <button
                                    type="button"
                                    onClick={() => setSort(c.key as SortKey)}
                                    className={cn(
                                      'flex w-full items-center gap-0.5 whitespace-nowrap transition-colors hover:text-fg',
                                      active && 'font-semibold text-fg',
                                      c.left ? 'justify-start' : 'justify-end',
                                    )}
                                  >
                                    <span>{c.label}</span>
                                    {active ? (
                                      <ArrowDown size={11} className="flex-none text-accent" />
                                    ) : (
                                      <ArrowDown size={10} className="flex-none text-faint opacity-0 transition-opacity group-hover/th:opacity-50" />
                                    )}
                                  </button>
                                ) : c.label}
                              </th>
                            )
                          })}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map(r => {
                          const cross = stockMap.get(bareCode6(r.code))
                          return (
                            <tr
                              key={r.code}
                              className="group"
                              aria-selected={activeCode === r.code.toLowerCase()}
                              title={link === 'none' ? `${r.name} ${r.code}` : `点击：同组日K/分时切到「${r.name}」，成分股表保留 · 右键：个股上下文或加自选`}
                              onClick={() => clickStock(r)}
                              onContextMenu={e => {
                                e.preventDefault()
                                e.stopPropagation()
                                setMenu({code: r.code, name: r.name,list:rows,origin:sector?.name||'板块成分', x: e.clientX, y: e.clientY, onOpenContext: () => openStock(r)})
                              }}
                            >
                              {cols.map(c => c.key === 'name' ? (
                                <td key={c.key} data-align="left" className="min-w-0 text-left" data-superchart-code={r.code} data-superchart-name={r.name}>
                                  <div className="flex min-w-0 items-center gap-1">
                                    {cross?.inWatchlist?'★':null}
                                    <button
                                      type="button"
                                      aria-label={`${r.name} ${codeText(r.code)}`}
                                      onClick={e => { e.stopPropagation(); clickStock(r) }}
                                      className="min-w-0 truncate rounded-sm text-left font-medium hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
                                    >
                                      {r.name}
                                    </button>
                                    {r.updated === false && r.price != null && (
                                        <span className="num flex-none text-[11px] text-muted" title={r.lastTime}>上次 {r.lastTime?.slice(11,19)}</span>
                                      )}
                                      {view.mainW >= 198 && (
                                      <span className="num flex-none text-[11px] text-faint">{codeText(r.code)}</span>
                                    )}
                                    {cross?.pool?.shortLabel}
                                    {view.mainW >= 158 && (
                                      <span
                                        className="ml-auto cursor-pointer px-0.5 text-muted invisible hover:text-fg group-hover:visible"
                                        title="加入自选"
                                        onClick={e => { e.stopPropagation(); openMenu(e, r) }}
                                      >＋</span>
                                    )}
                                  </div>
                                </td>
                              ) : (
                                <td key={c.key} className={cn('num', dirClass(cellDir(r, c.key)))}>{cellOf(r, c.key)}</td>
                              ))}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  )}
                </ScrollArea>
              </>
            )
          )}
        </FeedGate>
      )}

      {sector && (
        <PanelFoot
          left={footLeft}
          right={footRight}
        />
      )}

      <span
        className="sr-only"
        data-constituents={sector?.bk ?? ''}
        data-bk={sector?.bk ?? ''}
        data-sort={sortKey}
        data-rows={rows.length}
        data-status={status ?? ''}
        data-source-total={page?.sourceTotal ?? ''}
        data-failed-pages={page?.failedPages.join(',') ?? ''}
        data-symbol={current ?? ''}
      />

      {menu && <AddToWatchMenu target={menu} onClose={() => setMenu(null)} />}
    </div>
  )
}
