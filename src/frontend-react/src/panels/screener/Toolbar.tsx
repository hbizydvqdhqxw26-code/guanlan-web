import { useState } from 'react'
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Columns3, Plus, Search, X } from 'lucide-react'
import { SelectMenu } from '../../ui/SelectMenu'
import type { PanelInstance } from '../../core/appState'
import { BoardEditor, CodeEditor, FieldEditor, RuleEditor } from './Editors'
import { fields, columns, scopes, presets, ruleLabel, type Field, type Scope, type Settings } from './model'

const sortOptions = fields.map((value) => ({ value, label: columns[value][0] }))
const groups = Object.keys(presets).map((value) => ({ value, label: value }))
type Editor = 'industry' | 'concept' | 'codes' | 'fields' | { field?: Field }

export function Toolbar({
  panel,
  settings: s,
  update,
}: {
  panel: PanelInstance
  settings: Settings
  update: (patch: Partial<Settings>) => void
}) {
  const [editor, edit] = useState<Editor | null>(null)
  const [text, set] = useState(s.q)
  const close = () => edit(null)
  function apply(patch: Partial<Settings>) {
    update(patch)
    close()
  }
  const preset = groups.find((x) => presets[x.value].join() === s.visible.join())
  const options = (Object.keys(scopes) as Scope['kind'][]).map((value) => ({
    value,
    label: scopes[value],
    badge: ['concept', 'industry', 'codes'].includes(value) ? '…' : undefined,
  }))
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
            value={s.scope.kind}
            onChange={(kind) =>
              kind === 'industry' || kind === 'concept' || kind === 'codes' ? edit(kind) : scope({ kind })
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
        <button className="screen-add" aria-label="添加条件" onClick={() => edit({})}>
          <Plus size={13} />
          <span>添加条件</span>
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
      </div>
      {(s.rules.length > 0 || (s.q && text !== s.q)) && (
        <div className="screen-rules">
          {s.rules.map((r) => (
            <span className="screen-chip" key={r.field}>
              <button className="pl-2 hover:text-accent" title="编辑条件" onClick={() => edit({ field: r.field })}>
                {ruleLabel(r)}
              </button>
              <button
                className="px-1.5 text-faint hover:text-fg"
                aria-label={'删除' + columns[r.field][0] + '条件'}
                onClick={() => update({ rules: s.rules.filter((x) => x !== r) })}
              >
                <X size={12} />
              </button>
            </span>
          ))}
          {!!s.rules.length && (
            <button className="shrink-0 px-1 py-1 text-muted hover:text-fg" onClick={() => update({ rules: [] })}>
              清空条件
            </button>
          )}
          {s.q && text !== s.q && <span className="truncate text-muted">当前搜索 · {s.q}</span>}
        </div>
      )}
      {editor === 'fields' && <FieldEditor visible={s.visible} apply={(visible) => apply({ visible })} close={close} />}
      {editor === 'codes' && <CodeEditor scope={s.scope} close={close} apply={scope} />}
      {(editor === 'concept' || editor === 'industry') && (
        <BoardEditor group={editor} panel={panel} close={close} apply={scope} />
      )}
      {editor && typeof editor === 'object' && (
        <RuleEditor field={editor.field} rules={s.rules} close={close} apply={(rules) => apply({ rules })} />
      )}
    </>
  )
}
