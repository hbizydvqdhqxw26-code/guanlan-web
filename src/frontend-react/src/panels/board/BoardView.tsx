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
import { useScene } from '../../core/projection'
import { fmtMoney, fmtPct, fmtSigned } from '../../lib/format'

function more(r: Partial<RelationInput>, from?: string) {
  const q = r.quote
  if (!q) return '缺报价'
  return [
    '有效 ' +
      q.count +
      '/' +
      q.expected +
      ' · 上涨 ' +
      (q.share ?? '—') +
      '% · 涨停 ' +
      (q.ztCount ?? '—') +
      ' / 限价 ' +
      q.bandCount,
    '成交 ' +
      fmtMoney(q.amount ?? null) +
      ' · 首股占比 ' +
      (q.top1Share ?? '—') +
      '% · 相对市场 ' +
      fmtSigned(q.relative ?? null) +
      'pp',
    from
      ? '较 ' +
        from +
        ' · 中位变化 ' +
        fmtSigned(q.deltaPct ?? null) +
        'pp · 相对变化 ' +
        fmtSigned(q.deltaRelative ?? null) +
        'pp'
      : '暂无同段比较基准',
    from
      ? '成交增量 ' + fmtMoney(q.deltaAmount ?? null) + ' · 名次变化 ' + fmtSigned(q.rankChange ?? null, 0)
      : '',
  ]
    .filter(Boolean)
    .join('\n')
}
export function BoardView({ panel }: PanelProps) {
  useStore(stage, (s) => s?.links)
  const sector = useStore(app, (s) => panelSector(panel, s)),
    link = panelLink(panel)
  const group = panel.params?.board === 'concept' ? 'concept' : 'industry'
  const live = !!useScene().snapshot.data?.live
  const sw = live && panel.params?.board === 'sw'
  const ascending = panel.params?.sort === 'asc'
  const chart = panel.params?.display === 'relationship'
  const feed = useDesk<{ rows: RelationInput[] }>('boards', { group: sw ? 'sw' : group })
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
          <button key={board} aria-pressed={!sw && board === group} onClick={() => set({ board })}>
            {['行业', '概念'][i]}
          </button>
        ))}
        {live ? (
          <button aria-pressed={sw} onClick={() => set({ board: 'sw' })}>
            申万
          </button>
        ) : null}
        {feed.data?.aggregate && <b className="text-warn">{feed.data.asOf} 成分聚合</b>}
        <div className="flex-1" />
        {!sw && (
          <>
            <button aria-pressed={chart} onClick={() => set({ display: 'relationship' })}>
              关系图
            </button>
            <button aria-pressed={!chart} onClick={() => set({ display: 'table' })}>
              排行
            </button>
          </>
        )}
      </div>
      <FeedGate feed={feed} loading="读取板块行情…">
        {(d) => {
          const n = d.rows.filter((r) => (d.aggregate ? r.quote?.share : r.quote?.mainPct) != null).length
          const byName = new Map(d.rows.map((r) => [r.name, r]))
          const details = (name: string) => ({ pulseText: more(byName.get(name)!, d.compareFrom) })
          return (
            <>
              <div className="flex min-h-0 flex-1 flex-col">
                {sw ? (
                  <div className="wb-scroll-x min-h-0 overflow-auto">
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>申万指数</th>
                          <th>涨幅</th>
                          <th>成交</th>
                          <th>报价时间</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.rows.map((r) => (
                          <tr key={r.code}>
                            <td data-align="left">{r.name}</td>
                            <td>{fmtPct(r.quote?.indexChangePct ?? null)}</td>
                            <td>{fmtMoney(r.quote?.amount ?? null)}</td>
                            <td>{r.time}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : !d.rows.length ? (
                  <PanelEmpty>无板块行情</PanelEmpty>
                ) : chart && n ? (
                  <BoardRelationshipChart
                    {...shared}
                    rows={d.rows}
                    aggregate={d.aggregate}
                    pointDetail={d.aggregate ? details : undefined}
                  />
                ) : (
                  <BoardDetailTable
                    aggregate={d.aggregate}
                    detail={d.aggregate ? (r) => more(r, d.compareFrom) : undefined}
                    {...shared}
                    sort={{ ascending, onToggle: () => set({ sort: ascending ? 'desc' : 'asc' }) }}
                    rows={ascending ? d.rows.slice().reverse() : d.rows}
                  />
                )}
              </div>
              <PanelFoot
                left={
                  sw
                    ? '申万指数'
                    : d.aggregate
                      ? <span title={d.quoteVersion ? '行情版本 ' + d.quoteVersion : undefined}>{iso(d.anchor).slice(5)} 成分 · 相对全市场中位</span>
                      : iso(d.anchor) + ' · 东财板块'
                }
                right={
                  sw
                    ? d.rows.length + ' 个指数'
                    : d.aggregate
                      ? (d.compareFrom ? '对比 ' + d.compareFrom : '有效板块') + ' · ' + n + '/' + d.rows.length
                      : n
                        ? '资金覆盖 ' + n + ' / ' + d.rows.length
                        : '缺资金 · 仅排行'
                }
              />
            </>
          )
        }}
      </FeedGate>
    </div>
  )
}
