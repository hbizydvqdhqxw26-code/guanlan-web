import {useMemo, useRef, useState, type KeyboardEvent, type PointerEvent} from 'react'
import {Check, ChevronDown, X} from 'lucide-react'
import {usePanelBox} from '../../core/tier'
import {cn} from '../../lib/cn'
import {dirClass, fmtPct} from '../../lib/format'
import {SLOTS} from '../../lib/minuteSeries'
import {PopoverPanel} from '../../ui/HoverCard'
import {autoSparkBounds, lastKnown, linePath, SESSION_MINUTES, zeroY, type SeriesPoint} from '../../views/series'
import {sparkHalf} from './sparkScale'

const MAX_LINES = 6
const DEFAULT_LINES = 3
const FALLBACK_W = 480
const FALLBACK_H = 160
const STYLES = [
  {color: 'var(--chart-price)', dash: undefined},
  {color: 'var(--chart-avg)', dash: '6 2'},
  {color: 'var(--accent)', dash: '2 2'},
  {color: 'var(--fg)', dash: '7 2 1 2'},
  {color: 'var(--up)', dash: '4 2'},
  {color: 'var(--down)', dash: '1 2'},
] as const

interface OverlayMember {
  code: string
  name: string
  changePct?: number | null
}

interface ConstituentOverlayPlotProps<Row extends OverlayMember> {
  rows: readonly Row[]
  day: string | null
  /** 同一交易日、按昨收计算的涨跌百分数。x 为连续竞价分钟槽 0–240，缺值可省略或填 null。 */
  series: ReadonlyMap<string, readonly SeriesPoint[]>
  activeCode?: string | null
  compact?: boolean
  status?: 'loading' | 'ready' | 'error'
  selectedCodes?: readonly string[]
  onSelectedCodesChange?: (codes: string[]) => void
  onPick?: (row: Row) => void
}

export function defaultOverlayCodes(rows: readonly OverlayMember[], activeCode?: string | null): string[] {
  const active = activeCode?.toLowerCase()
  const chosen = rows.find(row => row.code.toLowerCase() === active)
  return [...new Set([...(chosen ? [chosen.code] : []), ...rows.slice(0, DEFAULT_LINES).map(row => row.code)])].slice(0, DEFAULT_LINES)
}

function alignSlots(points: readonly SeriesPoint[] | undefined): SeriesPoint[] {
  if (!points?.length) return []
  const slots = SLOTS.map((_, x): SeriesPoint => ({x, y: null}))
  for (const {x, y} of points) {
    if (!Number.isInteger(x) || x < 0 || x >= slots.length) continue
    slots[x].y = y != null && Number.isFinite(y) ? y : null
  }
  return lastKnown(slots) ? slots : []
}

