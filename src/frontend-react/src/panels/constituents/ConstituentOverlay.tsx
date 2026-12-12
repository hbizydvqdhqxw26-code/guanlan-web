import {useMemo, useState} from 'react'
import {ConstituentOverlayPlot, defaultOverlayCodes} from './ConstituentOverlayPlot'
import {useSparks, type ConstituentRow} from './projection'
import {overlaySeries} from './sparks'

export function ConstituentOverlay({rows, day, activeCode, compact, onPick}: {
  rows: readonly ConstituentRow[]
  day: string | null
  activeCode: string | null
  compact: boolean
  onPick: (row: ConstituentRow) => void
}) {
  const [codes, setCodes] = useState(() => defaultOverlayCodes(rows, activeCode))
  // 复合同源 sparks 缓存：除已选对照外顺手预取前 40 只成分股分时，供「加对照」多选浮层直接展示分时缩略图。
  const sparkCodes = useMemo(
    () => (day ? [...new Set([...codes, ...rows.slice(0, 40).map(r => r.code)])].slice(0,40) : []),
    [day, codes, rows],
  )
  const feed = useSparks(sparkCodes)
  const series = useMemo(() => overlaySeries(feed.data, day), [feed.data, day])
  const status = feed.quality === 'loading' || feed.quality === 'error' ? feed.quality : 'ready'

  return (
    <ConstituentOverlayPlot
      rows={rows}
      day={day}
      series={series}
      activeCode={activeCode}
      compact={compact}
      status={status}
      selectedCodes={codes}
      onSelectedCodesChange={setCodes}
      onPick={onPick}
    />
  )
}
