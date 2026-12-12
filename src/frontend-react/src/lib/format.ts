// 数字格式：未知一律 '—'，真实 0 照常显示为 0，两者不可互换（v2.1 §8）。
//
// 数值解析与证券代码归一的合法值只由 `lib/contract.ts` 产出（C02/C03，R-WB-204）；
// 本文件不再自写同义实现，`num` / `exchangeOf6` / `normalizeCode` 均直接再导出契约真源。

import {exchangeOf6, normalizeAsOf, thsBoardID, num} from './contract.ts'
import {clockSlotAtTime, localTradingPhase, phaseLabel, shanghaiClock, type TradingPhase} from './tradingWindow.ts'

export {codeWithMarket, exchangeOf6, intOrNull, normalizeQuoteInput as normalizeCode, num} from './contract.ts'

/**
 * 时点文案：有行情时点就写行情时点；没有就写「取于 HH:MM」，绝不拿取数时刻冒充行情时点。
 * 两者都没有才是 '—'。
 */
export function asOfText(asOf: string | null | undefined, fetchedAt?: string | null): string {
  if (asOf) return asOf
  const m = fetchedAt ? /(\d{2}:\d{2})/.exec(fetchedAt) : null
  return m ? `取于 ${m[1]}` : '—'
}

/** 同 asOfText，但两个时点都没有时写空串（工具条/页脚里不留一个孤零零的「—」）。 */
export function asOfTextOrBlank(asOf: string | null | undefined, fetchedAt?: string | null): string {
  const t = asOfText(asOf, fetchedAt)
  return t === '—' ? '' : t
}

function pad2(n: number): string {
  return n < 10 ? '0' + n : String(n)
}

/** 上海全日期时间 `YYYY-MM-DD HH:MM:SS`：包、界面状态与取数时刻统一用交易所上海时区，不随本机时区漂移。 */
export function localStamp(d = new Date()): string {
  const c = shanghaiClock(d)
  return `${c.date} ${pad2(c.hour)}:${pad2(c.minute)}:${pad2(c.second)}`
}

export function localDate(d = new Date()): string {
  return shanghaiClock(d).date
}

export function localHM(d = new Date()): string {
  const c = shanghaiClock(d)
  return `${pad2(c.hour)}:${pad2(c.minute)}`
}

/** 日期框只接受 `YYYY-MM-DD`（不补零、不认斜杠）；空值/坏值交给调用方给默认日期。 */
export function isDateText(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s)
}

/** 日期参数的唯一入口：合法日期原样用，空值/坏值回退到 `now` 的上海日期。 */
export function dateParam(raw: unknown, now = new Date()): string {
  const s = typeof raw === 'string' ? raw.trim() : ''
  return isDateText(s) ? s : localDate(now)
}

