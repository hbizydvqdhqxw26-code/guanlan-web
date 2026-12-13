import { lazy, Suspense, useMemo } from 'react'
import { useSymbol } from '../../core/desk'
import type { PanelProps } from '../../core/panels'
import { DayKView } from '../Charts'
import { PanelEmpty } from '../../canvas/PanelStates'

const Chart = lazy(() => import('./index').then(m => ({ default: m.ChartView })))

export function SuperchartPanel(props: PanelProps) {
  const symbol = useSymbol(props.panel)
  const selection = useMemo(() => {
    if (!symbol) return null
    const item = { code: symbol.code, name: symbol.name || symbol.code }
    return { code: item.code, list: [item], title: '个股' }
  }, [symbol])
  if (symbol?.type === 'sector') return <DayKView {...props} />
  if (!selection) return <PanelEmpty>选择联动标的</PanelEmpty>
  return (
    <Suspense fallback={<PanelEmpty>加载超级图表…</PanelEmpty>}>
      <Chart {...props} sel={selection} />
    </Suspense>
  )
}
