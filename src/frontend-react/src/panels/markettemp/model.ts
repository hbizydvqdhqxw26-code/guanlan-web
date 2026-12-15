// 大盘温度模型的纯函数：241 格横轴、对称 span、两市成交额判定、财联社异动过滤与标注排布。
// 无运行时依赖；槽位由调用方传入（复用 panels/minute/model.ts 的 SLOTS），Node 单测可直接 import。

export interface TrendPointIn {
  pct?: number | null
  /** HH:MM */
  t: string
  price: number | null
  /** 该分钟成交额（元） */
  amount: number | null
}

export interface IndexIn {
  minuteError?: string
  provider?: string | null
  retained?: boolean
  code: string
  name: string
  date: string | null
  preClose: number | null
  price: number | null
  changePct: number | null
  points: TrendPointIn[]
}

export interface AmountPointIn {
  /** HH:MM */
  t: string
  /** 累计成交额（元） */
  cum: number | null
}

export interface AmountIn {
  curveEnd?: string
  delta?:number|null
  changes?:(number|null)[]
  provider?: string | null
  todayIncomplete?: string | null
  today: AmountPointIn[]
  prev: AmountPointIn[]
  todayTotal: number | null
  todaySH: number | null
  todaySZ: number | null
  prevTotal: number | null
  prevAtNow: number | null
  diffPct: number | null
  todayDate: string | null
  prevDate: string | null
  lastTime: string | null
}

/** 财联社原始条目（Go board.SectorAnchor 的结构子集，模型不 import 后端类型，便于 Node 直测）。 */
export interface RawAnchor {
  c_time?: string
  symbol_code?: string
  symbol_name?: string
  float?: string
}

export interface AnchorEvent {
  /** HH:MM */
  time: string
  name: string
  code: string
  dir: 'up' | 'down'
}

export interface MarkPick {
  k: number
  event: AnchorEvent
  pos: 'top' | 'bottom'
}

export interface AmountState {
  tag: '' | '放量' | '缩量' | '持平'
  diff: number | null
  /** 今日累计 − 昨日同期（元）；缺字段为 null */
  delta: number | null
}

function finite(v: number | null | undefined): number | null {
  return v != null && Number.isFinite(v) ? v : null
}

/** 从 "2026-11-06 09:35:00" / "09:35" 取 HH:MM。 */
export function timeOf(text: unknown): string {
  return (/(\d{2}:\d{2})/.exec(String(text ?? '')) || [])[1] || ''
}

/** 槽位查找：slots 由调用方传入，避免在模型里复制第三份 241 格常量。 */
export function slotIndexIn(slots: string[], time: string): number | undefined {
  const k = slots.indexOf(time)
  return k < 0 ? undefined : k
}

/** 财联社异动过滤（复盘版同口径，日期是诚实边界）：
 *  - c_time 必须以指数交易日开头；非交易日财联社回溯前几日，日期对不上就整条丢掉；
 *  - 只留板块条目（symbol_code 以 cls 开头）且有板块名；
 *  - time 必须落在 241 格内（13:00 不是槽位，午后从 13:01 起）。
 *  指数日期未知时不标：没有日期就无法证明这条异动属于这张图。 */
export function filterAnchors(raw: RawAnchor[], date: string | null, slots: string[]): AnchorEvent[] {
  if (!date) return []
  const out: AnchorEvent[] = []
  for (const a of raw) {
    const ctime = String(a.c_time ?? '')
    if (!ctime.startsWith(date)) continue
    const code = String(a.symbol_code ?? '')
    if (!code.toLowerCase().startsWith('cls')) continue
    const name = String(a.symbol_name ?? '').trim()
    if (!name) continue
    const time = timeOf(ctime)
    if (!time || slotIndexIn(slots, time) === undefined) continue
    out.push({time, name, code, dir: a.float === 'down' ? 'down' : 'up'})
  }
  // 同一分钟多条时按名称稳定排序，标注与 tooltip 的顺序不随接口返回顺序漂移
  return out.sort((a, b) => a.time.localeCompare(b.time) || a.name.localeCompare(b.name))
}

/** 按分钟分组，给 tooltip 用（含因间距/上限被略过的条目：时间点本身是真的）。 */
export function anchorsAt(events: AnchorEvent[]): Record<string, AnchorEvent[]> {
  const out: Record<string, AnchorEvent[]> = {}
  for (const a of events) (out[a.time] || (out[a.time] = [])).push(a)
  return out
}

/** 把指数点落到 241 格：按 HH:MM，落不进去的丢弃（复盘版 MarketTempPanel 同口径，不做序号兜底）。 */
export function mainSlots(points: TrendPointIn[], slots: string[]): {price: (number | null)[]; amount: (number | null)[]} {
  const price: (number | null)[] = Array.from({length: slots.length}, () => null)
  const amount: (number | null)[] = Array.from({length: slots.length}, () => null)
  for (const p of points) {
    const k = slotIndexIn(slots, p.t)
    if (k === undefined) continue
    price[k] = p.price
    amount[k] = p.amount
  }
  return {price, amount}
}

/** 成交额累计点落到 241 格，并换成「亿」。 */
export function amountSlots(points: AmountPointIn[], slots: string[]): (number | null)[] {
  const out: (number | null)[] = Array.from({length: slots.length}, () => null)
  for (const p of points) {
    const k = slotIndexIn(slots, p.t)
    if (k === undefined || p.cum == null || !Number.isFinite(p.cum)) continue
    out[k] = p.cum / 1e8
  }
  return out
}

