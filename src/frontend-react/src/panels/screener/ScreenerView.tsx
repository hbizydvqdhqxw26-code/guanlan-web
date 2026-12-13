import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { panelLink } from '../../core/appState'
import type { PanelProps } from '../../core/panels'
import { execute } from '../../core/commands'
import { tsCode, useSymbol, useWatch } from '../../core/desk'
import { useScene } from '../../core/projection'
import { useVersionedFeed } from '../../core/useVersionedFeed'
import { iso } from '../../core/backend'
import { normalizeCode } from '../../lib/format'
import { FeedGate, PanelEmpty, PanelError } from '../../canvas/PanelStates'
import { AddToWatchMenu, type AddToWatchTarget } from '../ranking/AddToWatchMenu'
import { openChart } from '../superchart/open'
import { chartList, partialMessage, requestPage, type Security } from './query'
import { defaults, pageArgs, scanActive, pageSize, type Field, type Settings } from './model'
import { Results } from './Results'
import { Toolbar } from './Toolbar'
import './screener.css'

export function ScreenerView({ panel }: PanelProps) {
  const s = (panel.params?.screen as Settings | undefined) ?? defaults
  const { point: current, snapshot } = useScene()
  const manual = scanActive(s) && !!current.asof
  const [pinned, pin] = useState<typeof current>()
  const point = manual && pinned?.date === current.date && pinned?.asof ? pinned : current
  useLayoutEffect(() => {
    pin(manual ? current : undefined)
  }, [manual, current.date])
  const watch = useWatch(s.scope.kind === 'watch')
  const symbol = useSymbol(panel)
  const selected = symbol && tsCode(symbol.code)
  const params = pageArgs(s, watch.data?.codes)
  const args = { ...params, ...point }
  const key =
    params && snapshot.data
      ? 'web:screen:' +
        JSON.stringify({
          ...params,
          date: point.date,
          until: point.until,
          live: !!point.asof,
          pinned: manual ? point.asof : undefined,
        })
      : null
  const feed = useVersionedFeed(
    key,
    point.asof,
    async () => {
      const data = await requestPage(args)
      return { data, asOf: iso(data.date) + ' ' + (data.asOf ?? data.cutoff), partial: partialMessage(data) }
    },
    scanActive(s) ? 3600000 : 120000,
    (data) => data.asof,
  )
  const data = feed.data
  const box = useRef<HTMLDivElement>(null)
  const pending = useRef<{ page: number; delta: number } | null>(null)
  const [active, pick] = useState<Field | null>(null)
  const [menu, show] = useState<AddToWatchTarget | null>(null)
  const [message, setMessage] = useState('')
  const opening = useRef(0)
  const stepping = useRef(false)

  function update(patch: Partial<Settings>) {
    if (patch.page == null) pending.current = null
    const page = patch.visible ? s.page : 0
    void execute('panel.setParams', { panelId: panel.id, params: { screen: { ...s, page, ...patch } } })
  }
  function select(row: Security) {
    box.current?.focus({ preventScroll: true })
    void execute('link.setSymbol', {
      link: panelLink(panel),
      panelId: panel.id,
      code: row.code,
      name: row.name ?? undefined,
    })
  }
  function step(event: KeyboardEvent<HTMLDivElement>) {
    if (menu || !data || event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return
    const delta = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
    if (!delta) return
    event.preventDefault()
    const index = data.rows.findIndex((r) => r.code === selected)
    const next = index < 0 ? (delta > 0 ? 0 : data.rows.length - 1) : index + delta
    if (data.rows[next]) {
      stepping.current = true
      select(data.rows[next])
    } else if (data.offset + next >= 0 && data.offset + next < data.count) {
      const page = s.page + delta
      pending.current = { page, delta }
      update({ page })
    }
  }
  useLayoutEffect(() => {
    if (!data) return
    const last = Math.max(0, Math.ceil(data.count / pageSize) - 1)
    if (s.page > last) {
      pending.current = null
      update({ page: last })
      return
    }
    const jump = pending.current
    if (!jump || jump.page !== s.page) return
    pending.current = null
    const next = jump.delta > 0 ? data.rows[0] : data.rows.at(-1)
    if (next && document.activeElement === box.current) {
      stepping.current = true
      select(next)
    }
  }, [data])
  useLayoutEffect(() => {
    if (!stepping.current) return
    const row = box.current?.querySelector('tr[aria-selected=true]')
    if (!row) return
    stepping.current = false
    const table = row.closest('table')!
    const port = table.parentElement!
    const { top, bottom } = row.getBoundingClientRect()
    const head = table.tHead!.getBoundingClientRect().bottom
    const end = port.getBoundingClientRect().bottom - 6
    if (top < head) port.scrollTop -= head - top
    else if (bottom > end) port.scrollTop += bottom - end
  }, [selected, data])
  useEffect(() => {
    show(null)
    setMessage('')
    return () => {
      opening.current++
    }
  }, [key])
  function context(row: Security, e: MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (!data) return
    const shown = data
    const target = { code: normalizeCode(row.code), name: row.name || row.code }
    show({
      ...target,
      x: e.clientX,
      y: e.clientY,
      onOpenChart: async () => {
        const token = ++opening.current
        setMessage('正在核对 ' + shown.count + ' 只证券的完整名单…')
        try {
          const list = await chartList(args, shown)
          if (opening.current !== token) return
          setMessage('')
          openChart(target, list, '股票筛选', shown.date, args.until)
        } catch (err) {
          if (opening.current === token) setMessage((err as Error).message)
        }
      },
    })
  }
  const results = !params ? (
    <PanelEmpty>{s.scope.kind === 'watch' ? '自选名单为空' : '代码集合为空，请指定证券'}</PanelEmpty>
  ) : (
    <FeedGate
      feed={feed}
      loading={
        snapshot.error ||
        (scanActive(s) ? '正在读取有效日 K 并计算筛选结果，递推指标首次读取完整历史需较长时间…' : '正在读取证券…')
      }
      showPartial
    >
      {(value) => (
        <Results
          data={value}
          settings={s}
          edit={pick}
          selected={selected ?? undefined}
          sort={(sort) => update({ sort, order: sort === s.sort && s.order === 'desc' ? 'asc' : 'desc' })}
          move={(page) => {
            pending.current = null
            update({ page })
          }}
          select={select}
          menu={context}
        />
      )}
    </FeedGate>
  )
  return (
    <div className="screener" tabIndex={0} ref={box} onKeyDown={step} aria-label="股票筛选观察区">
      <Toolbar
        asof={point.asof}
        active={active}
        pick={pick}
        settings={s}
        panel={panel}
        update={update}
        watch={watch.data?.codes}
      />
      {manual && (
        <div className="px-3 pb-1 text-xs text-muted">
          日 K 筛选 · 锁定 {point.asof}{' '}
          <button className="text-accent" onClick={() => pin(current)}>
            更新到最新截面
          </button>
        </div>
      )}
      {message && <PanelError>{message}</PanelError>}
      {s.scope.kind === 'watch' ? (
        <FeedGate feed={watch} loading="正在读取自选…">
          {() => results}
        </FeedGate>
      ) : (
        results
      )}
      {menu && <AddToWatchMenu target={menu} onClose={() => show(null)} />}
    </div>
  )
}
