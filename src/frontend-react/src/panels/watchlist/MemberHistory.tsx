import { useState } from 'react'
import { get, iso } from '../../core/backend'
import type { WatchSpec } from '../../core/desk'
import { ModalDialog } from '../../ui/Dialog'
import { chartSignals, type Settings } from '../screener/model'
import type { SignalWindow } from '../screener/query'
import { openChart } from '../superchart/open'
import type { MemberList } from './members'

type Change = {
  code: string
  kind: string
  reason: { proof?: [string, string, unknown][]; signals?: Record<string, SignalWindow[]> }
}
type Batch = {
  date: string
  cutoff: string
  revision: string
  calculated: string
  changes: Change[]
  observation?: { marketAt?: string }
}
type Response = { batches: Batch[]; next: string }
const names: Record<string, string> = {
  initial: '首次命中',
  enter: '进入',
  exit: '退出',
  reenter: '再次进入',
  pending: '待确认',
  confirmed: '恢复确认',
  removed: '移出范围',
}

export function MemberHistory({
  board,
  selected,
  list,
}: {
  board: WatchSpec
  selected?: string
  list?: MemberList | null
}) {
  const [open, show] = useState(false)
  const [page, set] = useState<Response>()
  const [error, warn] = useState('')
  const [code, filter] = useState('')
  const [busy, wait] = useState(false)
  const [limit, expand] = useState(80)
  async function load(symbol = '', cursor = '') {
    wait(true)
    filter(symbol)
    warn('')
    try {
      const data = await get<Response>('watch', { changes: board.id, code: symbol, cursor })
      expand(80)
      set(data)
    } catch (e) {
      warn((e as Error).message)
    } finally {
      wait(false)
    }
  }
  async function chart(batch: Batch, row: Change) {
    try {
      const { screen } = await get<{ screen: Settings }>('watch', { definition: batch.revision })
      const used = new Set(screen.rules.filter((r) => r.enabled !== false).map((r) => r.field))
      const signals = chartSignals({ ...screen, formulas: screen.formulas?.filter((f) => used.has(f.id)) })
      if (!signals.length)
        signals.push({
          label: '成员变化',
          expr: 'close',
          signal: '[{"id":"fx1","kind":"number","expr":"close"}]',
          definition: batch.revision,
          predicate: undefined,
        })
      const target = { code: row.code, name: row.code }
      show(false)
      openChart(
        target,
        [target],
        board.name,
        batch.date,
        undefined,
        signals.map((s) => ({ ...s, memberBoard: board.id, definition: batch.revision })),
      )
    } catch (e) {
      warn((e as Error).message)
    }
  }
  return (
    <>
      <button
        onClick={() => {
          show(true)
          void load()
        }}
      >
        成员变化
      </button>
      <ModalDialog
        open={open}
        onOpenChange={show}
        title={board.name + ' · 成员变化'}
        description="只列服务实际观察。点击证券查看该版本的日 K 重建，盘中信号可能与收盘不同。"
      >
        <div className="flex gap-2 items-center text-xs mb-2">
          <button className="btn" disabled={busy} onClick={() => void load()}>
            全部记录
          </button>
          {selected && (
            <button className="btn" disabled={busy} onClick={() => void load(selected)}>
              仅 {selected}
            </button>
          )}
          {page?.next && (
            <button className="btn" disabled={busy} onClick={() => void load(code, page.next)}>
              更早记录
            </button>
          )}
          {busy && '读取中…'}
        </div>
        {!!list?.pending.length && (
          <div className="text-xs text-warn">待确认，保留成员资格 · {list.pending.join('、')}</div>
        )}
        {error && <p className="text-xs text-warn">{error}</p>}
        {!busy && !page?.batches.length && <p className="text-xs text-muted">本页无变化记录</p>}
        {page?.batches.map((b) => (
          <section key={b.calculated} className="mt-2 text-xs">
            <div className="text-muted bg-tile py-1 px-2" title={b.revision + ' · ' + b.calculated}>
              {b.observation?.marketAt || iso(b.date) + ' ' + b.cutoff} · 版本 {b.revision.slice(0, 8)} ·{' '}
              {b.changes.length} 条
            </div>
            {b.changes.slice(0, limit).map((r) => (
              <div className="border-b border-line py-2 flex items-baseline gap-3" key={r.code}>
                <button className="text-accent num shrink-0" onClick={() => void chart(b, r)}>
                  {r.code}
                </button>
                <b className="shrink-0">{names[r.kind]}</b>
                <span className="text-muted">
                  {r.reason.proof?.map(([id, status, v]) => id + ' ' + status + ' ' + (v ?? '—')).join(' · ')}
                  {Object.values(r.reason.signals ?? {})
                    .flat()
                    .map((w, i) => (
                      <small className="block" key={i}>
                        {w.start} 至 {w.end} · {w.complete ? '' : '至少'}
                        {w.count} 次 · {w.dates.join('、') || '无确认信号'}
                        {w.latest && ' · 距基准柱 ' + w.distance + ' 根'}
                        {w.comparisons?.map((c, k) => (
                          <span key={k}>
                            {' '}
                            · {c.left ?? '—'} {c.op} {c.right ?? '—'}（
                            {c.hit == null ? '未知' : c.hit ? '满足' : '不满足'}）
                          </span>
                        ))}
                        {w.forming ? ' · 形成中' : ''}
                        {w.latest && !w.latestCertain ? ' · 后续待核' : ''}
                      </small>
                    ))}
                </span>
              </div>
            ))}
            {b.changes.length > limit && (
              <button className="btn" onClick={() => expand((n) => n + 100)}>
                显示更多证券
              </button>
            )}
          </section>
        ))}
      </ModalDialog>
    </>
  )
}