/** 大图 Y 轴：以昨收为中心，span = max(最高−昨收, 昨收−最低, |昨收|×0.002) × headroom。
 *  昨收未知时按首点兜底并标 hasPreClose=false（视图据此不画假的百分比轴/昨收线）。 */
export function marketScale(
  index: Pick<IndexIn, 'preClose' | 'points'>,
  headroom = 1.12,
): {base: number; span: number; hasPreClose: boolean} {
  const prices = index.points.map(p => p.price).filter((v): v is number => v != null && Number.isFinite(v))
  const hasPreClose = index.preClose != null && index.preClose > 0
  const base = hasPreClose ? index.preClose! : prices[0] ?? 0
  let maxDev = 0
  for (const v of prices) maxDev = Math.max(maxDev, Math.abs(v - base))
  const floor = base > 0 ? Math.abs(base) * 0.002 : 0.01
  const span = Math.max(maxDev, floor) * headroom
  return {base, span: span > 0 ? span : 0.01, hasPreClose}
}

/** 在原始横轴上断开缺失点。 */
export function sparkPoints(points: {price: number | null}[], width = 64, height = 20): string {
  const valid = points.map(p=>p.price).filter((v): v is number => v != null && Number.isFinite(v) && v > 0)
  if (valid.length < 2) return ''
  const lo = Math.min(...valid), span = Math.max(...valid) - lo || 1
  let move = true, path = ''
  points.forEach(({price:v},i) => {
    if (v == null || !Number.isFinite(v) || v<=0) {move=true; return}
    path += (move?'M':'L')+(i/(points.length-1)*width).toFixed(1)+','+(height-2-(v-lo)/span*(height-4)).toFixed(1)
    move=false
  })
  return path
}

/** 放量/缩量：±3% 为界；必须同时有 diff_pct、今日累计、昨日同期 > 0，缺一样就不判定。
 *  只给分母（昨日同期）设正数门槛，今日累计为 0 是早盘真实值，不当成缺字段，也不拿 0 当分母。 */
export function amountState(a: AmountIn): AmountState {
  const d = finite(a.diffPct)
  const today = finite(a.todayTotal)
  const prev = finite(a.prevAtNow)
  if (a.todayIncomplete || d == null || today == null || prev == null || prev <= 0) {
    return {tag: '', diff: null, delta: null}
  }
  return {
    tag: d >= 3 ? '放量' : d <= -3 ? '缩量' : '持平',
    diff: d,
    delta: a.delta === undefined ? today - prev : a.delta,
  }
}

/** 一个标注至少占 34px；同侧上下交替，所以同侧实际隔两个标注。宽度扣除左右网格留白。 */
export function labelGapSlots(width: number, count: number, gapPx = 34): number {
  const w = Math.max(160, (width || 420) - 106)
  return Math.max(4, Math.round(gapPx / (w / count)))
}

/** 挑出可画的异动点（复盘版 buildMarks 同口径）：
 *  - 一个板块一天只标第一次，被间距规则略过的不算标过，后面再异动还能补上；
 *  - 最多 14 个，名字上下交替；没有价格的格子不标。 */
export function selectAnchors(
  events: AnchorEvent[],
  prices: (number | null)[],
  slots: string[],
  width: number,
  max = 14,
  gapPx = 34,
): {top: MarkPick[]; bottom: MarkPick[]} {
  const gap = labelGapSlots(width, slots.length, gapPx)
  const out: {top: MarkPick[]; bottom: MarkPick[]} = {top: [], bottom: []}
  const used = new Set<string>()
  let last = -1e9
  let n = 0
  for (const event of events) {
    if (n >= max) break
    const k = slotIndexIn(slots, event.time)
    if (k === undefined || prices[k] == null) continue
    if (k - last < gap) continue
    if (used.has(event.name)) continue
    last = k
    used.add(event.name)
    const pos: MarkPick['pos'] = n % 2 === 0 ? 'top' : 'bottom'
    out[pos].push({k, event, pos})
    n += 1
  }
  return out
}

/** 取序列中最后一个有限数值，供指数涨幅与全市场中位数做剪刀差对照。 */
export function latestFinite(values: readonly (number | null)[] | null | undefined): number | null {
  if (!values?.length) return null
  for (let i = values.length - 1; i >= 0; i--) {
    const v = values[i]
    if (v != null && Number.isFinite(v)) return v
  }
  return null
}

/** 格式化带正负号的成交额增减（元 -> 亿 / 万亿）。 */
export function fmtSignedMoneyDelta(deltaYuan: number | null): string {
  if (deltaYuan == null || !Number.isFinite(deltaYuan)) return '—'
  const sign = deltaYuan > 0 ? '+' : deltaYuan < 0 ? '-' : ''
  const abs = Math.abs(deltaYuan)
  if (abs >= 1e12) return `${sign}${(abs / 1e12).toFixed(2)}万亿`
  if (abs >= 1e8) return `${sign}${Math.round(abs / 1e8).toLocaleString('zh-CN')}亿`
  if (abs >= 1e4) return `${sign}${Math.round(abs / 1e4).toLocaleString('zh-CN')}万`
  return `${sign}${Math.round(abs)}`
}
