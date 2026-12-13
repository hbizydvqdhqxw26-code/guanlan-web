export interface MinuteSparkWire {
  code: string
  date: string
  pre_close?: number | null
  points: {time: string; pct?: number|null; price: number | null; volume?: number | null}[] | null
  provider?: string
  stale?: boolean
  fetched_at?: string
}
export interface MinuteSparksWire {
  items: MinuteSparkWire[] | null
  errors?: Record<string, string> | null
  fetched_at: string
  trade_date?: string
  stale?: boolean
  retry_error?: string
}
