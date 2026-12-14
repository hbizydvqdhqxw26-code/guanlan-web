import { useEffect, useState } from 'react'
import { get, iso, observationLabels, type Observation } from '../core/backend'
import { columns, units, type Field } from '../panels/screener/model'
import { ModalDialog } from '../ui/Dialog'

type Row = Record<string, unknown> & { enrichment?: Row }
type Sample = { id: string; savedAt: string }
type Readout = {
  rows: Row[]
  fields?: Field[]
  samples?: Sample[]
  observation?: Observation
  reason?: string
}
const tape = {
  marketAt: '市场时间', acquiredAt: '取得时间', up: '涨', flat: '平', down: '跌',
  median: '中位数 %', atUp: '在涨停', offHigh: '触板未封', atDown: '在跌停',
  valid: '有效', expected: '应有', source: '来源', version: '发布版本',
}
function display(v: unknown) {
  return v == null ? '—' : typeof v === 'boolean' ? (v ? '是' : '否') : String(v)
}

export function ObservationArchive({ date, rebuild }: { date: string; rebuild?: () => void }) {
  const [open, setOpen] = useState(false)
  const [samples, list] = useState<Sample[]>([])
  const [id, select] = useState('')
  const [data, set] = useState<Readout>()
  const [offset, page] = useState(0)
  const [latest, enrich] = useState(false)
  const [error, fail] = useState('')
  useEffect(() => {
    if (!open) return
    let stale = false
    set(undefined)
    page(0)
    fail('')
    get<Readout>('archive', { date, id }).then((r) => {
      if (stale) return
      if (r.samples) list(r.samples.sort((a, b) => b.savedAt.localeCompare(a.savedAt)))
      if (r.reason) fail(r.reason)
      else set(r)
    }).catch((e: Error) => { if (!stale) fail(e.message) })
    return () => { stale = true }
  }, [open, date, id])
  const m = data?.observation
  const count = data?.rows.length ?? 0
  const headers = data?.fields?.map((k) => {
    const col = columns[k]
    return [k, col ? [col[0], units[col[1]]].filter(Boolean).join(' ') : k]
  }) ?? Object.entries(tape)
  return <>
    <button className="px-2 text-link" onClick={() => { select(''); enrich(false); setOpen(true) }}>观察归档</button>
    <ModalDialog open={open} onOpenChange={setOpen} title={'观察归档 · ' + iso(date)}
      description="仅查看本地留存。原始观察保留首次发布值，历史重建使用目前掌握的行情。"
      className="w-[min(95vw,1200px)]">
      <div className="mb-3 flex flex-wrap items-center gap-3 text-xs">
        <select aria-label="留存内容" value={id} onChange={(e) => select(e.target.value)}>
          <option value="">日内原始观察</option>
          {samples.map((s) => <option key={s.id} value={s.id}>研究截面 · {s.savedAt} · {s.id.slice(0,8)}</option>)}
        </select>
        {!id && <label><input type="checkbox" checked={latest} onChange={(e) => enrich(e.target.checked)} /> 含后到补充</label>}
        <span>{count} {id ? '只' : '个观察点'}</span>
        {count > 100 && <>
          <button disabled={!offset} onClick={() => page(offset - 100)}>上一页</button>
          <span>{offset+1}–{Math.min(count, offset+100)}</span>
          <button disabled={offset+100 >= count} onClick={() => page(offset + 100)}>下一页</button>
        </>}
        <button disabled={!rebuild} className="ml-auto text-link" onClick={() => { setOpen(false); rebuild?.() }}>进入历史重建</button>
      </div>
      {m && <p className="mb-2 text-xs">{observationLabels[m.kind]} · 市场 {m.marketAt} · 取得 {m.acquiredAt || '未知'} · {m.source} · 版本 {m.version} {m.board}</p>}
      {error || (!data ? '读取中…' : !count ? '该日未留存观察点' :
        <table className="num w-full whitespace-nowrap text-right text-xs">
          <thead className="sticky top-0 bg-float"><tr>{headers.map(([key, title]) => <th key={key} className="p-2">{title}</th>)}</tr></thead>
          <tbody>{Array.from({ length: Math.min(100, count-offset) }, (_, i) => {
            const row = data.rows[id ? offset+i : count-1-offset-i]
            const shown = !id && latest && row.enrichment || row
            return <tr key={i} className="border-t border-line">
              {headers.map(([key]) => <td key={key} className="px-2 py-1.5">
                {display(shown[key])}{key === 'version' && shown !== row && ' · 已补充'}
              </td>)}
            </tr>
          })}</tbody>
        </table>)}
    </ModalDialog>
  </>
}
