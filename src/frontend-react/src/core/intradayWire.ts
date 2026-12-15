// Go `data.IntradayPulse` / `capability.BoardFlowLines` 的线上形状（snake_case，与 json tag 一一对应）。
// 只放类型：取数在各面板的 projection.ts，这里供 core/backend.ts 与 mock 共用。

export interface IntradayPulseRowWire {
  step?: number
  expected?: number
  total?: number
  sampleOnly?: boolean
  stIncomplete?: boolean
  time: string
  up: number | null
  down: number | null
  flat: number | null
  median: number | null
  amount_total: number | null
  sh_index_pct: number | null
  zt: number | null
  zb: number | null
  dt: number | null
  seal_rate: number | null
  max_board: number | null
  y_rate: number | null
  /** 11 档各档家数（涨停 → 跌停）；未取得为 null */
  bins?: number[] | null
}

export interface IntradayPulseWire {
  observed?: boolean
  trade_date: string
  prev_date: string
  phase: string
  today: IntradayPulseRowWire[] | null
  prev: IntradayPulseRowWire[] | null
  fetched_at: string
  today_note?: string
  prev_note?: string
  error?: string
}
