import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  ChevronDown,
  Columns3,
  Copy,
  Download,
  Ellipsis,
  Filter,
  FolderPlus,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
  Star,
  X,
} from 'lucide-react'
import { FeedGate, PanelEmpty } from '../../canvas/PanelStates'
import { execute } from '../../core/commands'
import { panelLink } from '../../core/appState'
import type { PanelProps } from '../../core/panels'
import { useWatch, useSymbol, tsCode, type WatchBook, type WatchChange } from '../../core/desk'
import { useScene } from '../../core/projection'
import { useVersionedFeed } from '../../core/useVersionedFeed'
import { showToast } from '../../core/toast'
import { iso } from '../../core/backend'
import { normalizeCode } from '../../lib/format'
import { AddToWatchMenu, type AddToWatchTarget } from '../ranking/AddToWatchMenu'
import { FieldEditor } from '../screener/Editors'
import { Results } from '../screener/Results'
import { defaults, pageSize, pageArgs, type Settings, type Field } from '../screener/model'
import { requestPage, completeRows, partialMessage, type Security } from '../screener/query'
import { Actions, BulkWatchlistPicker, EditDialog, type Edit, type PickList } from './Actions'
import { MemberHistory } from './MemberHistory'
import { useMembers } from './useMembers'
import '../screener/screener.css'

type Prefs = {
  id?: string
  dynamic?: boolean
  side?: boolean
  manual?: boolean
  sort?: Field
  order?: Settings['order']
  visible?: Field[]
}

export function WatchlistView({ panel }: PanelProps) {
  const watch = useWatch()
  return (
    <FeedGate feed={watch} loading="正在读取自选…">
      {(book) => <Lists panel={panel} book={book} commit={watch.commit} />}
    </FeedGate>
  )
}

