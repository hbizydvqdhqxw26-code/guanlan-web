// A 股交易时段与阶段的前端唯一出处（R-WB-226 / R-WB-204）。
//
// 只在本模块回答「现在处于哪个阶段」：钟点边界、三态阶段、后端绑定解析与本地兜底都在这里。
// 判定来源按优先级：
//  1. 测试注入 ?wb_trading=1/0（source='inject'）
//  2. 后端绑定 App.TradingPhase（source='backend'）；旧宿主只有 IsTradingTime 时用布尔
//  3. 本地兜底（source='local'）：上海时区换算 + 工作日钟点；节假日表由后端给
//
// 契约样例 contracts/vectors/trading_window.json 与 backend/data/trading_calendar.go 共用：
// 本地兜底是同一份契约的另一种执行载体，单测逐条读样例断言，不另抄期望值。
//
// 放在 lib 而不是 core：本模块零依赖，lib/format 与 core/trading 都要用；lib 是叶层，
// 只能被核心层引用（R-WB-227 层界清理，2026-11-11 从 core/ 移来）。

/** 交易阶段：休市 / 盘前活动窗（集合竞价）/ 连续竞价。 */
export type TradingPhase = 'closed' | 'pre_open' | 'continuous'

/** 阶段来源：后端绑定、本地兜底、测试注入。 */
export type TradingSource = 'backend' | 'local' | 'inject'

/** 只看钟点落在哪一段（不看交易日历）。 */
export type ClockSlot = 'pre_market' | 'pre_open' | 'continuous' | 'lunch_break' | 'after_close'

// 上海本地时间的分钟边界，两端都含；秒不参与判定（09:14:59 按 09:14，09:15:00 按 09:15）。
// 盘前活动窗从 09:15 起：集合竞价申报与撮合期间盘口已经在变，取数与盯盘要在这时开始；
// 能不能按连续竞价成交是另一个问题，单独叫 continuous。
const PRE_OPEN_START_MINUTE = 9 * 60 + 15
const CONTINUOUS_AM_START_MINUTE = 9 * 60 + 30
const MORNING_CLOSE_MINUTE = 11 * 60 + 30
const AFTERNOON_OPEN_MINUTE = 13 * 60
const AFTERNOON_CLOSE_MINUTE = 15 * 60

export const TRADING_TIME_ZONE = 'Asia/Shanghai'

const PHASE_LABELS: Record<TradingPhase, string> = {
  closed: '休市',
  pre_open: '集合竞价',
  continuous: '连续竞价',
}

export function isTradingPhase(value: unknown): value is TradingPhase {
  return value === 'closed' || value === 'pre_open' || value === 'continuous'
}

/** 阶段的中文文案：休市 / 集合竞价 / 连续竞价。 */
export function phaseLabel(phase: TradingPhase): string {
  return PHASE_LABELS[phase]
}

function slotOfMinutes(minutes: number): ClockSlot {
  if (minutes < PRE_OPEN_START_MINUTE) return 'pre_market'
  if (minutes < CONTINUOUS_AM_START_MINUTE) return 'pre_open'
  if (minutes <= MORNING_CLOSE_MINUTE) return 'continuous'
  if (minutes < AFTERNOON_OPEN_MINUTE) return 'lunch_break'
  if (minutes <= AFTERNOON_CLOSE_MINUTE) return 'continuous'
  return 'after_close'
}

/** 钟点段落：给行情时点文案这类只有 HH:MM 的场景用。 */
export function clockSlotAtTime(hour: number, minute: number): ClockSlot {
  return slotOfMinutes(hour * 60 + minute)
}

/** 钟点段落换算成交易阶段（不看交易日历）。 */
export function phaseOfSlot(slot: ClockSlot): TradingPhase {
  if (slot === 'pre_open') return 'pre_open'
  if (slot === 'continuous') return 'continuous'
  return 'closed'
}

interface ShanghaiClock {
  /** 上海本地日期 YYYY-MM-DD */
  date: string
  year: number
  month: number
  day: number
  /** 0=周日 … 6=周六 */
  weekday: number
  hour: number
  minute: number
  second: number
  /** 上海本地分钟数 */
  minutes: number
}

const shanghaiClockFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: TRADING_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

/** 同一时刻用任何偏移表达，结论都相同：这里统一换成上海本地钟点。 */
export function shanghaiClock(at: Date): ShanghaiClock {
  const parts = shanghaiClockFormat.formatToParts(at)
  const pick = (type: string) => Number(parts.find(p => p.type === type)?.value ?? NaN)
  const year = pick('year')
  const month = pick('month')
  const day = pick('day')
  const hour = pick('hour')
  const minute = pick('minute')
  const second = pick('second')
  return {
    date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    year,
    month,
    day,
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
    hour,
    minute,
    second,
    minutes: hour * 60 + minute,
  }
}

/** 本地兜底可用的休市日期（上海本地日期 YYYY-MM-DD）；周末总休市，不在此列。
 *  生产环境没有节假日表，只有后端能给；单测用契约样例的 calendar_fixture 注入。 */
export interface TradingCalendar {
  closedDates?: readonly string[]
}

/** 本地兜底：周末与 calendar 里的休市日 closed，其余按上海钟点落在哪个窗。 */
export function localTradingPhase(at: Date = new Date(), calendar?: TradingCalendar | null): TradingPhase {
  const clock = shanghaiClock(at)
  if (clock.weekday === 0 || clock.weekday === 6) return 'closed'
  if (calendar?.closedDates?.includes(clock.date)) return 'closed'
  return phaseOfSlot(slotOfMinutes(clock.minutes))
}

/** 是否处在交易活动窗内（盘前活动窗或连续竞价）；轮询快慢与「要不要盯盘」用这个。 */
export function localInTradingWindow(at: Date = new Date(), calendar?: TradingCalendar | null): boolean {
  return localTradingPhase(at, calendar) !== 'closed'
}

/** 后端阶段绑定形状：新宿主有 TradingPhase，旧宿主可能只有布尔 IsTradingTime。 */
export interface TradingBinding {
  TradingPhase?: () => Promise<unknown>
  IsTradingTime?: () => Promise<boolean>
}

/** 读后端阶段；两条绑定都没有或都失败时返回 null，由调用方走本地兜底。 */
export async function fetchBackendPhase(binding: TradingBinding): Promise<TradingPhase | null> {
  if (typeof binding.TradingPhase === 'function') {
    try {
      const raw = await binding.TradingPhase()
      if (isTradingPhase(raw)) return raw
    } catch {
      // 旧 exe 没有这条绑定或桥调用失败：继续试布尔绑定
    }
  }
  if (typeof binding.IsTradingTime === 'function') {
    try {
      return (await binding.IsTradingTime()) ? 'continuous' : 'closed'
    } catch {
      return null
    }
  }
  return null
}

/** 解析测试注入 `?wb_trading=`：1/true/yes/on → true，0/false/no/off → false，其余视为没有注入。 */
export function parseForcedTrading(raw: string | null | undefined): boolean | null {
  if (raw == null) return null
  const v = raw.trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(v)) return true
  if (['0', 'false', 'no', 'off'].includes(v)) return false
  return null
}

export interface TradingState {
  phase: TradingPhase
  source: TradingSource
}

export interface TradingSources {
  /** 注入结果：true=盘中、false=休市、null=没有注入 */
  forced?: boolean | null
  backend?: TradingBinding | null
  /** 本地兜底的时刻，默认当前时刻 */
  now?: Date
  /** 本地兜底的休市日期 */
  calendar?: TradingCalendar | null
}

/** 按注入 → 后端绑定 → 本地兜底的顺序解析本轮阶段与来源。 */
export async function resolveTradingState(sources: TradingSources = {}): Promise<TradingState> {
  if (sources.forced === true) return {phase: 'continuous', source: 'inject'}
  if (sources.forced === false) return {phase: 'closed', source: 'inject'}
  if (sources.backend) {
    const phase = await fetchBackendPhase(sources.backend)
    if (phase !== null) return {phase, source: 'backend'}
  }
  return {phase: localTradingPhase(sources.now, sources.calendar), source: 'local'}
}