export function ConstituentOverlayPlot<Row extends OverlayMember>({
  rows, day, series, activeCode = null, compact = false, status = 'ready',
  selectedCodes, onSelectedCodesChange, onPick,
}: ConstituentOverlayPlotProps<Row>) {
  const [localCodes, setLocalCodes] = useState<string[] | null>(null)
  const [cursor, setCursor] = useState<number | null>(null)
  const [focused, setFocused] = useState<string | null>(null)
  const [pickerQuery, setPickerQuery] = useState('')
  const plotBoxRef = useRef<HTMLDivElement>(null)
  const plotBox = usePanelBox(plotBoxRef)
  const W = Math.max(1, Math.round(plotBox.w || FALLBACK_W))
  const H = Math.max(compact ? 112 : 156, Math.round(plotBox.h || FALLBACK_H))
  const codes = useMemo(
    () => [...new Set(selectedCodes ?? localCodes ?? defaultOverlayCodes(rows, activeCode))].slice(0, MAX_LINES),
    [selectedCodes, localCodes, rows, activeCode],
  )
  const selected = useMemo(() => codes.flatMap((code, i) => {
    const row = rows.find(r => r.code === code)
    if (!row) return []
    const points = day ? alignSlots(series.get(code) ?? series.get(code.toLowerCase())) : []
    return [{row, ...STYLES[i % STYLES.length], points}]
  }), [codes, day, rows, series])
  const filteredRows = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase()
    if (!q) return rows
    return rows.filter(r => r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q))
  }, [rows, pickerQuery])
  const {covered, half, latest} = useMemo(() => ({
    covered: selected.filter(item => item.points.length > 0).length,
    half: sparkHalf(selected.map(item => item.points)),
    latest: Math.max(-1, ...selected.map(item => lastKnown(item.points)?.x ?? -1)),
  }), [selected])
  const slot = cursor ?? latest
  const time = SLOTS[slot]
  const minPlotH = compact ? 'min-h-[112px]' : 'min-h-[156px]'
  const padY = 8
  const y = (value: number) => H / 2 - value / half * (H / 2 - padY)
  const x = (index: number) => index / SESSION_MINUTES * W
  const active = activeCode?.toLowerCase()
  const LegendLabel = onPick ? 'button' : 'span'

  function changeCodes(next: string[]) {
    if (selectedCodes === undefined) setLocalCodes(next)
    onSelectedCodesChange?.(next)
  }

  function moveCursor(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    const ratio = (event.clientX - bounds.left) / bounds.width
    setCursor(Math.max(0, Math.min(SESSION_MINUTES, Math.round(ratio * SESSION_MINUTES))))
  }

  function moveCursorByKey(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape'].includes(event.key)) return
    event.preventDefault()
    if (event.key === 'Escape') setCursor(null)
    else if (event.key === 'Home') setCursor(0)
    else if (event.key === 'End') setCursor(SESSION_MINUTES)
    else setCursor(Math.max(0, Math.min(SESSION_MINUTES, Math.max(slot, 0) + (event.key === 'ArrowLeft' ? -1 : 1))))
  }

  return (
    <section aria-label="同组分时叠加" className="flex min-h-0 flex-1 flex-col px-3 pb-2 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="num text-[11px] text-muted">
          {time ? `${cursor == null ? '截至' : '查看'} ${time}` : '同日分时'} · 较昨收
          {day && <time className="ml-1.5 text-faint" dateTime={day}>{day}</time>}
        </span>
        {rows.length > 0 && (
          <PopoverPanel
            ariaLabel="多选分时对照"
            width={286}
            trigger={({open, toggle, ref}) => (
              <button
                ref={ref}
                type="button"
                aria-expanded={open}
                title={`同图最多多选对比 ${MAX_LINES} 只成分股`}
                onClick={toggle}
                className={cn(
                  'inline-flex h-6 cursor-pointer items-center gap-1 rounded-ctl border border-line bg-tile px-2 text-[11px] font-medium text-fg transition-colors hover:bg-hover',
                  open && 'bg-hover',
                )}
              >
                <span>加对照</span>
                <span className="num text-[10.5px] text-muted">{codes.length}/{MAX_LINES}</span>
                <ChevronDown size={11} className={cn('text-faint transition-transform', open && 'rotate-180')} />
              </button>
            )}
          >
            {() => (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={pickerQuery}
                    onChange={e => setPickerQuery(e.target.value)}
                    placeholder="筛名称或代码…"
                    aria-label="筛选对照成分股"
                    className="field h-6 min-w-0 flex-1 !px-2 text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={() => changeCodes(defaultOverlayCodes(rows, activeCode))}
                    className="flex-none cursor-pointer rounded px-1.5 py-0.5 text-[10.5px] text-muted hover:bg-hover hover:text-fg"
                    title="恢复默认前 3 只"
                  >
                    默认
                  </button>
                </div>
                <div className="max-h-[260px] overflow-y-auto pr-0.5">
                  {filteredRows.length === 0 ? (
                    <div className="py-4 text-center text-[11px] text-faint">没有匹配的成分股</div>
                  ) : filteredRows.map(r => {
                    const checkedIdx = codes.indexOf(r.code)
                    const checked = checkedIdx >= 0
                    const atLimit = !checked && codes.length >= MAX_LINES
                    const pts = day ? alignSlots(series.get(r.code) ?? series.get(r.code.toLowerCase())) : []
                    const lastPt = pts.length ? lastKnown(pts) : null
                    const pct = r.changePct ?? (lastPt ? (lastPt.y as number) : null)
                    const b = pts.length ? autoSparkBounds(pts) : null
                    const thumbD = b ? linePath(pts, 44, 18, b.lo, b.hi, SESSION_MINUTES) : ''
                    const thumbZ = b ? zeroY(18, b.lo, b.hi) : 9
                    const thumbColor = pct == null || pct === 0 ? 'var(--muted)' : pct > 0 ? 'var(--up)' : 'var(--down)'
                    return (
                      <button
                        key={r.code}
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={checked}
                        disabled={atLimit}
                        onClick={() => {
                          if (checked) {
                            if (codes.length > 1) changeCodes(codes.filter(c => c !== r.code))
                          } else if (codes.length < MAX_LINES) {
                            changeCodes([...codes, r.code])
                          }
                        }}
                        className={cn(
                          'flex w-full items-center gap-2 rounded-[6px] px-2 py-1 text-left text-[11.5px] transition-colors',
                          checked ? 'bg-row-on text-fg' : 'text-fg hover:bg-hover',
                          atLimit && 'cursor-not-allowed opacity-45',
                        )}
                      >
                        <span
                          className={cn(
                            'grid size-3.5 flex-none place-items-center rounded-[3px] border',
                            checked ? 'border-accent bg-accent text-panel' : 'border-line bg-panel',
                          )}
                          aria-hidden
                        >
                          {checked && <Check size={10} strokeWidth={3} />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium leading-tight">{r.name}</span>
                          <span className="num block text-[10px] leading-tight text-faint">{r.code}</span>
                        </span>
                        {thumbD ? (
                          <svg viewBox="0 0 44 18" preserveAspectRatio="none" className="h-[18px] w-[44px] flex-none" aria-hidden>
                            <line x1="0" x2="44" y1={thumbZ} y2={thumbZ} className="stroke-[var(--line)]" strokeWidth="0.8" strokeDasharray="2 2" />
                            <path d={thumbD} fill="none" stroke={thumbColor} strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
                          </svg>
                        ) : (
                          <span className="h-[18px] w-[44px] flex-none" aria-hidden />
                        )}
                        <span className={cn('num w-[50px] flex-none text-right text-[11px] font-medium', dirClass(pct))}>
                          {fmtPct(pct)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </PopoverPanel>
        )}
      </div>
      <div className="mb-2 mt-1 flex flex-wrap gap-1.5" aria-label="叠加证券及同刻涨幅">
        {selected.map(({row, color, dash, points}) => (
          <div key={row.code} className={cn('flex items-center rounded-md bg-tile', row.code.toLowerCase() === active && 'bg-row-on')}>
            <LegendLabel
              type={onPick ? 'button' : undefined}
              onClick={onPick ? () => onPick(row) : undefined}
              onPointerEnter={() => setFocused(row.code)}
              onPointerLeave={() => setFocused(null)}
              onFocus={() => setFocused(row.code)}
              onBlur={() => setFocused(null)}
              title={onPick ? `查看${row.name}分时 · ${row.code}` : `${row.name} · ${row.code}`}
              className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[11.5px] text-fg hover:bg-hover"
            >
              <svg width="13" height="6" aria-hidden>
                <path d="M0 3H13" stroke={color} strokeWidth="2" strokeDasharray={dash} />
              </svg>
              {row.name}
              <b className={cn('num font-semibold', dirClass(points[slot]?.y ?? null))}>{fmtPct(points[slot]?.y ?? null)}</b>
            </LegendLabel>
            {codes.length > 1 && (
              <button
                type="button"
                aria-label={`移除${row.name}对照`}
                className="grid size-5 shrink-0 place-items-center rounded-[7px] text-muted hover:bg-hover hover:text-fg active:scale-[.96] motion-safe:transition-[background-color,color,transform] motion-safe:duration-[140ms]"
                onClick={() => changeCodes(codes.filter(code => code !== row.code))}
              >
                <X size={11} />
              </button>
            )}
          </div>
        ))}
      </div>
      {latest < 0 ? (
        <div className={cn('flex flex-1 items-center justify-center rounded-md px-3 text-center text-[11.5px] text-muted wb-hatch', minPlotH)}>
          {!day ? '成分交易日未知' : status === 'loading' ? '正在取分时…' : '所选证券暂无同日分时'}
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] gap-x-2">
          <div className={cn('num flex h-full flex-col justify-between py-px text-right text-[11px] text-faint', minPlotH)} aria-hidden>
            <span>+{half}%</span><span>0%</span><span>−{half}%</span>
          </div>
          <div
            ref={plotBoxRef}
            className={cn('h-full min-h-0 cursor-crosshair rounded-sm focus-visible:outline-offset-2', minPlotH)}
            role="slider"
            aria-label="同组分时查看时间"
            aria-valuemin={0}
            aria-valuemax={SESSION_MINUTES}
            aria-valuenow={slot}
            aria-valuetext={time}
            tabIndex={0}
            onPointerMove={moveCursor}
            onPointerDown={moveCursor}
            onPointerLeave={() => setCursor(null)}
            onKeyDown={moveCursorByKey}
          >
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-full w-full" aria-hidden>
              <path d={`M0 ${H / 2}H${W}`} className="stroke-line" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
              <path d={`M${W / 2} 0V${H}`} className="stroke-row-line" vectorEffect="non-scaling-stroke" />
              {[...selected].sort((a, b) => Number(a.row.code === focused) - Number(b.row.code === focused)).map(({row, color, dash, points}) => (
                <path key={row.code} d={linePath(points, W, H - padY * 2, -half, half)} transform={`translate(0 ${padY})`}
                  fill="none" stroke={color} strokeWidth={focused === row.code ? 2.5 : 1.7} strokeDasharray={dash}
                  opacity={focused && focused !== row.code ? 0.35 : 1} vectorEffect="non-scaling-stroke" />
              ))}
              {cursor != null && (
                <>
                  <path d={`M${x(slot)} 0V${H}`} className="stroke-faint" vectorEffect="non-scaling-stroke" strokeDasharray="3 3" />
                  {selected.map(({row, color, points}) => {
                    const value = points[slot]?.y
                    return value == null ? null : <circle key={row.code} cx={x(slot)} cy={y(value)} r="3" fill={color} />
                  })}
                </>
              )}
            </svg>
          </div>
          <div className="col-start-2 mt-1 flex justify-between text-[11px] text-faint num" aria-hidden>
            <span>09:30</span><span>11:30 / 13:00</span><span>15:00</span>
          </div>
        </div>
      )}
      {(covered < codes.length || status === 'error') && status !== 'loading' && (
        <div className="mt-1 text-[11px] text-muted">同日分时 {covered} / {codes.length} 只{status === 'error' ? ' · 刷新失败' : ''}</div>
      )}
    </section>
  )
}