/** 市场日期采用上海时区；显式历史日期保持原样。 */
export function marketDateParam(raw: unknown, now = new Date()): string {
  const s = typeof raw === 'string' ? raw.trim() : ''
  return dateParam(isDateText(s) ? s : shanghaiClock(now).date)
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六']

/** 上海钟点与交易阶段的显示文案。
 *  phase 传后端/注入的解析结果时优先用它（本地没有节假日表）；不传时按 d 走本地兜底。 */
export function nowLabel(d = new Date(), phase?: TradingPhase): string {
  const c = shanghaiClock(d)
  const p = phase ?? localTradingPhase(d)
  return `${c.date} ${pad2(c.hour)}:${pad2(c.minute)} 周${WEEK[c.weekday]}（${phaseLabel(p)}）`
}

/** 交易活动窗判定（盘前活动窗或连续竞价）：钟点与阶段只由 lib/tradingWindow.ts 给出。 */
export function inTradingSession(d: Date): boolean {
  return localTradingPhase(d) !== 'closed'
}

export interface ParsedAsOf {
  /** YYYY-MM-DD；只有时刻且没有日期提示时为 null */
  date: string | null
  /** HH:MM:SS */
  time: string | null
}

/** 解析行情时点：全日期、日线日期、MM-DD HH:MM:SS、纯时刻（可带日期提示）。 */
export function parseAsOf(raw: string | null | undefined, dateHint?: string | null, now = new Date()): ParsedAsOf {
  const s = (raw ?? '').trim()
  if (!s) return {date: null, time: null}
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(s)
  if (m) {
    return {date: `${m[1]}-${m[2]}-${m[3]}`, time: m[4] ? `${m[4]}:${m[5]}:${m[6] ?? '00'}` : null}
  }
  m = /^(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(s)
  if (m) {
    let year = shanghaiClock(now).year
    const guess = new Date(`${year}-${m[1]}-${m[2]}T${m[3]}:${m[4]}:${m[5]}+08:00`)
    // 跨年：补出来的时刻在明天以后，说明是上一年（与 Go wbNormalizeAsOf 同规则）
    if (guess.getTime() > now.getTime() + 86400000) year -= 1
    return {date: `${year}-${m[1]}-${m[2]}`, time: `${m[3]}:${m[4]}:${m[5]}`}
  }
  m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s)
  if (m) return {date: (dateHint ?? '').trim() || null, time: `${m[1]}:${m[2]}:${m[3] ?? '00'}`}
  return {date: null, time: null}
}

function phaseOf(time: string): string {
  const [h, m] = time.split(':').map(Number)
  switch (clockSlotAtTime(h, m)) {
    case 'pre_market': return '未开盘'
    case 'pre_open': return '集合竞价'
    case 'continuous': return '盘中'
    case 'lunch_break': return '午间休市'
    case 'after_close': return '已收盘'
  }
}

/** 行情时点的程序标签（模型不推断）：隔夜/未开盘/盘中/午间休市/已收盘/日线/取于/—。 */
export function asOfLabel(asOf: string | null | undefined, fetchedAt?: string | null, asOfDate?: string | null, now = new Date()): string {
  if (asOf) {
    const p = parseAsOf(asOf, asOfDate, now)
    if (p.date && p.time) {
      const tail = p.date === localDate(now) ? phaseOf(p.time) : '隔夜'
      return `${p.date} ${p.time}（${tail}）`
    }
    if (p.date) return `${p.date}（日线）`
    if (p.time) return `${p.time}（时点未给日期）`
    return `${String(asOf).trim()}（未识别的时间格式）`
  }
  if (fetchedAt) return `取于 ${fetchedAt}`
  return '—（未知）'
}

/** 包内 as_of：有时刻但没有日期时，用源给的日期补成 `YYYY-MM-DD HH:MM:SS`。 */
export function fullAsOf(asOf: string | null | undefined, asOfDate?: string | null, now = new Date()): string | null {
  if (!asOf) return null
  const p = parseAsOf(asOf, asOfDate, now)
  if (p.date && p.time) return `${p.date} ${p.time}`
  if (p.date) return p.date
  return asOf
}

/** 短日期「MM-DD」：认 YYYY-MM-DD / YYYYMMDD / 带时刻的全日期（C01 归一后再截）；
 *  认不出的原样返回，空输入返回空串——不编一个日期。 */
export function shortDate(raw: string | null | undefined): string {
  if (raw == null || raw === '') return ''
  const asOf = normalizeAsOf(raw)
  if (asOf) return asOf.slice(5, 10)
  return String(raw)
}

/** 短时点「MM-DD HH:MM」：date 是交易日（YYYY-MM-DD），asOf 可能是 HH:MM:SS（当天）
 *  或 MM-DD HH:MM:SS（旧日）；年份沿用 date。日期认不出时按原串截短，不补一个日期。 */
export function shortStamp(date: string | null | undefined, asOf: string | null | undefined): string {
  const d = normalizeAsOf(date)
  const t = normalizeAsOf(asOf, {date: d})
  const hm = t && t.length >= 16 ? t.slice(11, 16) : ''
  if (d) return d.slice(5, 10) + (hm ? ' ' + hm : '')
  const raw = String(asOf ?? '')
  const md = /^(\d{2}-\d{2})\s+(\d{2}:\d{2})/.exec(raw)
  if (md) return `${md[1]} ${md[2]}`
  // 只有时刻、又没有日期锚点：只写 HH:MM，不把 ':MM' 当日期拼进去
  const hmOnly = /^(\d{2}:\d{2})(?::\d{2})?$/.exec(raw.trim())
  if (hmOnly) return hmOnly[1]
  return raw.length >= 16 ? raw.slice(5, 16) : raw.slice(5)
}

/** 页脚右侧统一的来源与时点摘要：
 *  - 来源与时点都已知：`东财 · 2026-11-06 15:00`；
 *  - 只有时点/日期已知、来源缺失：保留已知日期在前，来源缺失合并为一句 `2026-11-06 · 来源未记录`（绝不连写多个「未知」抢日期注意力）；
 *  - 只有来源已知、时点缺失：`东财 · 时点未知`（或调用方指定的缺失词）；
 *  - 两者都缺失：合并为一句 `来源与时点未记录`。 */
export function footProvenance(
  provider: string | null | undefined,
  stamp: string | null | undefined,
  missingStampLabel = '时点未知',
): string {
  const p = (provider ?? '').trim()
  const t = (stamp ?? '').trim()
  const hasT = !!t && t !== '—'
  if (p && hasT) return `${p} · ${t}`
  if (hasT) return `${t} · 来源未记录`
  if (p) return `${p} · ${missingStampLabel}`
  return '来源与时点未记录'
}

/** 页脚右侧的取数行：`<时点> 取数 · <来源>`；两个时点都没有时只写来源，不写「— 取数」。 */
export function footSource(
  asOf: string | null | undefined,
  fetchedAt: string | null | undefined,
  source: string,
): string {
  const t = asOfText(asOf, fetchedAt)
  return t === '—' ? source : `${t} 取数 · ${source}`
}

/** 正数才算有效报价；0 价格在行情里表示「没有这一档」或「未开盘」，按未知处理。 */
export function price(v: unknown): number | null {
  const n = num(v)
  return n != null && n > 0 ? n : null
}

export function fmtPrice(v: number | null, dp = 2): string {
  return v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', {minimumFractionDigits: dp, maximumFractionDigits: dp})
}

export function fmtPct(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—'
  if (v === 0) return '0.00%'
  return (v > 0 ? '+' : '') + v.toFixed(2) + '%'
}

export function fmtSigned(v: number | null, dp = 2): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return (v > 0 ? '+' : '') + v.toFixed(dp)
}

