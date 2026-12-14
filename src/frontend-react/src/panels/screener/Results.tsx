import { lastQuoteTime } from '../../lib/contract'
import { Funnel } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { ChevronLeft, ChevronRight, ArrowDown, ArrowUp } from 'lucide-react'
import { ScrollArea } from '../../ui/ScrollArea'
import { iso } from '../../core/backend'
import {
  fmtMoney,
  fmtNum,
  fmtPct,
  fmtPrice,
  fmtRate,
  fmtSigned,
  fmtHandsShort,
  fmtLots,
  dirClass,
  normalizeCode,
} from '../../lib/format'
import { filterable, ruleGroups, ruleLabel, column, columns, units, pageSize, type Field, type Settings } from './model'
import type { Security, Result } from './query'

function cell(field: Field, value: Security[Field]) {
  if (value == null || value === '') return '—'
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'string') return field === 'list_date' ? iso(value) : value
  if (field.startsWith('fx')) return fmtNum(value, 4)
  switch (columns[field][1]) {
    case 'integer':
      return String(value)
    case 'point':
      return fmtSigned(value) + '点'
    case 'time':
      return String(value)
        .padStart(6, '0')
        .replace(/(..)(..)(..)/, '$1:$2:$3')
    case 'money':
    case 'shares':
      return fmtMoney(value)
    case 'lots':
      return value < 10000 ? fmtLots(value) : fmtHandsShort(value, true)
    case 'price':
      return fmtPrice(value)
    case 'rate':
      return fmtRate(value)
    case 'pct':
      return fmtPct(value)
    case 'signed':
      return fmtSigned(value)
    default:
      return fmtNum(value)
  }
}

