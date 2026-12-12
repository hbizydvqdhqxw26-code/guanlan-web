import type { PanelProps } from '../../core/panels'
import { app, panelSector, panelLink } from '../../core/appState'
import { useStore } from '../../core/store'
import { stage } from '../../core/stage'
import { execute } from '../../core/commands'
import { useDesk } from '../../core/desk'
import { iso } from '../../core/backend'
import { BoardRelationshipChart } from './BoardRelationshipChart'
import { BoardDetailTable } from './BoardDetailTable'
import { PanelFoot, FeedGate, PanelEmpty } from '../../canvas/PanelStates'
import type { RelationInput } from './relationship'
export function BoardView({ panel }: PanelProps) {
  useStore(stage, (s) => s?.links)
  const sector = useStore(app, (s) => panelSector(panel, s)),
    link = panelLink(panel)
  const group = panel.params?.board === 'concept' ? 'concept' : 'industry'
  const ascending = panel.params?.sort === 'asc'
  const chart = panel.params?.display === 'relationship'
  const feed = useDesk<{ rows: RelationInput[] }>('boards', { group })
  const set = (params: Record<string, string>) =>
    void execute('panel.setParams', { panelId: panel.id, params: { ...panel.params, ...params } })
  const onOpen = (bk: string, name: string) => void execute('board.openContext', { bk, name, kind: group })
  const onSelect = (bk: string, name: string) =>
    link === 'none' ? onOpen(bk, name) : void execute('link.setSector', { panelId: panel.id, link, bk, name })
  const shared = { fill: true, selected: sector?.bk, onSelect, onOpen }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="desk-tools">
        {['industry', 'concept'].map((board, i) => (
          <button key={board} aria-pressed={board === group} onClick={() => set({ board })}>
            {['行业', '概念'][i]}
          </button>
        ))}
        {feed.data && feed.data.anchor !== feed.data.date && (
          <b className="text-warn">{iso(feed.data.anchor).slice(5)} 收盘</b>
        )}
        <div className="flex-1" />
        <button aria-pressed={chart} onClick={() => set({ display: 'relationship' })}>
          关系图
        </button>
        <button aria-pressed={!chart} onClick={() => set({ display: 'table' })}>
          排行
        </button>
      </div>
      <FeedGate feed={feed} loading="读取板块行情…">
        {(d) => {
          const n = d.rows.filter((r) => r.quote?.mainPct != null).length
          return (
            <>
              <div className="flex min-h-0 flex-1 flex-col">
                {!d.rows.length ? (
                  <PanelEmpty>无板块行情</PanelEmpty>
                ) : chart && n ? (
                  <BoardRelationshipChart {...shared} rows={d.rows} />
                ) : (
                  <BoardDetailTable
                    {...shared}
                    sort={{ ascending, onToggle: () => set({ sort: ascending ? 'desc' : 'asc' }) }}
                    rows={ascending ? d.rows.slice().reverse() : d.rows}
                  />
                )}
              </div>
              <PanelFoot
                left={iso(d.anchor) + (d.anchor !== d.date ? ' 前一日排行' : ' · 东财板块')}
                right={n ? '资金覆盖 ' + n + ' / ' + d.rows.length : '缺资金 · 仅排行'}
              />
            </>
          )
        }}
      </FeedGate>
    </div>
  )
}