/** 金额换挡（明细用）：≥1 万亿 2 位「万亿」，≥1 亿 2 位「亿」，≥1 万 2 位「万」，其余取整；未知「—」。
 *  万亿换挡避免 1.28e12 写成 9 字符的「12800.00亿」撑爆市值列宽；万位取 2 位保留资金流比较精度。
 *  成交额摘要另有 fmtMoneySummary（与复盘版对齐），两者不混用。 */
export function fmtMoney(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  if (a >= 1e12) return (v / 1e12).toFixed(2) + '万亿'
  if (a >= 1e8) return (v / 1e8).toFixed(2) + '亿'
  if (a >= 1e4) return (v / 1e4).toFixed(2) + '万'
  return v.toFixed(0)
}

/** 成交额摘要：万亿 2 位 / 亿 2 位 / 万 0 位 / 取整。
 *  只给日K摘要这类摘要位用；明细金额用 fmtMoney。 */
export function fmtMoneySummary(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  if (a >= 1e12) return (v / 1e12).toFixed(2) + '万亿'
  if (a >= 1e8) return (v / 1e8).toFixed(2) + '亿'
  if (a >= 1e4) return (v / 1e4).toFixed(0) + '万'
  return String(Math.round(v))
}

/** 非负比率（换手率、占比、振幅）：未知「—」，不加正号，不换挡。 */
export function fmtRate(v: number | null, dp = 2): string {
  return v == null || !Number.isFinite(v) ? '—' : v.toFixed(dp) + '%'
}

/** 非价格的两位小数（量比、倍数、比值）：不换单位、不加百分号、不加千分位；未知「—」。 */
export function fmtNum(v: number | null, dp = 2): string {
  return v == null || !Number.isFinite(v) ? '—' : v.toFixed(dp)
}

/** 金额固定用「亿」，不随大小换单位。
 *  floor：非零但舍成 0.00 的值写成「<0.01亿」（区间统计这类需要区分「有值但很小」与「真的是 0」的地方）。 */
export function fmtYi(v: number | null, floor = false): string {
  if (v == null) return '—'
  if (floor && v !== 0 && Math.abs(v) < 5e5) return '<0.01亿'
  return (v / 1e8).toFixed(2) + '亿'
}

/** 亿为单位的数字文本，**不带单位**（表头已写「亿」）：2 位小数；未知「—」。
 *  与 fmtYi 的区别只在后缀，两者不能互相顶替。 */
export function fmtYiNumber(v: number | null): string {
  return v == null ? '—' : (v / 1e8).toFixed(2)
}

/** 源给的就是「亿」单位的数字：只补 2 位小数与「亿」，**不再除 1e8**。
 *  与 fmtYi（输入元、除以 1e8）方向相反，两者不能互相顶替。 */
export function fmtYiAlready(v: number | null): string {
  return v == null ? '—' : `${v.toFixed(2)}亿`
}

/** 股数换手数；未知 '—'，真实 0 显示 0。 */
export function fmtHands(v: number | null): string {
  return v == null ? '—' : Math.round(v / 100).toLocaleString('en-US')
}

