import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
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
import { chartList, resultPage, partialMessage, requestPage, type Security } from './query'
import { chartSignals, defaults, pageArgs, scanActive, pageSize, type Field, type Settings } from './model'
import { Transfers, type Source } from './Transfers'
import { scopeCodes } from '../watchlist/members'
import { Results } from './Results'
import { Toolbar } from './Toolbar'
import './screener.css'

export function ScreenerView({ panel }: PanelProps) {
  const s = (panel.params?.screen as Settings | undefined) ?? defaults
  const { point: current, snapshot } = useScene()
  const [selection, setSelection] = useState({ key: '', codes: new Set<string>() })
  const [pinned, pin] = useState<typeof current>()
  const filtered = scanActive(s) || s.rules.some((r) => r.enabled !== false)
  const hold = filtered || selection.codes.size > 0 || s.page > 0
  const locked = hold && pinned?.date === current.date && pinned.until === current.until && pinned.asof
  const point = locked && pinned ? pinned : current
  const manual = hold && !!point.asof
  useLayoutEffect(() => {
    if (!manual) pin(undefined)
    else if (!locked) pin(current)
  }, [manual, locked, current.date, current.until])
  const watch = useWatch()
  const grouped = s.scope.kind === 'group'
  const codes = scopeCodes(s.scope, watch.data?.groups ?? [], watch.data?.codes)
  const symbol = useSymbol(panel)
  const selected = symbol && tsCode(symbol.code)
  const params = pageArgs(s, codes, true)
  const args = { ...params, ...point }
  // The dated directory survives a missing market replay. Re-read when it recovers.
  const replayGap = !!(point.until && !snapshot.data && snapshot.error)
  const key =
    params && (snapshot.data || replayGap)
      ? 'web:screen:' +
        JSON.stringify({
          ...params,
          date: point.date,
          until: point.until,
          replayGap,
          live: !!point.asof,
          pinned: filtered ? point.asof : undefined,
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
  const data = useMemo(() => feed.data && resultPage(feed.data, s.page), [feed.data, s.page])
  const selectionKey = JSON.stringify([
    { ...params, offset: undefined, fields: undefined },
    point.date,
    point.until,
    data?.asof,
    data?.listHash,
  ])
  const checked = selection.key === selectionKey ? selection.codes : new Set<string>()
  useLayoutEffect(() => {
    if (data && selection.codes.size && selection.key !== selectionKey) setSelection({ key: '', codes: new Set() })
  }, [data, selectionKey])
  function toggle(codes: string[], add: boolean) {
    const next = new Set(checked)
    for (const code of codes) {
      if (add) next.add(code)
      else next.delete(code)
    }
    if (next.size && data?.asof && !manual) pin({ ...current, asof: data.asof })
    setSelection({ key: selectionKey, codes: next })
  }
  function replace(screen: Settings, source?: Source) {
    pick(null)
    pin(current)
    setSelection({ key: '', codes: new Set() })
    pending.current = null
    void execute('panel.setParams', {
      panelId: panel.id,
      params: { screen: { ...screen, page: 0 }, screenSource: source ?? null },
    })
  }
  const box = useRef<HTMLDivElement>(null)
  const pending = useRef<{ page: number; delta: number } | null>(null)
  const [active, pick] = useState<Field | null>(null)
  const [menu, show] = useState<AddToWatchTarget | null>(null)
  const [message, setMessage] = useState('')
  const stepping = useRef(false)

  function update(patch: Partial<Settings>) {
    if (patch.page == null) {
      pending.current = null
      pin(current)
    } else if (!manual && data?.asof) {
      pin({ ...current, asof: data.asof })
    }
    if (patch.page == null && !patch.visible) setSelection({ key: '', codes: new Set() })
    const page = patch.visible ? s.page : 0
    void execute('panel.setParams', { panelId: panel.id, params: { screen: { ...s, page, ...patch, definition: patch.formulas ? undefined : s.definition } } })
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
  }, [key])
  function context(row: Security, e: MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (!feed.data) return
    const shown = feed.data
    const target = { code: normalizeCode(row.code), name: row.name || row.code }
    show({
      ...target,
      x: e.clientX,
      y: e.clientY,
      onOpenChart: () => {
        try {
          openChart(target, chartList(shown), '股票筛选', shown.date, args.until, chartSignals(s))
        } catch (err) {
          setMessage((err as Error).message)
        }
      },
    })
  }
  const results = !params ? (
    <PanelEmpty>
      {grouped
        ? codes
          ? '固定分组为空'
          : '固定分组不存在，请重新选择范围'
        : s.scope.kind === 'watch'
          ? '自选名单为空'
          : '代码集合为空，请指定证券'}
    </PanelEmpty>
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
          check={{ codes: checked, toggle }}
          data={resultPage(value, s.page)}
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
        asof={current.asof}
        previewCode={selected ?? data?.rows[0]?.code}
        active={active}
        pick={pick}
        settings={s}
        panel={panel}
        update={update}
        watch={codes}
        groups={watch.data?.groups ?? []}
        actions={
          <Transfers
            settings={s}
            shown={feed.quality === 'error' || data?.error ? null : feed.data}
            selected={checked}
            clear={() => toggle([...checked], false)}
            source={panel.params?.screenSource as Source | undefined}
            replace={replace}
          />
        }
      />
      {manual && (
        <div className="px-3 pb-1 text-xs text-muted">
          {scanActive(s) ? '日 K 筛选' : filtered ? '条件筛选' : selection.codes.size ? '勾选名单' : '翻页浏览'} · 锁定{' '}
          {point.asof}{' '}
          <button
            className="text-accent"
            onClick={() => {
              setSelection({ key: '', codes: new Set() })
              pin(current)
            }}
          >
            更新到最新截面
          </button>
        </div>
      )}
      {message && <PanelError>{message}</PanelError>}
      {grouped || s.scope.kind === 'watch' ? (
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
