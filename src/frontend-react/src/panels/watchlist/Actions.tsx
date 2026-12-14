import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, FolderPlus, Folder, Star, Plus, Search } from 'lucide-react'
import { useWatch, type WatchBook, type WatchChange } from '../../core/desk'
import { useScene } from '../../core/projection'
import { showToast } from '../../core/toast'
import { ModalDialog } from '../../ui/Dialog'
import { FloatingSurface } from '../../ui/FloatingSurface'
import { parseCodes } from '../screener/model'
import { requestPage, type Security } from '../screener/query'
import './watchlist.css'

export function Actions({ label, children, icon }: { label: string; icon: ReactNode; children: ReactNode }) {
  const [open, set] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        className="screen-tool"
        ref={ref}
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => set(!open)}
      >
        {icon}
      </button>
      <FloatingSurface
        open={open}
        anchorRef={ref}
        onClose={() => set(false)}
        placement="bottom-end"
        className="list-actions"
        ariaLabel={label}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('button')) set(false)
        }}
      >
        {children}
      </FloatingSurface>
    </>
  )
}

export type Edit = { title: string; note: string; change: WatchChange; done?: (id: string, saved?: WatchBook) => void }
export function EditDialog({ edit, close }: { edit: Edit; close: () => void }) {
  const { commit, data } = useWatch()
  const { change, title, note } = edit
  const [name, set] = useState(change.name ?? '')
  const [id] = useState(() => change.id || crypto.randomUUID())
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const deleting = change.op === 'delete' || change.op === 'remove'
  async function save() {
    if (busy || !data) return
    wait(true)
    try {
      const saved = await commit({ ...change, id: change.op === 'remove' ? change.id : id, name: name.trim() })
      edit.done?.(id, saved)
      close()
      showToast(title + '成功')
    } catch (e) {
      fail((e as Error).message)
      wait(false)
    }
  }
  return (
    <ModalDialog
      open
      onOpenChange={() => !busy && close()}
      title={title}
      description={note}
      className="w-[min(92vw,380px)]"
      footer={
        <>
          <button className="btn" onClick={close} disabled={busy}>
            取消
          </button>
          <button
            className={deleting ? 'btn text-up' : 'btn btn-pri'}
            onClick={save}
            disabled={busy || !data || (!deleting && !name.trim())}
          >
            {deleting ? '确认移除' : '保存'}
          </button>
        </>
      }
    >
      {deleting ? (
        <b className="text-sm">{name}</b>
      ) : (
        <input
          className="field w-full px-2 py-1.5 text-sm"
          placeholder="输入名称"
          aria-label="名称"
          autoFocus
          onFocus={(e) => e.target.select()}
          maxLength={40}
          value={name}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && name.trim()) void save()
          }}
        />
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-warn">
          {error}
        </p>
      )}
    </ModalDialog>
  )
}