/** 手数缩写（宽度紧的列）：亿 2 位 / 万 2 位 / 取整。
 *  输入默认是**股**（自动 ÷100 换手）；已按手给的量传 fromLots=true。
 *  输出只写亿/万前缀、不带「手」，调用方按列名决定要不要补（异动写「1.28万手」，自选列头已写手就不补）。 */
export function fmtHandsShort(v: number | null, fromLots = false): string {
  if (v == null) return '—'
  const lots = fromLots ? v : v / 100
  const a = Math.abs(lots)
  if (a >= 1e8) return (lots / 1e8).toFixed(2) + '亿'
  if (a >= 1e4) return (lots / 1e4).toFixed(2) + '万'
  return String(Math.round(lots))
}

/** 已经是手的量（如五档申报）：只做千分位，不再除 100——页面值与包内值一致（H6）。 */
export function fmtLots(v: number | null): string {
  return v == null ? '—' : v.toLocaleString('en-US', {maximumFractionDigits: 2})
}

export type Dir = 'up' | 'down' | 'flat' | 'unk'

export function dir(v: number | null): Dir {
  if (v == null) return 'unk'
  return v > 0 ? 'up' : v < 0 ? 'down' : 'flat'
}

/** 方向对应的文字色类；未知用三级文字色，与真实 0 的「平」色区分。 */
export function dirClass(v: number | null): string {
  return {up: 'text-up', down: 'text-down', flat: 'text-flat', unk: 'text-faint'}[dir(v)]
}

/** 价格小数位按品种：ETF/LOF/可转债、同花顺板块指数 3 位，其余 2 位。 */
export function priceDigits(code: string): number {
  if (thsBoardID(code)) return 3
  const c = code.replace(/^(sh|sz|bj)/i, '')
  return /^(5|15|16|11|12)/.test(c) ? 3 : 2
}

export function clock(d = new Date()): string {
  const c = shanghaiClock(d)
  return `${pad2(c.hour)}:${pad2(c.minute)}:${pad2(c.second)}`
}

/** 6 位号码的号段判定只在 contract.exchangeOf6（C02，样例 vectors/code.json）一处；
 *  本文件顶部的再导出让 normCode6 与各视图共用同一份表。 */

/** 批量粘贴用的 6 位代码补前缀：只替 A 股号段（0/3/4/6/8/9 开头），5 开头基金、1/2 债等返回空串，
 *  交给 GetStockList 按代码或名称再认一次（守复盘版 normCode 的行为，勿改成硬猜）。
 *  号码表仍只用 exchangeOf6；这里只是「批量粘贴不硬猜非股票号段」的策略层。
 *  原在 panels/watchlist/batch.ts，WB-CODE-NORMALIZE-BJ 与 normalizeCode 并到同一处；
 *  batch.ts 因此保持零运行时依赖，`node --experimental-strip-types` 可直接单测。 */
export function normCode6(token: string): string {
  const s = String(token ?? '').trim().toLowerCase()
  if (/^(sh|sz|bj)\d{6}$/.test(s)) return s
  const ts = /^(\d{6})\.(sh|sz|bj)$/i.exec(s)
  if (ts) return ts[2].toLowerCase() + ts[1]
  if (/^\d{6}$/.test(s) && /^[034689]/.test(s)) {
    const ex = exchangeOf6(s)
    if (ex) return ex + s
  }
  return ''
}

const SOURCE_HOST_LABELS: readonly [RegExp, string][] = [
  [/sina\.com\.cn$/i, '新浪'],
  [/eastmoney\.com$/i, '东财'],
  [/(?:gtimg\.cn|qq\.com)$/i, '腾讯'],
  [/10jqka\.com\.cn$/i, '同花顺'],
  [/cninfo\.com\.cn$/i, '巨潮'],
  [/sse\.com\.cn$/i, '上交所'],
  [/szse\.cn$/i, '深交所'],
  [/bse\.cn$/i, '北交所'],
  [/tradingview\.com$/i, 'TradingView'],
]

function labelForHost(host: string): string | null {
  const clean = host.trim().toLowerCase().replace(/:\d+$/, '')
  for (const [re, label] of SOURCE_HOST_LABELS) {
    if (re.test(clean)) return label
  }
  return null
}

