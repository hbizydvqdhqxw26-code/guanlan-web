// 工作台口径契约的 TS 唯一实现（R-WB-204；规则正文 `investment/设计/工作台口径契约_2026-11-10.md`）：
//   C01 时点 normalizeAsOf、C02 证券代码 normalizeCode、C03 数值 num、C04 单位表。
// 合法值只能由这里的函数产出：AsOf / SecCode 是品牌类型，裸字符串过不了 tsc（G4）。
// 样例在 后端仓 `src/marketdata/contracts/vectors/*.json`（Go 与 Node 读同一份），`contract.test.mjs` 逐条断言（G1）。
//
// 本文件不 import 任何运行时模块（组件、store、format），node --experimental-strip-types 可直接单测。

declare const asOfBrand: unique symbol
declare const secCodeBrand: unique symbol

/** 行情时点 / 取数时刻的合法形态：`YYYY-MM-DD` 或 `YYYY-MM-DD HH:MM:SS`（C01）。只能由 normalizeAsOf 产出。 */
export type AsOf = string & {readonly [asOfBrand]: true}

/** 场内证券代码：`sh|sz|bj` + 6 位（C02）。只能由 normalizeCode 产出。 */
export type SecCode = string & {readonly [secCodeBrand]: true}

/** C01 的提示：date = 同一响应里源给的交易日（任意可认形态）；ref = 本机取数时刻，**只**用来给 MM-DD 推年份。 */
export interface AsOfHint {
  date?: string | null
  /** 本机取数时刻；接受 Date 或 `YYYY-MM-DD HH:MM:SS` 一类的字符串 */
  ref?: string | Date | null
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** 真实日历校验：2 月 30 日、13 月这类不算日期。 */
function isRealDate(y: number, m: number, d: number): boolean {
  if (y < 1900 || y > 2999 || m < 1 || m > 12 || d < 1) return false
  const days = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return d <= days[m - 1]!
}

const isRealTime = (h: number, mi: number, s: number) => h >= 0 && h < 24 && mi >= 0 && mi < 60 && s >= 0 && s < 60

const ymd = (y: number, m: number, d: number) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`
const hms = (h: number, mi: number, s: number) => `${pad(h)}:${pad(mi)}:${pad(s)}`

/** 只认日期本身（C01 的三种日形态）：返回 `{y,m,d}`，认不出 null。 */
function dateParts(raw: unknown): {y: number; m: number; d: number} | null {
  const s = String(raw ?? '').trim()
  if (!s) return null
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s) ?? /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(s)
  if (m) {
    const y = Number(m[1])
    const mo = Number(m[2])
    const d = Number(m[3])
    return isRealDate(y, mo, d) ? {y, m: mo, d} : null
  }
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s)
  if (m) {
    const y = Number(m[1])
    const mo = Number(m[2])
    const d = Number(m[3])
    return isRealDate(y, mo, d) ? {y, m: mo, d} : null
  }
  return null
}

/** ref → 毫秒时间戳（本机时区解释），拿不到 null。 */
function refTime(ref: string | Date | null | undefined): number | null {
  if (ref == null) return null
  if (ref instanceof Date) return Number.isNaN(ref.getTime()) ? null : ref.getTime()
  const s = String(ref).trim()
  const dm = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s)
  if (dm) {
    const t = new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(dm[4] ?? 0), Number(dm[5] ?? 0), Number(dm[6] ?? 0))
    return Number.isNaN(t.getTime()) ? null : t.getTime()
  }
  const t = new Date(s)
  return Number.isNaN(t.getTime()) ? null : t.getTime()
}

/**
 * C01 认不出的四种原因（契约 note 文本 `as_of 未识别：<原串>（<原因>）` 只用这四个）。
 *
 * | 原因 | 什么时候 |
 * |---|---|
 * | 格式不认识 | 非法日期（2026-13-40）、中文、认不出的形态 |
 * | 只有时刻，源没给日期 | `HH:MM[:SS]` 且 hint.date 认不出（不拿本机日期补） |
 * | 只有月日，没有锚点推年份 | `MM-DD HH:MM:SS` 且 ref、date 都没有 |
 * | 月日与锚点对不上 | 回退后仍比锚点早 31 天以上 |
 *
 * 空串、`-`、`--`、`—` 是「源没给」，不是「认不出」：`asOf` 为 null 但 `reason` 也为 null，调用方不写 note。
 */
export type AsOfReject = '格式不认识' | '只有时刻，源没给日期' | '只有月日，没有锚点推年份' | '月日与锚点对不上'

export interface AsOfResult {
  asOf: AsOf | null
  /** asOf 为 null 时为什么；认得出时为 null */
  reason: AsOfReject | null
}

/** C01 时点归一（带原因）：与 normalizeAsOf 同一条实现，多给出认不出的原因，供调用方写 note。
 *  输出仍只有 `YYYY-MM-DD` / `YYYY-MM-DD HH:MM:SS` / null 三种值。 */
export function normalizeAsOfWithReason(raw: unknown, hint: AsOfHint = {}): AsOfResult {
  return asOfOf(raw, hint)
}

/** 契约规定的 note 片段：`as_of 未识别：<原串>（<原因>）`。note 里已有别的说明时用「；」接在后面。 */
export function asOfNote(raw: unknown, reason: AsOfReject): string {
  return `as_of 未识别：${String(raw ?? '').trim()}（${reason}）`
}

/** C01 时点归一：`normalizeAsOf(raw, {date?, ref?})`。
 *  输出只有三种：`YYYY-MM-DD`、`YYYY-MM-DD HH:MM:SS`、`null`。认不出的原串由调用方写进 note，不在这里透传。
 *
 *  认得的入站形态（样例见 vectors/asof.json）：
 *   - `YYYY-MM-DD` / `YYYY/MM/DD` / `YYYYMMDD`
 *   - `YYYY-MM-DD HH:MM[:SS]` / `YYYY-MM-DDTHH:MM:SS+08:00`（去掉时区，按源头本地时刻保留）/ `YYYYMMDDHHMMSS`
 *   - `MM-DD HH:MM:SS`：年份取 ref 的年份，结果晚于 ref 超过 1 天则年份减 1（跨年回退）；没有 ref 返回 null
 *   - `HH:MM[:SS]`：日期只取同一响应里源给的 date，没有就 null（**不拿本机日期补**，ref 不补日期）
 *  空串、`-`、`--`、`—`、非法日期（2026-13-40）、中文（收盘）一律 null。
 */
export function normalizeAsOf(raw: unknown, hint: AsOfHint = {}): AsOf | null {
  return asOfOf(raw, hint).asOf
}

function asOfOf(raw: unknown, hint: AsOfHint): AsOfResult {
  const no = (reason: AsOfReject): AsOfResult => ({asOf: null, reason})
  const yes = (v: string): AsOfResult => ({asOf: v as AsOf, reason: null})
  const s = String(raw ?? '').trim()
  if (!s || s === '-' || s === '--' || s === '—') return {asOf: null, reason: null}

  // 全日期 + 可选时刻（含 ISO 时区后缀：只去后缀，不换算）
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(s)
  if (m) {
    const y = Number(m[1])
    const mo = Number(m[2])
    const d = Number(m[3])
    if (!isRealDate(y, mo, d)) return no('格式不认识')
    if (m[4] == null) return yes(ymd(y, mo, d))
    const h = Number(m[4])
    const mi = Number(m[5])
    const sec = Number(m[6] ?? 0)
    if (!isRealTime(h, mi, sec)) return no('格式不认识')
    return yes(`${ymd(y, mo, d)} ${hms(h, mi, sec)}`)
  }

  // YYYYMMDDHHMMSS
  m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(s)
  if (m) {
    const [y, mo, d, h, mi, sec] = m.slice(1).map(Number) as [number, number, number, number, number, number]
    if (!isRealDate(y, mo, d) || !isRealTime(h, mi, sec)) return no('格式不认识')
    return yes(`${ymd(y, mo, d)} ${hms(h, mi, sec)}`)
  }

  // YYYYMMDD
  const only = dateParts(s)
  if (only) return yes(ymd(only.y, only.m, only.d))

  // MM-DD HH:MM[:SS]：年份锚点先 ref、没有再 date（与 year_rule 与 Go 实现同序）；都没有就 null
  m = /^(\d{1,2})-(\d{1,2}) (\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s)
  if (m) {
    const mo = Number(m[1])
    const d = Number(m[2])
    const h = Number(m[3])
    const mi = Number(m[4])
    const sec = Number(m[5] ?? 0)
    if (!isRealTime(h, mi, sec)) return no('格式不认识')
    const hintDate = dateParts(hint.date)
    const rt = refTime(hint.ref)
    // date 只有日期时按当天 00:00:00 当锚点；ref 用它自己的时刻
    const anchor = rt ?? (hintDate ? new Date(hintDate.y, hintDate.m - 1, hintDate.d).getTime() : null)
    if (anchor == null) return no('只有月日，没有锚点推年份')
    let y = new Date(anchor).getFullYear()
    if (!isRealDate(y, mo, d)) return no('格式不认识')
    let t = new Date(y, mo - 1, d, h, mi, sec).getTime()
    // 跨年：补出来的时刻晚于所选锚点超过 1 天，说明是上一年的（ref 与 date 走同一条判断）
    if (t > anchor + 86400000) {
      y -= 1
      if (!isRealDate(y, mo, d)) return no('格式不认识')
      t = new Date(y, mo - 1, d, h, mi, sec).getTime()
    }
    // 回退后仍早于锚点超过 31 天（含未回退就早出一大截的）：月日与锚点对不上，按认不出处理，返回 null
    if (anchor - t > 31 * 86400000) return no('月日与锚点对不上')
    return yes(`${ymd(y, mo, d)} ${hms(h, mi, sec)}`)
  }

  // HH:MM[:SS]：日期只来自源的 date 提示，ref 不补日期
  m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s)
  if (m) {
    const h = Number(m[1])
    const mi = Number(m[2])
    const sec = Number(m[3] ?? 0)
    if (!isRealTime(h, mi, sec)) return no('格式不认识')
    const hintDate = dateParts(hint.date)
    if (!hintDate) return no('只有时刻，源没给日期')
    return yes(`${ymd(hintDate.y, hintDate.m, hintDate.d)} ${hms(h, mi, sec)}`)
  }

  return no('格式不认识')
}

/**
 * 6 位号码 → 交易所（C02 号段表，与 backend/contract/code.go tradeCodeSegments 及 vectors/code.json 严格一致）。
 * 只判个股 / 场内基金 / 可转债：
 *   沪（sh）：6（主板/科创）、5（沪基金）、900（沪 B）、11（沪可转债）
 *   深（sz）：000-003（深主板）、30（创业板）、200（深 B）、12（深可转债）、15/16/18（深 ETF/LOF/基金）
 *   北（bj）：92（新号段）、4/8（老号段）
 *   其它（指数如 399001/930001、债券回购 204001、未列号段 004xxx/13xxxx）返回 null——市场由源给出，不猜。
 */
export function exchangeOf6(input: string): 'sh' | 'sz' | 'bj' | null {
  const s = String(input ?? '').trim()
  if (!/^\d{6}$/.test(s)) return null
  if (/^[65]/.test(s) || /^900/.test(s) || /^11/.test(s)) return 'sh'
  if (/^00[0-3]/.test(s) || /^30/.test(s) || /^200/.test(s) || /^1[2568]/.test(s)) return 'sz'
  if (/^92/.test(s) || /^[48]/.test(s)) return 'bj'
  return null
}

/**
 * C02 证券代码归一：输出 `sh|sz|bj` + 6 位，或 null。
 * 已带前缀的保持前缀（小写化），不按号段改判；`000001.SZ` 这类后缀形态换前缀；
 * `1.600000` / `0.000001` 这类东财 secid 先取市场再按裸码号段。
 * 裸 6 位只按号码表判，指数、债券回购、未列号段返回 null（市场由源给出）。
 */
export function normalizeCode(raw: unknown): SecCode | null {
  const s = String(raw ?? '').trim().toLowerCase()
  if (!s) return null
  const prefixed = /^(sh|sz|bj)(\d{6})$/.exec(s)
  if (prefixed) return (prefixed[1]! + prefixed[2]!) as SecCode
  const suffixed = /^(\d{6})\.(sh|sz|bj)$/.exec(s)
  if (suffixed) return (suffixed[2]! + suffixed[1]!) as SecCode
  const secid = /^([01])\.(\d{6})$/.exec(s)
  if (secid) {
    if (secid[1] === '1') return ('sh' + secid[2]!) as SecCode
    const ex = exchangeOf6(secid[2]!)
    return ex && ex !== 'sh' ? ((ex + secid[2]!) as SecCode) : null
  }
  if (!/^\d{6}$/.test(s)) return null
  const ex = exchangeOf6(s)
  return ex ? ((ex + s) as SecCode) : null
}

/** 行情输入代码归一：先走 C02 内地码，再认港股与美股；与 Go NormalizeQuoteCode 一致。 */
export function normalizeQuoteCode(raw: unknown): string | null {
  const mainland = normalizeCode(raw)
  if (mainland) return mainland
  const s = String(raw ?? '').trim().toLowerCase()
  if (s.endsWith('.hk') || s.startsWith('hk')) {
    let digits = s.startsWith('hk') ? s.slice(2) : s
    if (digits.endsWith('.hk')) digits = digits.slice(0, -3)
    if (/^[0-9]{1,5}$/.test(digits)) return 'hk' + digits.padStart(5, '0')
  }
  let ticker = ''
  if (s.startsWith('gb_')) ticker = s.slice(3)
  else if (s.startsWith('us_') || s.startsWith('us:')) ticker = s.slice(3)
  else if (s.endsWith('.us')) ticker = s.slice(0, -3)
  else if (s.startsWith('us')) ticker = s.slice(2)
  return /^[a-z][a-z0-9_]{0,15}$/.test(ticker) ? 'gb_' + ticker : null
}

/** 行情搜索等输入入口：认不出时保留去空格、小写后的原始输入；与 Go NormalizeQuoteInput 一致。 */
export function normalizeQuoteInput(raw: unknown): string {
  return normalizeQuoteCode(raw) ?? String(raw ?? '').trim().toLowerCase()
}

/** 东财 secid：板块、内地、港股使用各自市场号，其它市场返回空串；与 Go EastmoneySecID 一致。 */
export function eastmoneySecid(raw: unknown): string {
  const board = String(raw ?? '').trim().toUpperCase()
  if (/^BK\d{4}$/.test(board)) return '90.' + board
  const code = normalizeQuoteCode(raw)
  if (!code) return ''
  const market = code.slice(0, 2)
  if (market === 'sh') return '1.' + code.slice(2)
  if (market === 'sz' || market === 'bj') return '0.' + code.slice(2)
  if (market === 'hk') return '128.' + code.slice(2)
  return ''
}

/** A 股所属板块：只接受 C02 KindStock；指数、ETF、B 股、可转债与港美股均返回空串。 */
export function boardForCode(raw: unknown): string {
  const code = normalizeCode(raw)
  if (!code) return ''
  const market = code.slice(0, 2)
  const digits = code.slice(2)
  if (market === 'sh') {
    if (!/^(?:60|68)/.test(digits)) return ''
    return digits.startsWith('68') ? '科创板' : '主板'
  }
  if (market === 'sz') {
    if (!/^(?:00|30)/.test(digits)) return ''
    return digits.startsWith('30') ? '创业板' : '主板'
  }
  if (market === 'bj' && !digits.startsWith('899') && /^(?:92|4|8)/.test(digits)) return '北交所'
  return ''
}

/** 同花顺原生板块代码保留 .TI，避免被识别为股票。 */
export function thsBoardID(raw: string): string | null {
  const code = raw.trim().toUpperCase()
  return /^\d{6}\.TI$/.test(code) ? code : null
}

/** 6 位裸代码补市场前缀（C02 的第二种入口）：已带 sh/sz/bj 前缀原样返回，
 *  裸 6 位按 `exchangeOf6` 判；号段表不认识时原样返回，交给源再认，不在这里硬猜。 */
export function codeWithMarket(raw: unknown): string {
  const s = String(raw ?? '').trim().toLowerCase()
  if (!s) return ''
  if (/^(sh|sz|bj)\d{6}$/.test(s)) return s
  if (/^\d{6}$/.test(s)) {
    const ex = exchangeOf6(s)
    if (ex) return ex + s
  }
  return s
}

/**
 * C03 数值解析：有限数原样；字符串去空白与千分位逗号后必须是完整数字；
 * 空串、`-`、`--`、`—`、null、非有限数、带 % 或中文单位的字符串、布尔一律 null。
 * 0 永远是 0，不与 null 合并。
 */
export function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v !== 'string') return null
  const s = v.trim().replace(/,/g, '')
  if (!s || s === '-' || s === '--' || s === '—') return null
  // 完整数字：整数/小数/科学计数，前后不许有别的字符（"3.5%"、"12.3亿" 走调用点的显式换算）
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/** 取整数字（C03 同族）：先按 `num` 判定已知，再向零取整；未知仍是 null，真实 0 是 0。 */
export function intOrNull(v: unknown): number | null {
  const n = num(v)
  return n == null ? null : Math.trunc(n)
}

/** C04 单位词表（base 字段名 → 单位；取值必须出自 vocabulary）。样例 vectors/units.json 是唯一出处。 */
export const UNIT_VOCABULARY = ['元', '手', '股', '百分数（3.5 表示 3.5%）', '百分点', '倍', '家', '只', '次', '天', '板', '条', '点'] as const

export type Unit = (typeof UNIT_VOCABULARY)[number]

/** 各字段的基本单位：金额一律元、成交量一律手、比率一律百分数（3.5 表示 3.5%）。 */
export const UNITS_BASE: Readonly<Record<string, Unit>> = {
  price: '元',
  change_amount: '元',
  amount: '元',
  volume: '手',
  orderbook_volume: '手',
  pct: '百分数（3.5 表示 3.5%）',
  amp: '百分数（3.5 表示 3.5%）',
  turnover: '百分数（3.5 表示 3.5%）',
  market_cap: '元',
  net_inflow: '元',
  volume_ratio: '倍',
}

// 仅为沿用价选择显示时点，保留来源、成交、区间覆盖和观察时刻各自的含义。
export interface QuoteTimes {
  sourceTime?: string | null
  tradeTime?: string | null
  barThrough?: string | null
  observedAt?: string | null
}

export const lastQuoteTime = (r: QuoteTimes) =>
  r.sourceTime || r.tradeTime || r.barThrough || r.observedAt || undefined
