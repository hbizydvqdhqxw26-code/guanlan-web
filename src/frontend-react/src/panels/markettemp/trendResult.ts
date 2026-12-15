import type {MarketTrend} from '../../core/backend.ts'
import type {FeedResult} from '../../core/feed.ts'
import {INDEX_CODES, INDEX_NAMES} from '../../core/overviewModel.ts'
import {normalizeAsOf} from '../../lib/contract.ts'
import {num} from '../../lib/format.ts'
import {hhmm} from '../minute/model.ts'
import type {AmountIn, IndexIn} from './model.ts'

/** 指数固定顺序与 Go `msIndexDefs` 一致；部分失败时位置不跳。 */
export const INDEX_ORDER: readonly string[] = INDEX_CODES

export interface MarketTrendData {
  provider?: string | null
  indices: IndexIn[]
  amount: AmountIn
}

export function emptyAmount(): AmountIn {
  return {
    today: [],
    prev: [],
    todayTotal: null,
    todaySH: null,
    todaySZ: null,
    prevTotal: null,
    prevAtNow: null,
    diffPct: null,
    todayDate: null,
    prevDate: null,
    lastTime: null,
  }
}

export function indexCards(indices: IndexIn[]): IndexIn[] {
  return INDEX_CODES.map(code => indices.find(i => i.code === code) ?? {
    code,
    name: INDEX_NAMES[code],
    date: null,
    preClose: null,
    price: null,
    changePct: null,
    points: [],
  })
}

function indexFrom(r: MarketTrend['indices'][number]): IndexIn | null {
  if (!r?.code) return null
  const pc = num(r.preclose)
  return {
    minuteError: r.minuteError,
    provider: String(r.provider ?? '').trim() || null,
    code: r.code,
    name: String(r.name ?? r.code),
    date: String(r.date ?? '').trim() || null,
    preClose: pc != null && pc > 0 ? pc : null,
    price: num(r.price),
    changePct: num(r.change_pct),
    points: (r.points ?? []).map(p => ({
      t: hhmm(p.time),
      pct:num(p.pct),
      price: num(p.price),
      amount: num(p.amount),
    })),
  }
}

function amountFrom(a: MarketTrend['amount'] | null | undefined): AmountIn {
  if (!a) return emptyAmount()
  const today = (a.today ?? []).map(p => ({t: hhmm(p.time), cum: num(p.cum)}))
  const hasToday = (num(a.today_total) ?? 0) > 0 || today.some(p => p.cum != null)
  const prev = (a.prev ?? []).map(p => ({t: hhmm(p.time), cum: num(p.cum)}))
  const prevDate = String(a.prev_date ?? '').trim() || null
  // Go 旧包的 float 零值不证明昨日有数据；有日期且有真实曲线时，零才是有效统计值。
  const hasPrevious = !!prevDate && prevDate !== a.today_date && ((num(a.prev_total) ?? 0) > 0 || (num(a.prev_at_now) ?? 0) > 0 || prev.some(p => p.cum != null))
  const prevAtNow = hasPrevious ? num(a.prev_at_now) : null
  return {
    provider: String(a.provider ?? '').trim() || null,
    changes:a.today?.map(p=>num(p.change)),
    delta:num(a.delta),
    curveEnd: a.curve_incomplete ? a.curve_end || "—" : undefined,
    todayIncomplete: String(a.today_incomplete ?? '').trim() || null,
    today,
    prev,
    todayTotal: hasToday ? num(a.today_total) : null,
    todaySH: hasToday ? num(a.today_sh) : null,
    todaySZ: hasToday ? num(a.today_sz) : null,
    prevTotal: hasPrevious ? num(a.prev_total) : null,
    prevAtNow,
    diffPct: prevAtNow != null && prevAtNow > 0 ? num(a.diff_pct) : null,
    todayDate: String(a.today_date ?? '').trim() || null,
    prevDate,
    lastTime: hasToday ? String(a.last_time ?? '').trim() || today.filter(p => p.cum != null).at(-1)?.t || null : null,
  }
}

/** 未返回的指数只沿用同一交易日的曲线。 */
function mergeIndices(prev: IndexIn[], next: IndexIn[], date: string | null): IndexIn[] {
  const by = new Map<string, IndexIn>(prev.filter(i => date && i.date === date).map(i => [i.code, {...i, retained: true}]))
  for (const i of next) by.set(i.code, i)
  const extra = next.map(i => i.code).filter(c => !INDEX_ORDER.includes(c))
  return [...INDEX_ORDER, ...extra]
    .map(c => by.get(c))
    .filter((x): x is IndexIn => !!x)
}

export function indexAsOf(index: IndexIn | null | undefined): string | null {
  const last = index?.points.at(-1)?.t
  return index?.date && last ? `${index.date} ${last}` : index?.date ?? null
}

/** 把 Go GetMarketTrend 回包映射成 FeedResult；放行旧曲线时保留原日期/时点/取数时刻并透传 stale 与 retryError。 */
export function marketTrendResult(res: MarketTrend | null | undefined, prev: MarketTrendData | null): FeedResult<MarketTrendData> {
  if (!res) throw new Error('没有取到大盘分时')
  const nextIndices = (res.indices ?? []).map(indexFrom)
    .filter((x): x is IndexIn => !!x && ((x.price != null && x.price > 0) || x.points.some(p => p.price != null && p.price > 0)))
  const nextAmount = amountFrom(res.amount)
  const error = String(res.error ?? '').trim()
  const retryError = String(res.retry_error ?? '').trim()
  if (!nextIndices.length && nextAmount.todayTotal == null && nextAmount.prevTotal == null && !nextAmount.today.length && !nextAmount.prev.length) {
    const failure = retryError || error
    if (failure && (retryError || res.stale || res.retry_error === undefined)) throw new Error(failure)
    return {
      data: {indices: [], amount: nextAmount},
      partial: error || nextAmount.todayIncomplete || null,
      asOf: null,
      fetchedAt: normalizeAsOf(res.fetched_at),
    }
  }

  const date = [nextAmount.todayDate, ...nextIndices.map(i => i.date)].reduce<string | null>(
    (latest, current) => current && (!latest || current > latest) ? current : latest, null,
  )
  const indices = mergeIndices(prev?.indices ?? [], nextIndices, date)
  const previousAmount = prev?.amount
  const keepAmount = nextAmount.todayTotal == null && nextAmount.prevTotal == null && !nextAmount.today.length && !nextAmount.todayIncomplete && !nextAmount.prev.length
    && date != null && previousAmount?.todayDate === date && previousAmount.today.length > 0
  const amount = keepAmount ? previousAmount : nextAmount
  const stale = Boolean(res.stale)
  const partial = error
    || nextAmount.todayIncomplete
    || (indices.length > nextIndices.length ? '部分指数未更新，保留同日曲线' : '')
    || (keepAmount ? '两市成交额未更新，保留同日曲线' : '')
  const sources = [...new Set([...indices.map(i => i.provider), amount.provider].filter(Boolean))]
  const provider = sources.join('、') || String(res.provider ?? '').trim() || null
  return {
    data: {indices, amount, provider},
    stale,
    partial: partial || null,
    retryError: retryError || (stale ? (error || '分时来源暂不可用') : '') || (res.retry_error === undefined ? error : '') || null,
    asOf: indexAsOf(indices.find(i => i.code === 'sh000001') ?? indices[0])
      ?? (amount.todayDate && amount.lastTime ? `${amount.todayDate} ${amount.lastTime}` : amount.todayDate),
    fetchedAt: normalizeAsOf(res.fetched_at),
  }
}
