import { useCycle, useScene } from '../core/projection'
import type { CycleDay } from '../core/backend'
import { shortDate, fmtPct, dirClass } from '../lib/format'

const fields: [keyof CycleDay, string, 'pct' | 'share' | 'count'][] = [
  ['index', '上证', 'pct'],
  ['median', '个股中位', 'pct'],
  ['red', '上涨占比', 'share'],
  ['amountChange', '全 A 量变', 'pct'],
  ['ztCount', '涨停', 'count'],
  ['zbCount', '炸板', 'count'],
  ['dtCount', '跌停', 'count'],
  ['height', '最高板', 'count'],
  ['promotion', '昨板晋级', 'share'],
  ['premium', '昨板均涨', 'pct'],
]
export function Comparison() {
  const { snapshot, pick, change } = useScene()
  const cycle = useCycle()
  const s = snapshot.data
  if (!cycle.data || !s) return <div className="m-auto text-muted">{cycle.error || '读取前十个交易日…'}</div>
  const rows = cycle.data.rows.slice().reverse()
  const day = (d: CycleDay) => d.date === s.date
  return (
    <div className="min-h-0 flex-1 overflow-auto px-3 pb-2">
      <table className="num h-full w-full min-w-[682px] table-fixed text-center text-[11.5px]">
        <thead className="text-muted">
          <tr>
            <th className="w-[74px] text-left font-medium">交易日</th>
            {rows.map((d) => (
              <th className={day(d) ? 'rounded bg-link-bg font-semibold text-link' : 'font-normal'} key={d.date}>
                <button className="hover:underline" disabled={day(d)} onClick={() => change(d.date)}>
                  {shortDate(d.date)}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {fields.map(([k, title, kind]) => (
            <tr key={k}>
              <th className="text-left font-normal text-muted">{title}</th>
              {rows.map((d) => {
                const v = d[k]
                if (typeof v !== 'number')
                  return (
                    <td className="text-faint" key={d.date}>
                      —
                    </td>
                  )
                const signed = kind === 'pct'
                const color = signed
                  ? dirClass(v)
                  : k === 'dtCount'
                    ? 'text-down'
                    : k === 'ztCount'
                      ? 'text-up'
                      : 'text-fg'
                const tone = signed
                  ? v >= 0
                    ? 'var(--up)'
                    : 'var(--down)'
                  : k === 'dtCount'
                    ? 'var(--down)'
                    : k === 'ztCount'
                      ? 'var(--up)'
                      : 'var(--link)'
                const opacity = Math.min(21, 3 + Math.abs(v) * (signed ? 3 : kind === 'share' ? 0.15 : 0.13))
                const list = day(d) ? s.emotion.zt : d.zt
                const estimated = day(d) && s.estimated && ['ztCount','zbCount','dtCount','height','promotion','premium'].includes(k)
                const text = signed ? fmtPct(v) : kind === 'share' ? v.toFixed(1) + '%' : v
                return (
                  <td
                    key={d.date}
                    className={color + ' rounded-sm ' + (day(d) ? 'font-semibold' : '')}
                    style={{
                      background: `color-mix(in srgb, ${tone} ${opacity}%, transparent)`,
                      outline: k === 'median' && d.opposite ? '1px solid var(--warn)' : undefined,
                    }}
                  >
                    {estimated && <small className='mr-0.5'>估</small>}{k === 'ztCount' && list ? (
                      <button
                        className="w-full hover:underline"
                        onClick={() =>
                          pick(day(d) && s.estimated ? '末价涨停推算' : '正式涨停池', list, undefined, d.date)
                        }
                      >
                        {text}
                      </button>
                    ) : day(d) && s.estimated && k === 'zbCount' ? (
                      '未封 ' + v
                    ) : (
                      text
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
