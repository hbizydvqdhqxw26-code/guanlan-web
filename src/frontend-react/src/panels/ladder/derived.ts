import {shortDate} from '../../lib/format'
import {firstTheme, type PoolData, type PoolRow} from '../pool/model'
import type {LadderColumn, LadderData} from './model'

export interface StockEnrich {
  code6: string
  name: string
  theme: string | null
  boardType: string | null
  sealFund: number | null
  firstSeal: string | null
}

export interface StockTrailStep {
  date: string
  label: string
  boards: number
}

export interface LadderCycleSummary {
  latestDate: string | null
  latestMaxBoard: number | null
  prevMaxBoard: number | null
  heightDelta: number | null
  periodMaxBoard: number
  latestTotal: number | null
  prevTotal: number | null
  /** 趋势判断：高度拓展 / 高位震荡 / 高度压缩 */
  phaseLabel: '高度拓展' | '高位震荡' | '高度压缩' | null
}

/** 归一化 6 位代码键，用于跨日与涨停池缓存精确匹配。 */
export function keyOfStock(code: string | null | undefined, name: string): string {
  const c = String(code ?? '').trim().toLowerCase().replace(/^(sh|sz|bj)/, '').replace(/\.(sh|sz|bj)$/, '')
  return c || name.trim()
}

/** 从当日涨停池缓存提取每只连板股的题材、形态、封单与首封时间（零新接口）。 */
export function buildTodayEnrichMap(pool: PoolData | null | undefined): Map<string, StockEnrich> {
  const map = new Map<string, StockEnrich>()
  if (!pool || pool.errors.ZT) return map
  for (const r of pool.zt) {
    const k = keyOfStock(r.code, r.name)
    map.set(k, {
      code6: k,
      name: r.name,
      theme: r.reason ? firstTheme(r.reason) : null,
      boardType: r.boardType,
      sealFund: r.sealFund,
      firstSeal: r.firstSeal || null,
    })
  }
  return map
}

/** 直接消费后端 PoolDerived.ladderThemes（当日连板股高频主线题材，零前端重算）。 */
export function ladderThemes(pool: PoolData | null | undefined, limit = 6): {name: string; count: number; codes: Set<string>}[] {
  if (!pool || pool.errors.ZT || !pool.derived?.ladderThemes.length) return []
  return pool.derived.ladderThemes.slice(0, limit).map(t => ({
    name: t.name,
    count: t.count,
    codes: new Set(t.codes.map(c => keyOfStock(c, ''))),
  }))
}

/** 汇总单只股票在可见多日里的完整晋级路径（按时间正序：旧日 → 最新日）。 */
export function stockTrailInColumns(columns: readonly LadderColumn[], stockKey: string): StockTrailStep[] {
  const steps: StockTrailStep[] = []
  for (let i = columns.length - 1; i >= 0; i--) {
    const c = columns[i]
    if (!c.day) continue
    for (const s of c.day.steps) {
      if (s.boards < 2) continue
      for (let j = 0; j < s.names.length; j++) {
        if (keyOfStock(s.codes[j], s.names[j]) === stockKey) {
          steps.push({date: c.date, label: shortDate(c.date), boards: s.boards})
          break
        }
      }
    }
  }
  return steps
}

/** 读取单日最高连板高度（优先直接消费后端 LadderDay.max_board）。 */
export function dayMaxBoard(col: LadderColumn): number | null {
  if (col.missing || !col.day) return null
  if (col.day.maxBoard != null) return col.day.maxBoard
  let max = 0
  for (const s of col.day.steps) {
    if (s.count > 0 && s.boards > max) max = s.boards
  }
  return max
}

/** 读取后端近 N 日连板空间高度周期摘要（Go SummarizeLadderDays，前端零重算）。 */
export function computeCycleSummary(data: LadderData): LadderCycleSummary {
  if (data.summary) return data.summary
  return {
    latestDate: data.days[0]?.date ?? null,
    latestMaxBoard: data.days[0]?.maxBoard ?? null,
    prevMaxBoard: data.days[1]?.maxBoard ?? null,
    heightDelta: null,
    periodMaxBoard: 0,
    latestTotal: data.days[0]?.total ?? null,
    prevTotal: data.days[1]?.total ?? null,
    phaseLabel: null,
  }
}

/** 将板型文字压成极简 1 字标（仅标注「一 / T」，换手板保持安静）。 */
export function compactBoardTypeTag(boardType: string | null | undefined): string | null {
  const s = String(boardType ?? '').trim()
  if (s === '一字') return '一'
  if (s === 'T字') return 'T'
  return null
}

/** 供详情条展示的一行个股补充事实。 */
export function poolRowByKey(pool: PoolData | null | undefined, stockKey: string): PoolRow | null {
  if (!pool || pool.errors.ZT) return null
  return pool.zt.find(r => keyOfStock(r.code, r.name) === stockKey) ?? null
}
