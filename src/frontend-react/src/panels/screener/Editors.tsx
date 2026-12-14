import { useState } from 'react'
import { ArrowDown, ArrowUp, Check, X } from 'lucide-react'
import { ModalDialog } from '../../ui/Dialog'
import { get, iso } from '../../core/backend'
import { useFeed } from '../../core/feed'
import { useScene } from '../../core/projection'
import { useStore } from '../../core/store'
import { app, panelSector, type PanelInstance } from '../../core/appState'
import { FeedGate } from '../../canvas/PanelStates'
import { categories, column, type Settings, parseCodes, presets, scopes, type Field, type Scope } from './model'

type Edit<T> = { close: () => void; apply: (value: T) => void }
const choice =
  'rounded-ctl border border-line px-2.5 py-1.5 text-xs hover:bg-hover aria-pressed:border-accent/40 aria-pressed:bg-accent/10 aria-pressed:text-accent'

export function FieldEditor({
  settings,
  visible,
  close,
  apply,
}: Edit<Field[]> & { settings: Settings; visible: Field[] }) {
  const [selected, set] = useState(visible)
  const [query, find] = useState('')
  const remove = (field: Field) => set(selected.filter((f) => f !== field))
  function move(index: number, by: number) {
    const next = [...selected]
    next.splice(index + by, 0, ...next.splice(index, 1))
    set(next)
  }
  return (
    <ModalDialog
      open
      onOpenChange={close}
      title="配置显示字段"
      description="代码和名称始终固定在左侧。其余字段按右侧顺序显示。"
      className="w-[min(94vw,810px)]"
      footer={
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button className="btn btn-pri" onClick={() => apply(selected)}>
            应用字段
          </button>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap gap-1.5">
        {Object.entries(presets).map(([name, preset]) => (
          <button
            key={name}
            className={choice}
            aria-pressed={selected.join() === preset.join()}
            onClick={() => set(preset)}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="grid gap-5 text-xs sm:grid-cols-[minmax(0,1fr)_210px]">
        <div className="max-h-[50vh] space-y-3 overflow-auto">
          <input
            className="field sticky top-0 z-10 w-full px-2 py-1.5"
            aria-label="搜索字段"
            placeholder="搜索字段名或标识"
            value={query}
            onChange={(e) => find(e.target.value)}
          />
          {Object.entries({
            ...categories,
            ...(settings.formulas?.length ? { 公式: settings.formulas.map((x) => x.id) as Field[] } : {}),
          }).map(([group, items]) => {
            const matched = items.filter((f) =>
              (group + column(f, settings)[0] + f).toLowerCase().includes(query.trim().toLowerCase()),
            )
            return !matched.length ? null : (
              <div key={group}>
                <h4 className="mb-1 text-[11px] font-medium text-muted">{group}</h4>
                <div className="grid grid-cols-3 gap-x-1 md:grid-cols-4">
                  {matched.map((f) => {
                    const fixed = f === 'name' || f === 'code'
                    return (
                      <label className="flex items-center gap-1.5 rounded-ctl py-1.5 hover:bg-hover" key={f}>
                        <input
                          className="accent-accent"
                          type="checkbox"
                          disabled={fixed}
                          checked={fixed || selected.includes(f)}
                          onChange={(e) => (e.target.checked ? set([...selected, f]) : remove(f))}
                        />
                        {column(f, settings)[0]}
                      </label>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
        <div className="rounded-panel bg-tile p-2">
          <div className="flex justify-between px-1 py-1 text-muted">
            <span>显示顺序 · {selected.length} 项</span>
            <button className="text-link" onClick={() => set([])}>
              清空可选列
            </button>
          </div>
          <ol className="max-h-[min(45vh,390px)] overflow-auto">
            {selected.map((f, i) => (
              <li key={f} className="flex items-center gap-0.5 border-b border-row-line py-0.5">
                <span className="num w-5 text-center text-faint">{i + 1}</span>
                <span className="flex-1">{column(f, settings)[0]}</span>
                <button
                  className="ib disabled:opacity-25"
                  disabled={!i}
                  aria-label={'上移' + column(f, settings)[0]}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  className="ib disabled:opacity-25"
                  disabled={i === selected.length - 1}
                  aria-label={'下移' + column(f, settings)[0]}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={13} />
                </button>
                <button className="ib" aria-label={'移除' + column(f, settings)[0]} onClick={() => remove(f)}>
                  <X size={13} />
                </button>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </ModalDialog>
  )
}

export function CodeEditor({ scope, close, apply }: Edit<Scope> & { scope: Scope }) {
  const [text, set] = useState(scope.codes?.join(', ') ?? '')
  const [error, fail] = useState('')
  function save() {
    try {
      apply({ kind: 'codes', codes: parseCodes(text) })
    } catch (e) {
      fail((e as Error).message)
    }
  }
  return (
    <ModalDialog
      open
      onOpenChange={close}
      title="指定证券代码"
      description="可粘贴六位代码或完整代码，用逗号、空格或换行分隔。留空时范围为空。"
      className="w-[min(94vw,490px)]"
      footer={
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button className="btn btn-pri" onClick={save}>
            应用范围
          </button>
        </>
      }
    >
      <textarea
        className="field num min-h-32 w-full py-2"
        aria-label="证券代码集合"
        placeholder="300750.SZ, 000001.SZ"
        value={text}
        onChange={(e) => {
          set(e.target.value)
          fail('')
        }}
      />
      {error && (
        <p role="alert" className="text-xs text-warn">
          {error}
        </p>
      )}
    </ModalDialog>
  )
}

export function BoardEditor({
  group,
  panel,
  close,
  apply,
}: Edit<Scope> & { group: 'industry' | 'concept'; panel: PanelInstance }) {
  const { snapshot, point } = useScene()
  const anchor = point.until || point.asof ? snapshot.data?.previous : point.date
  const sector = useStore(app, (s) => panelSector(panel, s))
  const [filter, set] = useState('')
  // Read just the existing board directory at the membership date. No constituent aggregates.
  const boards = useFeed(
    anchor ? 'web:sectors:' + anchor + ':' + group : null,
    async () => ({ data: await get<{ rows: { code: string; name: string }[] }>('sectors', { date: anchor, group }) }),
    () => 0,
  )
  return (
    <ModalDialog
      open
      onOpenChange={close}
      title={'选择' + scopes[group]}
      description={anchor ? iso(anchor) + ' 成分名单 · 可按名称或板块代码查找' : '等候观察时点'}
      className="w-[min(94vw,510px)]"
    >
      <input
        className="field mb-2 w-full"
        aria-label="查找板块"
        placeholder="板块名称 / BK 代码"
        value={filter}
        onChange={(e) => set(e.target.value)}
      />
      <FeedGate feed={boards} loading="正在读取板块目录…">
        {(data) => {
          const items = data.rows.filter((r) => (r.name + r.code).toUpperCase().includes(filter.trim().toUpperCase()))
          const linked = items.find((r) => r.code === sector?.bk + '.DC')
          if (linked) items.unshift(...items.splice(items.indexOf(linked), 1))
          return (
            <div className="grid max-h-[48vh] grid-cols-2 gap-1 overflow-auto text-xs">
              {!items.length && <p className="p-2 text-faint">未找到板块</p>}
              {items.map((r) => (
                <button
                  key={r.code}
                  className="flex items-center gap-1 rounded-ctl px-2 py-2 text-left hover:bg-tile"
                  onClick={() => apply({ kind: group, board: r.code, name: r.name })}
                >
                  <span className="flex-1 truncate">{r.name}</span>
                  {r === linked && <Check size={13} aria-label="联动板块" className="text-accent" />}
                  <span className="num text-faint">{r.code.replace('.DC', '')}</span>
                </button>
              ))}
            </div>
          )
        }}
      </FeedGate>
    </ModalDialog>
  )
}
