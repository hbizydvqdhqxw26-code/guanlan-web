import type { ReactNode } from 'react'
import { FeedGate, PanelEmpty, PanelFoot } from '../canvas/PanelStates'
import { useDesk } from '../core/desk'
import { iso } from '../core/backend'
import { MinuteChart } from './MinuteChart'

type Tick = { time: string; close: number | null; avg?: number | null; vol?: number | null }

/** 工作台和超级图表共享同一条分时。参考价只供百分比轴和昨收线使用。 */
export function DeskMinute({ code, name, action, rank }: { code: string; rank?: string; name?: string; action?: ReactNode }) {
  const feed = useDesk<{ rows: Tick[]; prev?: number | null; source: string }>('minute', rank ? { code, asof: rank } : { code })
  return (
    <FeedGate feed={feed} loading="读取分时…">
      {(d) => {
        const rows = d.rows
        if (!rows?.some((r) => r.close != null && Number.isFinite(r.close) && r.close > 0)) return <PanelEmpty>观察窗口无有效分时</PanelEmpty>
        const date = iso(d.date)
        return (
          <>
            <MinuteChart
              fill
              label={name}
              seriesKey={code}
              series={{
                date,
                preClose: d.prev != null && Number.isFinite(d.prev) && d.prev > 0 ? d.prev : null,
                points: rows.map((r) => ({ t: r.time, price: r.close != null && r.close > 0 ? r.close : null, avg: r.avg ?? null, volume: r.vol ?? null })),
              }}
            />
            <PanelFoot left={date + ' ' + rows.at(-1)?.time} right={<>{action}{d.source} · {rows.length} 点</>} />
          </>
        )
      }}
    </FeedGate>
  )
}