interface Props {
  data: Result
  settings: Settings
  edit?: (field: Field) => void
  check?: { codes: Set<string>; toggle: (codes: string[], add: boolean) => void }
  watch?: { added: Record<string, string>; members: number }
  selected?: string
  sort: (field: Field) => void
  select: (row: Security) => void
  menu: (row: Security, event: MouseEvent) => void
  move: (page: number) => void
}
export function Results({ data, settings, edit, selected, sort, select, menu, move, check, watch }: Props) {
  const { visible, order, sort: by, page } = settings
  const { count, rows, unknown, scopeCount, excluded } = data
  const focus = rows.find((r) => r.code === selected) ?? rows[0]
  const groups = ruleGroups(settings)
  const pages = Math.max(1, Math.ceil(count / pageSize))
  const [viewport, measure] = useState(0)
  // Keep whole columns between the frozen identity and both scroll endpoints.
  const compact = viewport < 440 || !!watch
  const identity = watch ? 104 : (compact ? 102 : 166) + (check ? 20 : 0)
  const space = viewport - identity
  const size = (f: Field) => (watch ? Math.max(68, column(f, settings)[2] - 18) : column(f, settings)[2])
  const width = visible.reduce((n, f) => n + size(f), 0)
  const widest = Math.max(...visible.map(size), 1)
  const slot = !watch && width > space ? Math.max(widest, space / Math.max(1, Math.floor(space / widest))) : 0
  const missing = visible.filter((f) => rows.length && rows.every((r) => r[f] == null))
  const notes = [
    data.historyError ?? '',
    data.history?.factorMissing ? '复权因子缺失 ' + data.history.factorMissing + ' 只' : '',
    excluded.length ? '已排除 ' + excluded.length + ' 只' : '',
    missing.length ? '本页缺 ' + missing.map((f) => column(f, settings)[0]).join('、') : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const time = iso(data.date) + ' ' + (data.asOf ?? data.cutoff)
  function filterButton(f: Field) {
    if (!edit || !filterable(f)) return null
    const rule = settings.rules.find((r) => r.field === f)
    return (
      <button
        className="screen-column-filter"
        aria-label={'筛选' + column(f, settings)[0]}
        title={rule ? ruleLabel(rule, settings) + (rule.enabled === false ? ' · 已停用' : '') : '添加条件'}
        data-state={rule ? (rule.enabled === false ? 'off' : 'on') : undefined}
        onClick={() => edit(f)}
      >
        <Funnel size={11} />
      </button>
    )
  }
  function heading(f: Field) {
    const [label, format] = column(f, settings)
    const Icon = order === 'asc' ? ArrowUp : ArrowDown
    return (
      <button
        onClick={() => sort(f)}
        aria-label={'按' + label + '排序'}
        className={'inline-flex items-center gap-0.5 hover:text-fg ' + (by === f ? 'text-accent' : '')}
      >
        {label}
        {format === 'lots' ? '(手)' : format === 'shares' ? '(股)' : ''}
        {by === f && <Icon size={12} />}
      </button>
    )
  }
  return (
    <>
      {focus?._proof && (
        <details className="scan-proof">
          <summary>
            命中依据 · {focus.name || focus.code} · {groups.filter((g) => g.length).length} 个有效组，组内全部满足
          </summary>
          {groups.map((group, i) => {
            if (!group.length) return null
            const evidence = group.map((r) => focus._proof!.find((v) => v[0] === r.field))
            const state = evidence.every((x) => x?.[1] === '满足')
              ? '命中'
              : evidence.some((x) => x?.[1] === '不满足')
                ? '未命中'
                : '未知'
            return (
              <div key={i}>
                <b className={state === '命中' ? 'text-accent' : 'text-muted'}>
                  组{i + 1} {state}
                </b>
                {group.map((r, j) => {
                  const [, status, v] = evidence[j] ?? [r.field, '未知', null]
                  const value = cell(r.field, v)
                  return (
                    <span key={r.field}>
                      {ruleLabel(r, settings)} <strong>{status}</strong>（<span title={String(v ?? '—')}>{value}</span>
                      ）
                      {focus._signals?.[r.field]?.map((w,i)=><small className="scan-dates" key={i}>
                        {w.start || '—'} 至 {w.end || '—'} · {w.complete ? '' : '至少'}{w.count} 次
                        {w.dates.length>0 && ' · '+w.dates.join('、')}
                        {w.latest && ' · 最近确认距基准柱 '+w.distance+' 根'}
                        {w.latest && !w.latestCertain && ' · 后续有缺口，最近一次待核'}
                        {w.forming && ' · 形成中'}
                        {w.comparisons?.map((c, k) => (
                          <span key={k}> · {c.left ?? '—'} {c.op} {c.right ?? '—'}（{c.hit == null ? '未知' : c.hit ? '满足' : '不满足'}）</span>
                        ))}
                      </small>)}
                    </span>
                  )
                })}
              </div>
            )
          })}
        </details>
      )}
      {notes && (
        <div className="truncate px-3 pb-1 text-[11px] text-muted" title={[notes, excluded.join('、')].join(' ')}>
          {notes}
        </div>
      )}
      {!rows.length ? (
        <div role="status" className="grid min-h-0 flex-1 place-items-center px-4 text-center text-xs text-muted">
          {data.error
            ? '行情尚未可用'
            : !scopeCount
              ? '所选范围没有当日上市证券'
              : unknown
                ? '没有确定命中 · ' + unknown + ' 只缺少条件所需数据'
                : '没有匹配证券，请调整条件或搜索词'}
        </div>
      ) : (
        <ScrollArea
          onWidthChange={measure}
          className={(compact ? 'screen-scroll compact' : 'screen-scroll') + (check ? ' checked-grid' : '')}
        >
          <table
            aria-label={watch ? '自选证券' : '筛选结果'}
            className="tbl screen-table"
            style={{ minWidth: identity + (slot ? slot * visible.length : width) }}
          >
            <colgroup>
              <col style={{ width: identity }} />
              {visible.map((f) => (
                <col key={f} style={{ width: slot || size(f) }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th>
                  <div className="flex items-center justify-between">
                    {check && (
                      <input
                        type="checkbox"
                        aria-label="勾选本页"
                        checked={rows.every((r) => check.codes.has(r.code))}
                        onChange={(e) =>
                          check.toggle(
                            rows.map((r) => r.code),
                            e.target.checked,
                          )
                        }
                      />
                    )}
                    {heading('name')}
                    {heading('code')}
                  </div>
                </th>
                {visible.map((f) => (
                  <th
                    key={f}
                    aria-sort={by === f ? (order === 'desc' ? 'descending' : 'ascending') : undefined}
                    data-align={column(f, settings)[1] === 'text' ? 'left' : undefined}
                  >
                    {heading(f)}
                    {filterButton(f)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.code}
                  data-row-code={row.code}
                  aria-selected={selected === row.code}
                  onClick={() => select(row)}
                  onContextMenu={(e) => menu(row, e)}
                >
                  <td
                    title={[row.name, row.code, row.priceSource, row.sourceTime ?? row.tradeTime]
                      .filter(Boolean)
                      .join(' · ')}
                  >
                    <div className="flex items-center gap-1.5">
                      {check && (
                        <input
                          type="checkbox"
                          aria-label={'勾选' + row.code}
                          checked={check.codes.has(row.code)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => check.toggle([row.code], e.target.checked)}
                        />
                      )}
                      <div
                        className="screen-id min-w-0 flex-1"
                        title={
                          watch
                            ? '加入自选 · ' +
                              (watch.added[row.code] ? new Date(watch.added[row.code]).toLocaleString('zh-CN') : '—')
                            : undefined
                        }
                      >
                        {row.updated === false && (
                          <span
                            className="num flex-none text-[11px] text-faint"
                            title={'本轮未更新 · 上次 ' + (lastQuoteTime(row) ?? '—')}
                          >
                            旧 {lastQuoteTime(row)?.slice(11, 16)}
                          </span>
                        )}
                        <span className="truncate font-medium">{row.name || '—'}</span>
                        <span className="num text-[11px] text-faint">{normalizeCode(row.code).slice(2)}</span>
                      </div>
                    </div>
                  </td>
                  {visible.map((f) => {
                    const value = row[f]
                    const [label, format] = column(f, settings)
                    const text = format === 'text' || format === 'bool'
                    const direction =
                      format === 'pct' || format === 'signed' ? value : f === 'price' ? row.change_pct : null
                    const tone = typeof direction === 'number' ? dirClass(direction) : value == null ? 'text-faint' : ''
                    const raw =
                      value == null ? '—' : typeof value === 'number' ? String(value) + units[format] : cell(f, value)
                    return (
                      <td
                        key={f}
                        data-field={f}
                        className={(text ? 'truncate ' : 'num ') + tone}
                        data-align={format === 'text' ? 'left' : undefined}
                        title={
                          label +
                          ' ' +
                          raw +
                          (row.sourceTime ? ' · 源时间 ' + row.sourceTime : row.tradeTime ? ' · ' + row.tradeTime : '')
                        }
                      >
                        {cell(f, value)}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollArea>
      )}
      <footer className="screen-foot">
        <span className="num">
          {time}
          {data.replay ? ' 回放' : data.live ? ' 实时' : ''}
          {data.history?.forming ? ' · 含当前柱' : ''}
        </span>
        {watch ? (
          <span>
            显示 {count} / {watch.members}
          </span>
        ) : (
          <span className="flex gap-3">
            <span>
              范围 <b>{scopeCount}</b>
            </span>
            <span>
              命中 <b className="text-accent">{count}</b>
            </span>
            {data.miss != null && (
              <span>
                不满足 <b>{data.miss}</b>
              </span>
            )}
            <span title="缺少计算条件所需的读数">
              未知 <b>{unknown}</b>
            </span>
          </span>
        )}
        <span className="num ml-auto flex items-center gap-1">
          <button
            className="ib disabled:opacity-30"
            aria-label="上一页"
            disabled={!page}
            onClick={() => move(page - 1)}
          >
            <ChevronLeft size={14} />
          </button>
          {page + 1} / {pages}
          <button
            className="ib disabled:opacity-30"
            aria-label="下一页"
            disabled={page + 1 >= pages}
            onClick={() => move(page + 1)}
          >
            <ChevronRight size={14} />
          </button>
        </span>
      </footer>
    </>
  )
}
