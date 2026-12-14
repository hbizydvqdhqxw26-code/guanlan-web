import { Conditions } from './Conditions'
import { useEffect, useState, type ReactNode } from 'react'
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Columns3, SlidersHorizontal, ChevronUp, Search, X } from 'lucide-react'
import { SelectMenu } from '../../ui/SelectMenu'
import type { PanelInstance } from '../../core/appState'
import { BoardEditor, CodeEditor, FieldEditor } from './Editors'
import { fields, column, scopes, presets, type Field, type Scope, type Settings } from './model'

const groups = Object.keys(presets).map((value) => ({ value, label: value }))
type Editor = 'industry' | 'concept' | 'codes' | 'fields'

export function Toolbar({
  panel,
  asof,
  previewCode,
  watch,
  groups: watchGroups,
  actions,
  active,
  pick,
  settings: s,
  update,
}: {
  panel: PanelInstance
  watch?: string[]
  groups: { name: string; id: string }[]
  actions: ReactNode
  asof?: string
  previewCode?: string
  active: Field | null
  pick: (field: Field | null) => void
  settings: Settings
  update: (patch: Partial<Settings>) => void
}) {
  const sortOptions = [...(s.formulas ?? []).map((f) => f.id), ...fields].map((value) => ({
    value,
    label: column(value, s)[0],
  }))
  const [editor, edit] = useState<Editor | null>(null)
  const [text, set] = useState(s.q)
  useEffect(() => set(s.q), [s.q])
  const close = () => edit(null)
  function apply(patch: Partial<Settings>) {
    update(patch)
    close()
  }
  const preset = groups.find((x) => presets[x.value].join() === s.visible.join())
  const options = (Object.keys(scopes) as Scope['kind'][])
    .filter((x) => x !== 'group')
    .map((value) => ({
      value: String(value),
      label: scopes[value],
      badge: ['concept', 'industry', 'codes'].includes(value) ? '…' : undefined,
    }))
  for (const g of watchGroups) options.push({ value: 'group:' + g.id, label: g.name, badge: '分组' })
  const direction = s.order === 'desc' ? '降序' : '升序'
  const Icon = s.order === 'desc' ? ArrowDownWideNarrow : ArrowUpNarrowWide
  const scope = (value: Scope) => apply({ scope: value })
  const detail = s.scope.kind === 'codes' ? (s.scope.codes?.length ?? 0) + ' 只' : s.scope.name
  return (
    <>
      <div className="screen-tools">
        <div className="screen-pair screen-scope">
          <SelectMenu
            ariaLabel="证券范围"
            variant="outline"
            options={options}
            className="max-w-36"
            placeholder="分组不存在"
            value={s.scope.kind === 'group' ? 'group:' + s.scope.groupId : s.scope.kind}
            onChange={(kind) =>
              kind === 'industry' || kind === 'concept' || kind === 'codes'
                ? edit(kind)
                : kind.startsWith('group:')
                  ? scope({ kind: 'group', groupId: kind.slice(6) })
                  : scope({ kind: kind as Scope['kind'] })
            }
          />
          {detail && (
            <button
              className="max-w-28 truncate rounded-ctl bg-accent/10 px-2 py-1 text-accent"
              title="编辑范围"
              onClick={() => edit(s.scope.kind as 'industry' | 'concept' | 'codes')}
            >
              {detail}
            </button>
          )}
          <form
            className="screen-search"
            onSubmit={(e) => {
              e.preventDefault()
              set(text.trim())
              if (text.trim() !== s.q) update({ q: text.trim() })
            }}
          >
            <button title="搜索" aria-label="搜索证券">
              <Search size={13} />
            </button>
            <input
              aria-label="筛选证券"
              value={text}
              placeholder="名称 / 代码 / 拼音"
              onChange={(e) => set(e.target.value)}
            />
            {(s.q || text) && (
              <button
                type="button"
                aria-label="清除搜索"
                onClick={() => {
                  set('')
                  if (s.q) update({ q: '' })
                }}
              >
                <X size={12} />
              </button>
            )}
          </form>
        </div>
        <button
          className="screen-add"
          aria-expanded={!!active}
          aria-label={active ? '收起条件' : '添加条件'}
          onClick={() => pick(active ? null : 'amount')}
        >
          {active ? <ChevronUp size={13} /> : <SlidersHorizontal size={13} />}
          <span>{active ? '收起条件' : '添加条件'}</span>
        </button>
        <div className="screen-pair">
          <SelectMenu
            ariaLabel="快速列配置"
            value={preset?.value ?? ''}
            options={groups}
            placeholder="自定义列"
            onChange={(key) => update({ visible: presets[key] })}
          />
          <button
            className="screen-tool"
            aria-label="配置字段"
            title="选择字段与调整顺序"
            onClick={() => edit('fields')}
          >
            <Columns3 size={14} />
            <span>字段</span>
          </button>
        </div>
        <div className="screen-pair">
          <SelectMenu
            ariaLabel="筛选排序字段"
            variant="outline"
            value={s.sort}
            options={sortOptions}
            onChange={(sort) => update({ sort })}
          />
          <button
            className="screen-tool"
            aria-label={'排序方向 · ' + direction}
            title={'当前' + direction + '，点击切换'}
            onClick={() => update({ order: s.order === 'desc' ? 'asc' : 'desc' })}
          >
            <Icon size={14} />
            <span>{direction}</span>
          </button>
        </div>
        {actions}
      </div>
      {s.q && text !== s.q && <span className="truncate px-3 text-xs text-muted">当前搜索 · {s.q}</span>}
      <Conditions
        previewCode={previewCode}
        settings={s}
        active={active}
        pick={pick}
        watch={watch}
        asof={asof}
        patch={update}
      />
      {editor === 'fields' && (
        <FieldEditor settings={s} visible={s.visible} apply={(visible) => apply({ visible })} close={close} />
      )}
      {editor === 'codes' && <CodeEditor scope={s.scope} close={close} apply={scope} />}
      {(editor === 'concept' || editor === 'industry') && (
        <BoardEditor group={editor} panel={panel} close={close} apply={scope} />
      )}
    </>
  )
}