function humanizeNetReason(raw: string): string {
  const s = raw.trim()
  if (!s) return ''
  if (/TLS handshake timeout/i.test(s)) return '连接握手超时'
  if (/context deadline exceeded|Client\.Timeout|i\/o timeout|timed?\s*out/i.test(s)) return '请求超时'
  if (/no such host|DNS/i.test(s)) return '域名解析失败'
  if (/connection refused/i.test(s)) return '连接被拒绝'
  if (/\bEOF\b|connection reset|broken pipe|unexpected EOF|forcibly closed|wsarecv|wsasend/i.test(s)) return '连接中断'
  const httpHtml = /HTTP\s+(\d{3})\s*返回\s*HTML/i.exec(s)
  if (httpHtml) return `接口返回异常页（HTTP ${httpHtml[1]}）`
  const httpBadJson = /HTTP\s+(\d{3})\s*响应不是有效\s*JSON/i.exec(s)
  if (httpBadJson) return `接口响应格式异常（HTTP ${httpBadJson[1]}）`
  const httpOnly = /^HTTP\s+(\d{3})$/i.exec(s)
  if (httpOnly) {
    const code = Number(httpOnly[1])
    if (code === 429 || code === 456) return `接口限流（HTTP ${code}）`
    if (code >= 500) return `服务暂不可用（HTTP ${code}）`
    if (code >= 400) return `接口拒绝访问（HTTP ${code}）`
    return `接口异常（HTTP ${code}）`
  }
  return s
}

export function shortError(e: unknown, max = 40): string {
  let s = String((e as {message?: string})?.message ?? e ?? '').replace(/\s+/g, ' ').trim()
  let sourceLabel: string | null = null

  // 1. 提取并剥离带协议的完整 URL（如 Get "https://push2ex.eastmoney.com/...": timeout）
  s = s.replace(/\b(?:Get|Post|Head)\s+"?(https?|wss?):\/\/([^/\s"]+)[^\s"]*"?\s*[:：]?\s*/gi, (_m, _proto, host: string) => {
    sourceLabel ??= labelForHost(host)
    return ''
  })
  s = s.replace(/(https?|wss?):\/\/([^/\s]+)\S*/gi, (_m, _proto, host: string) => {
    sourceLabel ??= labelForHost(host)
    return ''
  })

  // 2. 剥离 Go ReadMarketJSON / SourceBytesGet 产出的无协议 host/path 前缀（如 vip.stock.finance.sina.com.cn/quotes_service/...: HTTP 456）
  s = s.replace(/\b([a-z0-9-]+(?:\.[a-z0-9-]+)+)\/[^\s:：]+(?:\s*[:：]\s*)?/gi, (_m, host: string) => {
    sourceLabel ??= labelForHost(host)
    return ''
  })

  s = s.replace(/^[:：;；\s]+/, '').trim()
  s = humanizeNetReason(s)
  if (!s) s = sourceLabel ? `${sourceLabel}接口暂不可用` : '网络或数据源暂不可用'
  else if (sourceLabel && !s.includes(sourceLabel)) s = `${sourceLabel}${s.startsWith('接口') || s.startsWith('服务') ? '' : '接口'}${s}`

  return s.length > max ? s.slice(0, max) + '…' : s
}

function redactDetailURLs(raw: string): string {
  return raw.replace(
    /((?:https?|wss?):\/\/)(?:[^/\s@"']+@)?([^/\s?#"'`]+)([^\s?#"'`]*)(?:[?#][^\s"'`]*)?/gi,
    '$1$2$3',
  )
}

/** 把后端 errors 键值映射格式化为「给人看的人话摘要 + 脱敏凭据/查询串后的技术明细（给 title 悬浮看）」。
 *  若标签本身已含同源名（如「同花顺增补」+「同花顺接口请求超时」），自动去重为「同花顺增补：请求超时」。 */
export function formatErrorMap(
  errors: Record<string, string> | null | undefined,
  labelOf: (key: string) => string = k => k,
  sep = '；',
  maxEach = 48,
): {summary: string; detail: string} {
  if (!errors) return {summary: '', detail: ''}
  const entries = Object.entries(errors).filter(([, v]) => String(v ?? '').trim() !== '')
  if (!entries.length) return {summary: '', detail: ''}
  const summaryParts: string[] = []
  const detailParts: string[] = []
  for (const [k, rawVal] of entries) {
    const label = labelOf(k)
    const raw = String(rawVal ?? '').trim()
    const safeDetail = redactDetailURLs(raw)
    let human = shortError(raw, maxEach)
    for (const [, src] of SOURCE_HOST_LABELS) {
      if (label.includes(src) && human.startsWith(src)) {
        human = human.slice(src.length).replace(/^接口/, '') || human
        break
      }
    }
    summaryParts.push(label ? `${label}：${human}` : human)
    detailParts.push(label ? `${label}：${safeDetail}` : safeDetail)
  }
  return {summary: summaryParts.join(sep), detail: detailParts.join(sep)}
}
