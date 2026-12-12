import type {BoardRankResult, BoardRankRow} from '../../core/backend'
import type {FeedResult} from '../../core/feed'
import {normalizeAsOf, num} from '../../lib/contract.ts'

/** 数值配合同一份口径归一为 number | null。 */
export interface BoardRow {
  code: string
  name: string
  price: number | null
  changePct: number | null
  mainNet: number | null
  mainPct: number | null
  upCount: number | null
  downCount: number | null
  leader: string | null
  leaderCode: string | null
  leaderPct: number | null
  superLargeNet: number | null
  largeNet: number | null
  mediumNet: number | null
  smallNet: number | null
}

interface BoardRankSource {
  status: NonNullable<BoardRankResult['status']>
  provider: string | null
  issues: NonNullable<BoardRankResult['issues']>
  tried: NonNullable<BoardRankResult['tried']>
  legacyError: string | null
}

export interface BoardData extends BoardRankSource {
  rows: BoardRow[]
  total: number | null
  /** 只有 as_of_from_rows 为真时，才展示行情时点。 */
  asOf: string | null
  /** 复用榜单的面板共用这一条简短提示。 */
  sourceError: string | null
}

export class BoardRankUnavailable extends Error {
  readonly source: BoardRankSource

  constructor(source: BoardRankSource) {
    super('暂未取得板块榜单')
    this.source = source
  }
}

const text = (v: unknown): string | null => String(v ?? '').trim() || null

const rowFrom = (r: BoardRankRow): BoardRow => ({
  code: String(r.code ?? ''),
  name: String(r.name ?? ''),
  price: num(r.price),
  changePct: num(r.change_pct),
  mainNet: num(r.main_net),
  mainPct: num(r.main_pct),
  upCount: num(r.up_count),
  downCount: num(r.down_count),
  leader: text(r.leader),
  leaderCode: text(r.leader_code),
  leaderPct: num(r.leader_pct),
  superLargeNet: num(r.super_large_net),
  largeNet: num(r.large_net),
  mediumNet: num(r.medium_net),
  smallNet: num(r.small_net),
})

export function projectBoardRank(res: BoardRankResult): FeedResult<BoardData> {
  const rows = Array.isArray(res?.rows) ? res.rows.map(rowFrom) : []
  const legacyError = res?.status == null ? text(res?.error) : null
  const status = res?.status ?? (rows.length ? (legacyError ? 'partial' : 'ok') : (legacyError ? 'unavailable' : 'empty'))
  const source = {status, provider: text(res?.provider), issues: res?.issues ?? [], tried: res?.tried ?? [], legacyError}
  if (status === 'unavailable') throw new BoardRankUnavailable(source)

  const asOf = res?.as_of_from_rows ? text(res?.as_of) : null
  const partial = status === 'partial' ? '仅显示已取得的板块数据' : null
  const stale = status === 'stale'
  const sourceError = stale ? '沿用上次取得的板块数据' : partial
  const retry = stale || Boolean(legacyError) || source.tried.some(({outcome}) => outcome === 'error' || outcome === 'timeout')
  return {
    data: {...source, rows, total: num(res?.total), asOf, sourceError},
    asOf,
    fetchedAt: normalizeAsOf(res?.fetched_at),
    partial,
    stale,
    retryError: retry ? sourceError : null,
  }
}
