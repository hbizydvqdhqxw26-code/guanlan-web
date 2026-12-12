export const RANK_FIELDS = [
  {key: 'change_pct', label: '涨幅'},
  {key: 'speed', label: '涨速'},
  {key: 'turnover', label: '换手'},
  {key: 'volume_ratio', label: '量比'},
  {key: 'amount', label: '成交额'},
  {key: 'main_net', label: '主力净额'},
  {key: 'main_net_pct', label: '主力占比'},
  {key: 'price', label: '现价'},
  {key: 'float_mv', label: '流通市值'},
] as const

export type RankField = (typeof RANK_FIELDS)[number]['key']

export function isRankField(v: unknown): v is RankField {
  return RANK_FIELDS.some(f => f.key === v)
}

export function defaultRankField(v: unknown): RankField {
  return isRankField(v) ? v : 'change_pct'
}

/** 一行榜单。字段名转成 TS 惯用写法，取值已归一成 number | null。 */
export interface RankRow {
  code: string
  name: string
  price: number | null
  preClose: number | null
  changePct: number | null
  speed: number | null
  volume: number | null
  turnover: number | null
  volumeRatio: number | null
  amount: number | null
  totalMv: number | null
  floatMv: number | null
  mainNet: number | null
  mainNetPct: number | null
  industry: string | null
  board: string | null
  isSt: boolean
  /** 该行行情时点（源给的原文） */
  asOf: string | null
}
