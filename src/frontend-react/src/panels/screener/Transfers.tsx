import { useState } from 'react'
import {
  Bookmark,
  BookmarkPlus,
  CheckSquare,
  ChevronDown,
  Copy,
  Filter,
  FolderPlus,
  Pencil,
  Save,
  Trash2,
} from 'lucide-react'
import { type WatchSpec, useWatch } from '../../core/desk'
import { showToast } from '../../core/toast'
import { Actions, BulkWatchlistPicker, EditDialog, type Edit, type PickList } from '../watchlist/Actions'
import { type Result } from './query'
import { filterArgs, defaults, pageSize, type Settings } from './model'

export type Source = { kind: 'plan' | 'board'; id: string }

type Props = {
  settings: Settings
  shown: Result | null
  selected: Set<string>
  clear: () => void
  source?: Source
  replace: (s: Settings, source?: Source) => void
}

export function Transfers({ settings, shown, selected, clear, source, replace }: Props) {
  const { data, error } = useWatch()
  const [edit, set] = useState<Edit>()
  const [pick, choose] = useState<PickList>()
  const [busy, wait] = useState(false)
  const plans = data?.plans ?? []
  const plan = source?.kind === 'plan' ? plans.find((p) => p.id === source.id) : undefined
  const board = source?.kind === 'board' ? data?.boards.find((p) => p.id === source.id) : undefined
  const name = plan?.name || board?.name
  const count = shown?.count ?? 0
  const n = selected.size
  const allowed = !['codes', 'watch'].includes(settings.scope.kind)
  function save(kind: Source['kind'], old?: WatchSpec) {
    const title = kind === 'plan' ? (old ? '保存方案' : '另存为方案') : old ? '更新动态板块' : '保存为动态板块'
    const { scope, rules, formulas, visible, sort, order, q } = settings
    const wire = filterArgs(settings, undefined, true)
    const screen = { scope, rules, formulas, visible, sort, order, q, page: 0, where: wire.where ? JSON.parse(wire.where) : undefined }
    set({
      title,
      note:
        kind === 'plan'
          ? '保存范围、条件、公式、列和排序。打开时使用工作台当前时点。'
          : '服务端跟随行情更新，关闭浏览器后继续计算。保存时固定当前指标定义。',
      change: { kind, op: old ? 'save' : 'create', screen, id: old?.id, name: old?.name ?? name },
      done: (id, saved) => replace({ ...screen, definition: saved?.[kind === "plan" ? "plans" : "boards"].find(x=>x.id===id)?.revision }, { kind, id }),
    })
  }
  async function archivePage(slice = false) {
    if (!shown?.pageId || busy) return
    wait(true)
    const { date, fields, rows, observation, pageId } = shown
    try {
      const suffix = slice ? '&offset=' + settings.page * pageSize + '&limit=' + pageSize : ''
      const res = await fetch('/api/archive?id=' + encodeURIComponent(pageId) + suffix, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Guanlan': 'archive' },
        body: JSON.stringify({ date, fields, rows, observation }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || res.statusText)
      showToast(
        (slice ? '已保存本页 ' : '已保存全部命中 ') + data.count + ' 只，可在「观察归档」查看 ' + data.id.slice(0, 8),
      )
    } catch (err) {
      showToast('保存失败 · ' + (err as Error).message)
    } finally {
      wait(false)
    }
  }
  function transfer(all: boolean, scope: boolean) {
    if (!shown || busy) return
    const note =
      shown.date +
      ' ' +
      (shown.asOf ?? shown.cutoff) +
      ' · ' +
      (all ? '确定命中 ' + count : '勾选 ' + n) +
      ' 只 · 未知 ' +
      shown.unknown +
      ' 只未纳入'
    const codes = all ? shown.rows.map((r) => r.code) : [...selected]
    if (!codes.length) return
    if (scope) {
      replace({ ...defaults, scope: { kind: 'codes', codes } })
      showToast('下一轮沿用 ' + codes.length + ' 只证券，按当前行情重新筛选')
    } else choose({ codes, title: all ? '全部命中存入固定分组' : '勾选证券加入分组', fixed: true, note })
  }
  return (
    <div className="screen-pair list-transfers">
      <Actions
        label="筛选方案"
        icon={
          <>
            <Bookmark size={14} />
            <span className="max-w-24 truncate">{name ?? (source ? '来源已删除' : '方案')}</span>
            <ChevronDown size={11} />
          </>
        }
      >
        <button disabled={!data} onClick={() => save('plan', plan)}>
          <Save />
          {plan ? '保存方案 · ' + plan.name : '保存当前方案'}
        </button>
        {plan && (
          <button onClick={() => save('plan')}>
            <Copy />
            另存为方案
          </button>
        )}
        {board && (
          <button disabled={!allowed} onClick={() => save('board', board)}>
            <Save />
            更新动态板块 · {board.name}
          </button>
        )}
        <button disabled={!data || !allowed} onClick={() => save('board')}>
          <BookmarkPlus />
          {board ? '另存为动态板块' : '保存为动态板块'}
        </button>
        {!allowed && <small>请先将代码或全部自选转为固定分组，再以该组为范围。</small>}
        <small>打开方案 · {plans.length}</small>
        {plans.map((p) => (
          <div key={p.id} className="flex items-center">
            <button className="min-w-0 flex-1" onClick={() => replace({ ...p.screen, definition:p.revision }, { kind: 'plan', id: p.id })}>
              <span className="truncate">{p.name}</span>
            </button>
            <button
              aria-label={'改名' + p.name}
              onClick={() =>
                set({
                  title: '方案改名',
                  note: '只修改名称。',
                  change: { op: 'rename', kind: 'plan', id: p.id, name: p.name },
                })
              }
            >
              <Pencil />
            </button>
            <button
              aria-label={'删除' + p.name}
              onClick={() =>
                set({
                  title: '删除方案',
                  note: '保留自选、独立动态板块和当前草稿。',
                  change: { op: 'delete', kind: 'plan', id: p.id, name: p.name },
                  done: () => {
                    if (plan?.id === p.id) replace(settings)
                  },
                })
              }
            >
              <Trash2 />
            </button>
          </div>
        ))}
        {error && <small>{error}</small>}
      </Actions>
      <Actions
        label="处理筛选结果"
        icon={
          <>
            <CheckSquare size={14} />
            {busy ? '核对中…' : n ? '已选 ' + n : <span>结果</span>}
            <ChevronDown size={11} />
          </>
        }
      >
        <small>{shown ? '确定命中 ' + count + ' · 未知 ' + shown.unknown + ' 只不纳入' : '等待有效结果'}</small>
        <button disabled={!shown?.pageId || !!shown.error || busy} onClick={() => archivePage()}>
          <Save />
          保存全部命中研究截面 · {shown?.rows.length ?? 0} 只
        </button>
        {count > pageSize && (
          <button disabled={!shown?.pageId || busy} onClick={() => archivePage(true)}>
            <Save />
            保存本页研究截面 · 第 {settings.page + 1} 页
          </button>
        )}
        <button disabled={!count || busy} onClick={() => transfer(true, false)}>
          <FolderPlus />
          全部命中存入分组 · {count}
        </button>
        <button disabled={!count || busy} onClick={() => transfer(true, true)}>
          <Filter />
          用全部命中继续筛选
        </button>
        <small>已勾选 {n} 只 · 跨页保留</small>
        <button disabled={!shown || !n || busy} onClick={() => transfer(false, false)}>
          <FolderPlus />
          勾选证券加入分组
        </button>
        <button disabled={!shown || !n || busy} onClick={() => transfer(false, true)}>
          <Filter />
          用勾选证券继续筛选
        </button>
        {!!n && <button onClick={clear}>取消全部勾选</button>}
      </Actions>
      {edit && <EditDialog edit={edit} close={() => set(undefined)} />}
      {pick && <BulkWatchlistPicker pick={pick} close={() => choose(undefined)} />}
    </div>
  )
}
