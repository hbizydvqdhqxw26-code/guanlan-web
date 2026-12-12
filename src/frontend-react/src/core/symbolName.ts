import {normalizeCode, normalizeQuoteInput} from '../lib/contract.ts'
import {createStore} from './store.ts'

// 证券显示名称单一真源缓存（前端不造假名、不把代码塞进 name）：
//  - 所有含真实中文名的入口（自选列表、Go K 线回包、link.setSymbol、证券目录查询）统一写入这里；
//  - 任意组件/命令拿到缺名或仅含代码的 SymbolRef（如 `{code:'sh600410'}` / `{code:'sh600410', name:'sh600410'}`）
//    时，同步先读本缓存，未命中则按代码去重查一次 Go GetStockList，彻底消除 `sh600410 SH600410` 退化。

export interface SymbolNameRow {
  ts_code?: string
  symbol?: string
  name?: string
}

export function canonicalSymbolKey(code: string): string {
  const raw = String(code ?? '').trim()
  if (!raw) return ''
  const norm = normalizeCode(raw)
  return (norm || raw).toLowerCase()
}

function bareCode6Of(key: string): string {
  return /^(sh|sz|bj)\d{6}$/.test(key) ? key.slice(2) : ''
}

/** 判定给定名称是否只是代码本身（如 sh600410 / SH600410 / 600410 / 600410.SH / BK0475）。 */
export function isCodeLikeSymbolName(name: string | null | undefined, code: string): boolean {
  const trimmed = String(name ?? '').trim()
  if (!trimmed) return true
  const rawCode = String(code ?? '').trim().toLowerCase()
  const low = trimmed.toLowerCase()
  if (rawCode && low === rawCode) return true
  const key = canonicalSymbolKey(code)
  if (!key) return false
  if (low === key) return true
  const bare = bareCode6Of(key)
  if (bare && low === bare) return true
  const nameKey = canonicalSymbolKey(trimmed)
  if (nameKey && nameKey === key) return true
  const quoteKey = normalizeQuoteInput(trimmed).toLowerCase()
  if (quoteKey && quoteKey === key) return true
  return false
}

/** 去掉代码充数的假名称：合法中文/简称原样返回，代码或空白一律返回 undefined。 */
export function cleanSymbolName(name: string | null | undefined, code: string): string | undefined {
  if (isCodeLikeSymbolName(name, code)) return undefined
  return String(name).trim()
}

export const symbolNameStore = createStore<Readonly<Record<string, string>>>({})

const inFlight = new Map<string, Promise<string | undefined>>()
const MISSED_TTL_MS = 30_000
const missedUntil = new Map<string, number>()

export function knownSymbolName(
  code: string | null | undefined,
  map: Readonly<Record<string, string>> = symbolNameStore.get(),
): string | undefined {
  if (!code) return undefined
  const key = canonicalSymbolKey(code)
  return key ? map[key] : undefined
}

export function resolveSymbolDisplayName(
  sym: {code: string; name?: string} | null | undefined,
  map: Readonly<Record<string, string>> = symbolNameStore.get(),
): string | undefined {
  if (!sym?.code) return undefined
  return cleanSymbolName(sym.name, sym.code) ?? knownSymbolName(sym.code, map)
}

export function rememberSymbolName(code: string, name: string | null | undefined): void {
  const key = canonicalSymbolKey(code)
  if (!key) return
  const clean = cleanSymbolName(name, key)
  if (!clean) return
  missedUntil.delete(key)
  const cur = symbolNameStore.get()
  if (cur[key] === clean) return
  symbolNameStore.set(prev => (prev[key] === clean ? prev : {...prev, [key]: clean}))
}

export function rememberSymbolNames(entries: readonly {code: string; name?: string | null}[]): void {
  const cur = symbolNameStore.get()
  let next: Record<string, string> | null = null
  for (const e of entries) {
    const key = canonicalSymbolKey(e.code)
    if (!key) continue
    const clean = cleanSymbolName(e.name, key)
    if (!clean) continue
    missedUntil.delete(key)
    const existing = next ? next[key] : cur[key]
    if (existing === clean) continue
    if (!next) next = {...cur}
    next[key] = clean
  }
  if (next) symbolNameStore.set(next)
}

/** 按代码去重向后端证券目录回填真实名称；命中后写入 symbolNameStore 供全局订阅组件即时刷新。 */
export function ensureSymbolName(
  code: string,
  search: (query: string) => Promise<readonly SymbolNameRow[] | null | undefined>,
  now: () => number = Date.now,
): Promise<string | undefined> {
  const key = canonicalSymbolKey(code)
  if (!key) return Promise.resolve(undefined)
  const existing = symbolNameStore.get()[key]
  if (existing) return Promise.resolve(existing)
  const retryAt = missedUntil.get(key)
  if (retryAt != null && now() < retryAt) return Promise.resolve(undefined)
  const active = inFlight.get(key)
  if (active) return active

  const query = bareCode6Of(key) || key
  const req = Promise.resolve()
    .then(() => search(query))
    .then(rows => {
      for (const row of rows ?? []) {
        const raw = String(row.ts_code || row.symbol || '').trim()
        if (!raw) continue
        const rowKey = canonicalSymbolKey(normalizeQuoteInput(raw) || raw)
        if (rowKey !== key) continue
        const clean = cleanSymbolName(row.name, key)
        if (clean) {
          rememberSymbolName(key, clean)
          return clean
        }
      }
      missedUntil.set(key, now() + MISSED_TTL_MS)
      return undefined
    })
    .catch(() => undefined)
    .finally(() => {
      inFlight.delete(key)
    })
  inFlight.set(key, req)
  return req
}

export function resetSymbolNameCacheForTest(): void {
  inFlight.clear()
  missedUntil.clear()
  symbolNameStore.set({})
}
