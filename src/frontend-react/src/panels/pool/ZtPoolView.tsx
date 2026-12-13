import { useState } from 'react'
import { panelLink } from '../../core/appState'
import type { PanelProps } from '../../core/panels'
import { execute } from '../../core/commands'
import { usePanelContainerSize } from '../../core/panelBox'
import { useScene } from '../../core/projection'
import { useSymbol } from '../../core/desk'
import { normalizeCode } from '../../lib/format'
import { PanelFoot, FeedGate, PanelEmpty } from '../../canvas/PanelStates'
import { PoolTable } from './PoolTable'
import { columnsAt, defaultSort, POOL_PLANS, sortRows, poolTabOf, type PoolRow, type PoolTab } from './model'
import { usePool } from './projection'
import { AddToWatchMenu, type AddToWatchTarget } from '../ranking/AddToWatchMenu'
export function ZtPoolView({ panel }: PanelProps) {
  const feed = usePool(),
    symbol = useSymbol(panel),
    { snapshot, pick } = useScene(),
    s = snapshot.data
  const tab = poolTabOf(panel.params?.pool)
  const [menu, show] = useState<AddToWatchTarget | null>(null),
    [q, search] = useState('')
  const [order, setOrder] = useState(defaultSort(tab))
  const { w } = usePanelContainerSize(),
    cols = columnsAt(w, tab)
  const tabs: Record<PoolTab, string> = { zt: '涨停', zb: s?.estimated ? '触未封' : '炸板', dt: '跌停', yzt: '昨板' }
  const choose = (pool: PoolTab) => {
    void execute('panel.setParams', { panelId: panel.id, params: { ...panel.params, pool } })
    setOrder(defaultSort(pool))
    search('')
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="desk-tools">
        {(Object.keys(tabs) as PoolTab[]).map((k) => (
          <button key={k} aria-pressed={tab === k} onClick={() => choose(k)}>
            {tabs[k]} {s?.emotion[(k + 'Count') as 'ztCount'] ?? '—'}
          </button>
        ))}
        <input
          aria-label="筛池"
          className="min-w-12 flex-1 rounded-ctl bg-tile px-2 py-1"
          placeholder="名称 / 代码"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      <FeedGate feed={feed} loading="读取四池…">
        {(d) => {
          const list = s?.emotion[tab]
          if (s?.emotion[(tab + 'Count') as 'ztCount'] == null) return <PanelEmpty>该池尚未取得</PanelEmpty>
          const rows = sortRows(
            d[tab].filter((r) => r.name.includes(q) || r.code.includes(q)),
            order.key,
            order.asc,
          )
          return (
            <>
              <PoolTable
                rows={rows}
                order={{
                  key: order.key,
                  ascending: order.asc,
                  onChange: (key) => setOrder({ key, asc: key === order.key ? !order.asc : false }),
                }}
                layout={{ columns: cols.cols, plan: POOL_PLANS[tab], width: w, nameWidth: cols.flexW }}
                decorateRow={(row: PoolRow) => ({
                  props: {
                    className: 'cursor-pointer',
                    'aria-selected': normalizeCode(row.code) === symbol?.code,
                    onClick: () =>
                      void execute('link.setSymbol', {
                        link: panelLink(panel),
                        panelId: panel.id,
                        code: normalizeCode(row.code),
                        name: row.name,
                      }),
                    onContextMenu: (e: React.MouseEvent) => {
                      e.preventDefault()
                      show({ code: row.code, name: row.name,list:rows,origin:tabs[tab], x: e.clientX, y: e.clientY })
                    },
                  },
                })}
              />
              <PanelFoot
                left={s?.estimated ? (s.emotion.stIncomplete ? '限价推算 · ST 排除不完整' : '限价推算 · 非盘口封单') : '盘后正式池 · 不含 ST'}
                right={
                  <button className="text-link" onClick={() => pick(tabs[tab], list ?? [])}>
                    全部 {list?.length ?? 0} 股 ↗
                  </button>
                }
              />
            </>
          )
        }}
      </FeedGate>
      {menu && <AddToWatchMenu target={menu} onClose={() => show(null)} />}
    </div>
  )
}