function Lists({
  panel,
  book,
  commit,
}: {
  panel: PanelProps['panel']
  book: WatchBook
  commit: (change: WatchChange) => Promise<WatchBook>
}) {
  const prefs = (panel.params?.watch ?? {}) as Prefs
  const { id, dynamic } = prefs
  const group = !dynamic ? book.groups.find((g) => g.id === id) : undefined
  const board = dynamic ? book.boards.find((g) => g.id === id) : undefined
  const missing = !!id && !board && !group
  const name = board?.name ?? group?.name ?? (missing ? '名单不存在' : '全部自选')
  const { point, snapshot } = useScene()
  const members = useMembers(book, board, !prefs.manual)
  const result = members.data
  const codes = board ? result?.codes : group ? group.codes : id ? undefined : book.codes
  const [pick, choose] = useState<PickList>()
  const [edit, setEdit] = useState<Edit>()
  const [fields, configure] = useState(false)
  const [menu, show] = useState<AddToWatchTarget | null>(null)
  const [keyword, search] = useState('')
  const [q, filter] = useState('')
  const [page, move] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const symbol = useSymbol(panel)
  const selected = symbol ? tsCode(symbol.code) : undefined
  useEffect(() => {
    const t = setTimeout(() => {
      if (q !== keyword.trim()) {
        filter(keyword.trim())
        move(0)
      }
    }, 250)
    return () => clearTimeout(t)
  }, [keyword])
  useLayoutEffect(() => {
    search('')
    filter('')
    move(0)
    show(null)
  }, [id, dynamic])
  const s: Settings = {
    ...defaults,
    visible: prefs.visible ?? ['price', 'change_pct', 'amount', 'turnover', 'volume_ratio_rt'],
    sort: prefs.sort ?? 'change_pct',
    order: prefs.order ?? 'desc',
    scope: { kind: 'codes', codes },
    q,
  }
  const params = pageArgs(s)
  // The dated directory survives a missing market replay. Re-read when it recovers.
  const replayGap = !!(point.until && !snapshot.data && snapshot.error)
  const key =
    params && (snapshot.data || replayGap)
      ? 'web:desk:watch:' + JSON.stringify({ ...params, date: point.date, until: point.until, replayGap, live: !!point.asof })
      : null
  const feed = useVersionedFeed(
    key,
    point.asof,
    async () => {
      const args = { ...params, ...point, limit: '6000' }
      const first = await requestPage(args)
      if (first.error && !first.replay) throw new Error(first.error)
      const rows = await completeRows(args, first, first)
      return {
        data: { ...first, rows },
        asOf: iso(first.date) + ' ' + (first.asOf ?? first.cutoff),
        partial: partialMessage(first),
      }
    },
    120000,
    (d) => d.asof,
  )
  const rows = feed.data?.rows ?? []
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1))
  const offset = current * pageSize
  useLayoutEffect(() => {
    show(null)
    const port = box.current?.querySelector('table')?.parentElement
    if (port) port.scrollTop = 0
  }, [key, current])
  function change(patch: Prefs) {
    void execute('panel.setParams', { panelId: panel.id, params: { watch: { ...prefs, ...patch } } })
  }
  function switchList(next = '', isBoard = false) {
    change({ id: next, dynamic: isBoard })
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
  const stepped = useRef(false)
  function step(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget || menu || e.altKey || e.ctrlKey || e.metaKey) return
    const delta = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!delta) return
    e.preventDefault()
    const pos = rows.findIndex((r) => r.code === selected)
    const i = pos < 0 ? (delta > 0 ? offset : Math.min(rows.length, offset + pageSize) - 1) : pos + delta
    if (rows[i]) {
      stepped.current = true
      move(Math.floor(i / pageSize))
      select(rows[i])
    }
  }
  useLayoutEffect(() => {
    if (!stepped.current) return
    const row = box.current?.querySelector('tr[aria-selected=true]')
    if (!row) return
    stepped.current = false
    const table = row.closest('table')!,
      port = table.parentElement!
    const { top, bottom } = row.getBoundingClientRect()
    const head = table.tHead!.getBoundingClientRect().bottom,
      end = port.getBoundingClientRect().bottom - 6
    if (top < head) port.scrollTop -= head - top
    else if (bottom > end) port.scrollTop += bottom - end
  }, [selected, current])
  function newGroup() {
    setEdit({
      title: '新建固定分组',
      note: '创建后可搜索证券或批量粘贴代码。',
      change: { op: 'create', kind: 'group' },
      done: (id) => switchList(id),
    })
  }
  function add() {
    choose({ title: '添加自选', groupId: group?.id, done: switchList })
  }
  function solidify() {
    choose({
      title: '固化到固定分组',
      note:
        name + ' · ' + result?.date + ' ' + result?.cutoff +
        ' · 包含待确认成员 ' + result!.pending.length + ' 只，另有 ' + (result!.unknown - result!.pending.length) + ' 只未知未纳入',
      codes: result!.codes,
      fixed: true,
      done: switchList,
    })
  }
  function manage(del: boolean) {
    const kind = board ? 'board' : 'group'
    const label = board ? '动态板块' : '分组'
    setEdit({
      title: (del ? '删除' : '重命名') + label,
      note: del ? '保留全部自选和其他分组。引用此名单的方案会提示来源不存在。' : '已保存的引用保持有效。',
      change: { op: del ? 'delete' : 'rename', kind, id, name },
      done: del ? () => switchList() : undefined,
    })
  }
  function research(editing = false) {
    const scope: Settings['scope'] = group
      ? { kind: 'group', groupId: id }
      : board
        ? { kind: 'codes', codes }
        : { kind: 'watch' }
    const params =
      editing && board
        ? { screen: { ...board.screen, definition: board.revision }, screenSource: { kind: 'board', id } }
        : { screen: { ...defaults, scope } }
    const code = rows.find((r) => r.code === selected)?.code ?? rows[0]?.code ?? codes?.[0]
    void execute('stage.open', {
      links: code ? { '1': normalizeCode(code) } : undefined,
      title: ((editing ? '编辑条件 · ' : '继续筛选 · ') + name).slice(0, 40),
      cells: [
        { type: 'screener', x: 0, y: 0, w: code ? 8 : 12, h: 24, params, link: '1' },
        ...(code ? [{ type: 'dayk', x: 8, y: 0, w: 4, h: 24, link: '1' }] : []),
      ],
    })
  }
  async function copy(download: boolean) {
    if (!codes?.length) return
    const byCode = new Set(rows.map((r) => r.code))
    const text = rows.length && !q ? [...rows.map((r) => r.code), ...codes.filter((c) => !byCode.has(c))] : codes
    try {
      if (!download) {
        await navigator.clipboard.writeText(text.join('\n'))
        showToast('已复制 ' + text.length + ' 只代码')
        return
      }
      const url = URL.createObjectURL(new Blob(['\ufeff' + text.join('\r\n')], { type: 'text/plain;charset=utf-8' }))
      const a = document.createElement('a')
      a.href = url
      a.download = name + '-' + point.date + '.txt'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      showToast(String(e), { tone: 'error' })
    }
  }
  function item(value: string, label: string, n?: number, isBoard = false) {
    return (
      <button
        key={(isBoard ? 'b' : 'g') + value}
        className="list-choice"
        aria-pressed={(id ?? '') === value && !!dynamic === isBoard}
        title={label}
        onClick={() => switchList(value, isBoard)}
      >
        {!value ? <Star size={12} /> : <i className={isBoard ? 'board-dot' : ''} />}
        <span className="truncate">{label}</span>
        <span className="num ml-auto text-faint">{n}</span>
      </button>
    )
  }
  const nav = (
    <>
      {item('', '全部自选', book.codes.length)}
      <div className="list-heading">
        固定分组
        <button aria-label="新建分组" onClick={newGroup}>
          <Plus size={14} />
        </button>
      </div>
      {book.groups.map((g) => item(g.id, g.name, g.codes.length))}
      <div className="list-heading">动态板块</div>
      {book.boards.map((g) => item(g.id, g.name, board?.id === g.id ? result?.codes.length : undefined, true))}
      {!book.boards.length && <div className="px-2 text-[11px] leading-5 text-faint">在股票筛选中保存条件后显示</div>}
    </>
  )
  const pos = group ? book.groups.indexOf(group) : -1
  const count = codes?.length
  const reorder = (position: number) =>
    void commit({ op: 'move', id, position }).catch((e) => showToast(e.message, { tone: 'error' }))
  const stamp = result && new Date(result.calculated).toLocaleTimeString('zh-CN', { hour12: false })
  return (
    <div className="watchlists">
      {prefs.side !== false && <aside>{nav}</aside>}
      <div className="screener watch-body" tabIndex={0} aria-label="自选观察区" ref={box} onKeyDown={step}>
        <div className="watch-bar">
          <button
            className="screen-tool watch-fold"
            aria-label="切换分组侧栏"
            onClick={() => change({ side: prefs.side === false })}
          >
            <PanelLeft size={14} />
          </button>
          <Actions
            label="切换自选名单"
            icon={
              <>
                <b className="truncate">{name}</b>
                <ChevronDown size={12} />
              </>
            }
          >
            {nav}
          </Actions>
          <div className="screen-search">
            <Search size={12} />
            <input
              placeholder="搜名单"
              aria-label="搜索自选"
              value={keyword}
              onChange={(e) => search(e.target.value)}
            />
            {keyword && (
              <button aria-label="清除自选搜索" onClick={() => search('')}>
                <X size={12} />
              </button>
            )}
          </div>
          {board ? (
            <button
              className="screen-add"
              aria-label="刷新成员"
              title="按当前时点刷新成员"
              disabled={members.refreshing}
              onClick={members.refresh}
            >
              <RefreshCw size={14} className={members.refreshing ? 'animate-spin' : ''} />
              <span>刷新</span>
            </button>
          ) : (
            <button className="screen-add" onClick={add} title="搜索或批量添加" aria-label="添加自选">
              <Plus size={14} />
              <span>添加</span>
            </button>
          )}
          <button
            className="screen-tool"
            title="自选字段设置"
            aria-label="自选字段设置"
            onClick={() => configure(true)}
          >
            <Columns3 size={14} />
            <span>字段</span>
          </button>
          <button
            className="screen-tool watch-filter"
            disabled={!!missing || (!!board && !count)}
            onClick={() => research()}
          >
            <Filter size={13} />
            继续筛选
          </button>
          <Actions label="名单操作" icon={<Ellipsis size={15} />}>
            <small>
              {name} · {count ?? '—'} 只
            </small>
            <button disabled={!!missing || (!!board && !count)} onClick={() => research()}>
              <Filter />
              从名单继续筛选
            </button>
            {board && (
              <>
                <button onClick={() => research(true)}>编辑条件</button>
                <button onClick={() => change({ manual: !prefs.manual })}>
                  {prefs.manual ? '启用列表刷新' : '暂停列表刷新'} · 后台持续观察
                </button>
                <button disabled={!count} onClick={solidify}>
                  固化实际成员为分组
                </button>
              </>
            )}
            <button onClick={newGroup}>
              <FolderPlus />
              新建固定分组
            </button>
            {group && (
              <>
                <button onClick={add}>批量粘贴证券代码</button>
                <button disabled={pos === 0} onClick={() => reorder(pos - 1)}>
                  上移分组
                </button>
                <button disabled={pos === book.groups.length - 1} onClick={() => reorder(pos + 1)}>
                  下移分组
                </button>
              </>
            )}
            {(board || group) && <button onClick={() => manage(false)}>重命名</button>}
            <button disabled={!count} onClick={() => copy(false)}>
              <Copy />
              复制全部代码 · {count}
            </button>
            <button disabled={!count} onClick={() => copy(true)}>
              <Download />
              导出全部代码
            </button>
            {(board || group) && (
              <button className="text-up" onClick={() => manage(true)}>
                删除{board ? '动态板块' : '分组'}
              </button>
            )}
          </Actions>
        </div>
        {board && (
          <div className="watch-stamp">
            <span
              title={
                result
                  ? [result.date, result.cutoff, result.asof, result.calculated].filter(Boolean).join(' · ')
                  : undefined
              }
            >
              {result
                ? (result.reconstructed ? '历史重建 ' : '实际成员 ') +
                  count +
                  ' · 未知 ' +
                  result.unknown + ' · 待确认 ' + result.pending.length +
                  ' · ' +
                  iso(result.date) +
                  ' ' +
                  result.cutoff +
                  ' · 计算于 ' +
                  stamp
                : '成员尚未取得'}
              {members.refreshing ? ' · 计算中…' : !prefs.manual && !point.until ? ' · 自动读取' : ' · 手动读取'}
            </span>
            <MemberHistory key={board.id} board={board} selected={selected} list={result} />
            <button onClick={() => research(true)}>编辑条件</button>
          </div>
        )}
        {board && (members.error || result?.partial) && (
          <div role="alert" className="px-2 py-1 text-xs text-warn">
            {members.error && result ? '刷新失败，保留上次成员 · ' : ''}
            {members.error || result?.partial}
          </div>
        )}
        {missing ? (
          <PanelEmpty>原名单不存在，请切换名单</PanelEmpty>
        ) : !count ? (
          <PanelEmpty>
            {board ? (
              result ? (
                '没有确定命中'
              ) : members.error ? (
                '未能计算成员'
              ) : (
                '正在计算成员…'
              )
            ) : (
              <button className="text-accent" onClick={add}>
                ＋ 搜索证券或粘贴代码
              </button>
            )}
          </PanelEmpty>
        ) : (
          <FeedGate feed={feed} loading={snapshot.error || '正在读取自选行情…'} showPartial>
            {(data) => (
              <Results
                data={{ ...data, rows: data.rows.slice(offset, offset + pageSize), offset }}
                settings={{ ...s, page: current }}
                selected={selected ?? undefined}
                select={select}
                move={move}
                sort={(sort) => {
                  change({ sort, order: s.sort === sort && s.order === 'desc' ? 'asc' : 'desc' })
                  move(0)
                }}
                watch={{ added: book.added, members: count }}
                menu={(r, e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  show({
                    x: e.clientX,
                    y: e.clientY,
                    code: normalizeCode(r.code),
                    name: r.name || r.code,
                    day: data.date,
                    origin: name,
                    groupId: group?.id,
                    list: data.rows.map((x) => ({ code: x.code, name: x.name || x.code })),
                  })
                }}
              />
            )}
          </FeedGate>
        )}
      </div>
      {fields && (
        <FieldEditor
          settings={s}
          visible={s.visible}
          close={() => configure(false)}
          apply={(visible) => {
            change({
              visible,
              ...(visible.includes(s.sort) || s.sort === 'code' || s.sort === 'name'
                ? {}
                : { sort: visible[0] ?? 'code' }),
            })
            configure(false)
          }}
        />
      )}
      {menu && <AddToWatchMenu target={menu} onClose={() => show(null)} />}
      {pick && <BulkWatchlistPicker pick={pick} close={() => choose(undefined)} />}
      {edit && <EditDialog edit={edit} close={() => setEdit(undefined)} />}
    </div>
  )
}