export type PickList = {
  codes?: string[]
  title: string
  note?: string
  groupId?: string
  fixed?: boolean
  done?: (id: string) => void
}
export function BulkWatchlistPicker({ pick, close }: { pick: PickList; close: () => void }) {
  const { data, commit, error } = useWatch()
  const [q, set] = useState(''),
    [index, move] = useState(0),
    [busy, wait] = useState(false),
    [msg, fail] = useState('')
  const [id] = useState(() => crypto.randomUUID())
  const [paste, text] = useState('')
  const [term, search] = useState('')
  const [matches, show] = useState<Security[]>([])
  const { point } = useScene()
  const name = q.trim()
  const groups = [...(data?.groups ?? [])].sort((a, b) => Number(b.id === pick.groupId) - Number(a.id === pick.groupId))
  const choices = [
    ...(!pick.fixed && !pick.groupId ? [{ id: '', name: '全部自选', codes: data?.codes ?? [] }] : []),
    ...groups,
  ]
  if (!pick.fixed && pick.groupId) choices.push({ id: '', name: '全部自选', codes: data?.codes ?? [] })
  const options = choices.filter((g) => g.name.toLowerCase().includes(name.toLowerCase()))
  if (name && !choices.some((g) => g.name.toLowerCase() === name.toLowerCase())) options.push({ id, name, codes: [] })
  const current = Math.min(index, options.length - 1)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.children[current]?.scrollIntoView({ block: 'nearest' })
  }, [current, q])
  useEffect(() => {
    let alive = true
    show([])
    if (!term.trim()) return
    const t = setTimeout(() => {
      void requestPage({ ...point, view: 'table', fields: 'code,name', q: term.trim(), offset: '0', limit: '12' }).then(
        (r) => {
          if (alive) {
            show(r.rows)
            fail(r.rows.length ? '' : '未找到证券')
          }
        },
        (e) => {
          if (alive) fail(e.message)
        },
      )
    }, 240)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [term, point.date, point.until])
  let codes = pick.codes ?? [],
    invalid = ''
  if (!pick.codes) {
    try {
      codes = parseCodes(paste)
    } catch (e) {
      invalid = (e as Error).message
    }
  }
  const target = options[current]
  async function add(g: typeof target) {
    if (!g || !codes.length || busy || invalid || !data) return
    wait(true)
    try {
      const creating = g.id === id
      const saved = await commit({
        op: creating ? 'create' : 'add',
        id: g.id,
        name: creating ? name : undefined,
        codes,
      })
      const after = g.id ? saved.groups.find((x) => x.id === g.id)!.codes : saved.codes
      const n = after.length - g.codes.length
      showToast(g.name + ' · 新增 ' + n + ' 只，已在名单 ' + (codes.length - n) + ' 只')
      pick.done?.(g.id)
      close()
    } catch (e) {
      fail((e as Error).message)
      wait(false)
    }
  }
  return (
    <ModalDialog
      open
      onOpenChange={() => !busy && close()}
      title={pick.title}
      description={pick.note || '可同时加入多个分组，重复加入会自动跳过。'}
      className="w-[min(94vw,410px)]"
      footer={
        <>
          <span className="mr-auto text-xs text-muted">{codes.length} 只证券</span>
          <button className="btn" disabled={busy} onClick={close}>
            取消
          </button>
          <button
            disabled={!target || !codes.length || busy || !!invalid || !data}
            className="btn btn-pri"
            onClick={() => add(target)}
          >
            {busy ? '保存中…' : target?.id === id ? '建组并加入' : '确认加入'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-2 text-xs">
        {!pick.codes && (
          <>
            <div className="list-input">
              <Search size={14} />
              <input
                aria-label="搜索添加证券"
                placeholder="搜索全市场 · 名称 / 代码 / 拼音"
                value={term}
                onChange={(e) => {
                  search(e.target.value)
                  fail('')
                }}
              />
            </div>
            {!!matches.length && (
              <div className="max-h-36 overflow-auto">
                {matches.map((row) => (
                  <button
                    key={row.code}
                    className="list-choice"
                    onClick={() => {
                      text((paste + ' ' + row.code).trim())
                      search('')
                      fail('')
                    }}
                  >
                    <Plus size={13} />
                    {row.name}
                    <span className="num text-muted">{row.code}</span>
                  </button>
                ))}
              </div>
            )}
            <textarea
              className="field min-h-16 resize-y p-2"
              aria-label="批量证券代码"
              placeholder="或粘贴多只代码，用空格、逗号或换行分隔"
              value={paste}
              onChange={(e) => {
                text(e.target.value)
                fail('')
              }}
            />
          </>
        )}
        <div className="list-input">
          <Folder size={14} />
          <input
            aria-label="目标分组"
            maxLength={40}
            placeholder="搜索分组，输入新名称可直接创建"
            value={q}
            onChange={(e) => {
              set(e.target.value)
              move(0)
              fail('')
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter') {
                e.preventDefault()
                void add(target)
              }
              if (options.length && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
                e.preventDefault()
                move((current + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
              }
            }}
          />
        </div>
        <div ref={list} className="max-h-56 overflow-auto">
          {options.map((g, i) => (
            <button className="list-choice" key={g.id} aria-pressed={current === i} onClick={() => move(i)}>
              {g.id === id ? <FolderPlus size={14} /> : g.id ? <Folder size={14} /> : <Star size={14} />}
              <span className="truncate">{g.id === id ? '新建「' + g.name + '」' : g.name}</span>
              <span className="num ml-auto text-muted">{g.id === id ? '新分组' : g.codes.length}</span>
              {current === i && <Check size={13} />}
            </button>
          ))}
        </div>
        <small className="text-faint">↑ ↓ 选择分组　Enter 确认加入　Esc 取消</small>
        {(invalid || msg || error) && (
          <span role="alert" className="text-warn">
            {invalid || msg || error}
          </span>
        )}
      </div>
    </ModalDialog>
  )
}
