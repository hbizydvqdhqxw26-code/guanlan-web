import { openChart } from '../panels/superchart/open'
import { execute } from '../core/commands'
import { normalizeCode } from '../lib/format'
import { useRef, useState, useEffect, type ReactNode } from 'react'
import { backend, type Stock } from '../core/backend'
import { useScene } from '../core/projection'
import { fmtPct, dirClass, shortDate, fmtMoneySummary } from '../lib/format'
export interface Sample {
  title: string
  rows: Stock[] | string
  base?: Stock[]
  date?: string
}
const outcome = { advanced: '晋级', red: '其余上涨', flat: '平盘', green: '其余下跌', limitDown: '跌停' }
export function Members({ sample, close, icon }: { sample: Sample; close: () => void; icon: ReactNode }) {
  const { cycle, snapshot, point, change } = useScene()
  const box = useRef<HTMLDialogElement>(null)
  const [fetched, set] = useState<Stock[]>()
  const [error, fail] = useState('')
  const [search, filter] = useState('')
  const [offset, move] = useState(0)
  const [prior, toggle] = useState(!sample.rows.length && !!sample.base?.length)
  const [selected, select] = useState<Stock>()
  const rows = prior ? sample.base : typeof sample.rows === 'string' ? fetched : sample.rows
  const cols = {
    level: rows?.some((r) => r.level),
    outcome: rows?.some((r) => r.outcome),
    amount: rows?.some((r) => r.amount != null),
    close: rows?.some((r) => r.close != null),
  }
  const filtered = rows?.filter((r) => (r.code + r.name).toLowerCase().includes(search.trim().toLowerCase()))
  const s = snapshot.data!
  useEffect(() => {
    box.current?.showModal()
    let active = true
    if (typeof sample.rows === 'string')
      backend()
        .members(point, sample.rows)
        .then(
          (data) => {
            if (active) set(data.rows)
          },
          (e) => {
            if (active) fail(String(e))
          },
        )
    return () => {
      active = false
    }
  }, [sample, point.date, point.until, point.asof])
  const days = cycle.data?.rows.slice().reverse() ?? []
  return (
    <dialog
      ref={box}
      onClose={close}
      className="m-auto w-[760px] max-w-[95vw] rounded-xl border border-line bg-panel p-4 text-fg shadow-float backdrop:bg-black/30"
    >
      <div className="mb-3 flex items-center gap-3">
        <b className="text-[14px]">{sample.title}</b>
        <span className="num text-muted">
          {sample.date || s.date} · {sample.date && sample.date !== s.date ? '15:00' : s.cutoff}　
          <span className="ml-3" />
          {rows ? rows.length + ' 家' : error || '取数中…'}
        </span>
        <button className="ib ml-auto" aria-label="关闭" onClick={close}>
          {icon}
        </button>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        {!!sample.base?.length && (
          <div className="seg">
            {[false, true].map((mode) => (
              <button
                key={String(mode)}
                aria-pressed={mode === prior}
                onClick={() => {
                  toggle(mode)
                  filter('')
                  move(0)
                  select(undefined)
                }}
              >
                {mode ? '昨板样本 ' + sample.base?.length : '当日梯队 ' + sample.rows.length}
              </button>
            ))}
          </div>
        )}
        <input
          placeholder="名称或代码"
          className="w-36 rounded-ctl border border-line bg-tile px-2 py-1"
          value={search}
          onChange={(e) => {
            filter(e.target.value)
            move(0)
          }}
        />
        <span className="num ml-auto text-muted">
          {filtered?.length ? offset + 1 : 0}–{Math.min(offset + 80, filtered?.length ?? 0)} /{' '}
          {filtered?.length ?? '—'}
        </span>
        <button disabled={!offset} onClick={() => move(offset - 80)} className="text-link disabled:text-faint">
          上一页
        </button>
        <button
          disabled={offset + 80 >= (filtered?.length ?? 0)}
          onClick={() => move(offset + 80)}
          className="text-link disabled:text-faint"
        >
          下一页
        </button>
      </div>
      <div className="max-h-[50vh] overflow-auto" key={offset + search + prior}>
        <table className="tbl num w-full">
          <thead className="sticky top-0 bg-panel">
            <tr>
              <th>股票</th>
              <th>图表</th>
              <th>代码</th>
              <th>涨幅</th>
              {rows?.[0]?.fromHigh != null && <th>距高点</th>}
              {cols.level && <th>板位</th>}
              {cols.outcome && <th>去向</th>}
              {cols.amount && <th>成交额</th>}
              {cols.close && <th>{rows?.[0]?.minuteClose != null ? '日线 / 15:00 末价' : '价格'}</th>}
            </tr>
          </thead>
          <tbody>
            {filtered?.slice(offset, offset + 80).map((r) => (
              <tr
                key={r.code}
                onClick={() => select(r)}
                className={selected?.code === r.code ? 'bg-row-on' : 'hover:bg-hover'}
              >
                <td>
                  <button onClick={() => select(r)} className="text-link">
                    {r.name || r.code}
                  </button>
                </td>
                <td>
                  <button
                    className="text-link"
                    onClick={() => {
                      const day = sample.date || s.date
                      close()
                      if (day !== s.date) change(day)
                      openChart(r, filtered ?? [r], sample.title, day, day === point.date ? point.until : undefined)
                    }}
                  >
                    超级图表
                  </button>
                </td>
                <td>{r.code}</td>
                <td className={dirClass(r.pct ?? null)}>{fmtPct(r.pct ?? null)}</td>
                {rows?.[0]?.fromHigh != null && <td>{fmtPct(r.fromHigh ?? null)}</td>}
                {cols.level && <td>{r.level || '—'}</td>}
                {cols.outcome && <td>{r.outcome ? outcome[r.outcome] : '—'}</td>}
                {cols.amount && <td>{fmtMoneySummary(r.amount ?? null)}</td>}
                {cols.close && (
                  <td title={r.nextTime ? r.reason : undefined}>
                    {r.close?.toFixed(2) ?? '—'}
                    {r.minuteClose != null ? ' / ' + r.minuteClose.toFixed(2) : ''}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!filtered?.length && rows && (
        <div className="p-5 text-center text-muted">{rows.length ? '没有匹配的股票' : '该组为 0 家'}</div>
      )}
      <div className="mt-3 border-t border-line pt-2 text-[11px] text-muted" data-trail>
        {selected ? (
          <>
            <button
              className="mr-3 text-link"
              onClick={() => {
                close()
                if (sample.date && sample.date !== s.date) change(sample.date)
                void execute('stock.openContext', {
                  code: normalizeCode(selected.code),
                  name: selected.name || selected.code,
                })
              }}
            >
              打开个股行情 ↗
            </button>
            <b className="text-fg">{selected.name || selected.code} · 至观察日板位轨迹</b>
            <div className="num mt-1 flex flex-wrap gap-1">
              {days.map((d) => {
                const list = d.date === s.date ? s.emotion.zt : d.zt
                const r = list?.find((x) => x.code === selected.code)
                return (
                  <span
                    key={d.date}
                    className={'rounded px-1.5 py-1 text-center ' + (r ? 'bg-up-bg text-up' : 'bg-tile')}
                  >
                    {shortDate(d.date)}
                    <br />
                    {r?.level ? r.level + ' 板' : list ? '·' : '缺'}
                  </span>
                )
              })}
            </div>
          </>
        ) : (
          '点股票看板位轨迹 · 昨板样本的板位取上一交易日'
        )}
      </div>
    </dialog>
  )
}
