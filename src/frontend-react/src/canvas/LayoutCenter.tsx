import {useEffect, useRef, useState} from 'react'
import {X} from 'lucide-react'
import {app, type LayoutDef} from '../core/appState'
import {execute, undo} from '../core/commands'
import {canEditLayout} from '../core/mode'
import {getPanelDef} from '../core/panels'
import {previewBlocks} from './preview'
import {createStore, useStore} from '../core/store'
import {showToast} from '../core/toast'
import {GRID_TEMPLATES, type GridTemplate} from '../commands/canvas'

// 布局中心（卡 1 第 9–12 行，照复盘版 Workbench.vue:255-271、:989-1023）：
// 「预制布局」17 个预制布局缩略图（按数量分组；几何只服务预制布局本身，R-WB-114/115：与 canvas.addPanel 不再同源）+「自定义布局」各套布局的缩略图卡片，底部一排按钮。
// 套用预制布局走 canvas.applyTemplate：编辑态重排当前布局（多出的组件移除并提示）；
// 看盘态新建一套布局、当前布局不动（开发期全程编辑态，命令里两条路都留着）。
// 打开期间挂一次编辑事务（edit.begin），「取消编辑」整份回滚，「保存并应用 / 关闭」提交——
// 不另起一套状态，沿用 WB-030 的快照。

export const layoutCenter = createStore<{open: boolean; tab: 'prefab' | 'custom'}>({open: false, tab: 'custom'})

export function openLayoutCenter(tab: 'prefab' | 'custom' = 'custom'): void {
  layoutCenter.set({open: true, tab})
}

export function closeLayoutCenter(): void {
  layoutCenter.set(s => (s.open ? {...s, open: false} : s))
}

const COLS = 12
const ROWS = 24

function fmtTime(iso?: string): string {
  if (!iso) return '未保存'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '未保存' : d.toLocaleString('zh-CN', {hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'})
}

/** 一块预览里的组件名：有组件取组件标题，空白容器为 null（由 previewBlocks 落到「空白」）。 */
function nameOf(type: string | null | undefined): string | null {
  return type ? getPanelDef(type)?.title ?? '空白' : null
}

/** 预制布局缩略图（R-WB-025）：每格画成带边框的小块、相邻格之间留 1.5px 缝，
 *  结构、比例和格数一眼能数出来——之前整片灰块，界线和格数都看不见。
 *  预制布局只表示空结构（R-WB-042 第 3 条），不画组件名与占比。 */
function TemplateThumb({tpl}: {tpl: GridTemplate}) {
  return (
    <span aria-hidden="true" className="relative block h-[58px] w-full rounded-[4px] border border-line-soft bg-float">
      {tpl.cells.map(([x, y, w, h], i) => (
        <i
          key={i}
          className="absolute rounded-[2px] border border-line-soft bg-line"
          style={{
            left: `calc(${(x / COLS) * 100}% + 1.5px)`,
            top: `calc(${(y / ROWS) * 100}% + 1.5px)`,
            width: `calc(${(w / COLS) * 100}% - 3px)`,
            height: `calc(${(h / ROWS) * 100}% - 3px)`,
          }}
        />
      ))}
    </span>
  )
}

/** 按窗口数分组、升序（R-WB-025 / R-WB-041）：1–9 窗口各一段，同组内按结构排，第一项是该数量的默认结构。
 *  现有模板作为替代保留；5/7 段是 R-WB-041 新增的默认结构。 */
const WINDOW_ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9]

/** 布局预览（R-WB-042）：按真实 x/y/w/h 画块，块内只写组件名（R-WB-149 第 2 条：占比不再画在块里）——
 *  身份靠名称与位置表达，不用组件分类色填充（`复盘` 红、`行情` 蓝与涨跌色/强调色太近，见卡内 design-20261109.md）。
 *  不写名字时只画块（`previewBlocks` 的 showName）；每一块的 title 仍是「名称 · W%×H%」，悬停可读全。
 *  布局卡片共用这一个组件、同一份 `layout.items`（不另存几何）；
 *  16:9 比例；`grid` 时画 12×24 网格底（8.3333% / 4.1667%，复盘版 `.wb-minimap-map` 同参数）。 */
function LayoutPreview({layout}: {layout: LayoutDef}) {
  const panels = useStore(app, s => s.panels)
  const blocks = previewBlocks(layout.items, id => nameOf(panels[id]?.type))
  // 画布可以比 24 行长（R-WB-168）：缩略图按这套布局自己的行数缩放，别让低处的块掉出框外
  const rows = Math.max(ROWS, ...layout.items.map(it => it.y + it.h))
  return (
    <span className="relative block aspect-[16/9] w-full overflow-hidden rounded-[4px] border border-inner bg-bg">
      {blocks.map(b => (
        <i
          key={b.i}
          title={b.title}
          className={`absolute flex flex-col justify-center gap-px overflow-hidden rounded-[2px] border px-[2px] py-px text-[10px] leading-[1.1] not-italic ${
            b.blank ? 'border-dashed border-preview-blank text-faint' : 'border-preview-block bg-panel text-fg'
          }`}
          style={{
            left: `calc(${(b.x / COLS) * 100}% + 0.75px)`,
            top: `calc(${(b.y / rows) * 100}% + 0.75px)`,
            width: `calc(${(b.w / COLS) * 100}% - 1.5px)`,
            height: `calc(${(b.h / rows) * 100}% - 1.5px)`,
          }}
        >
          {b.showName && <span className="truncate">{b.name}</span>}
        </i>
      ))}
      {layout.items.length === 0 && <span className="absolute inset-0 grid place-items-center text-[11px] text-faint">空白画布</span>}
    </span>
  )
}

export function LayoutCenter() {
  const st = useStore(layoutCenter, s => s)
  const layouts = useStore(app, s => s.layouts)
  const activeId = useStore(app, s => s.activeLayout)
  const [saveAs, setSaveAs] = useState<string | null>(null)
  const token = useRef<string | null>(null)

  // 打开期间挂一次编辑事务：取消编辑整份回滚，保存并应用 / 关闭时提交（卡 1：不另起状态）
  useEffect(() => {
    if (!st.open) return
    let alive = true
    void execute<{token: string}>('edit.begin', {label: '布局中心'}).then(r => {
      if (alive && r.ok) token.current = r.result.token
    })
    return () => {
      alive = false
      const t = token.current
      token.current = null
      if (t) void execute('edit.commit', {token: t})
    }
  }, [st.open])

  useEffect(() => {
    if (!st.open) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); finish('commit') } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.open])

  if (!st.open) return null

  const active = layouts.find(l => l.id === activeId)
  const editing = canEditLayout()

  function finish(kind: 'commit' | 'abort') {
    const t = token.current
    token.current = null
    if (t) void execute(kind === 'commit' ? 'edit.commit' : 'edit.abort', {token: t})
    closeLayoutCenter()
    setSaveAs(null)
  }

  const apply = async (tpl: GridTemplate) => {
    // 成功与「多出的组件已移除」由命令自己提示（人和模型同一份），这里只负责发命令
    await execute('canvas.applyTemplate', {key: tpl.key})
  }

  const switchTo = (id: string) => { void execute('layout.switch', {layout: id}) }

  const removeLayout = async (id: string) => {
    const r = await execute('layout.remove', {id})
    if (!r.ok) { showToast(r.error, {tone: 'error'}); return }
    showToast('已删除布局', {action: {label: '撤销', run: () => { void undo(r.seq) }}})
  }

  const doSaveAs = () => {
    if (!active) return
    const title = saveAs?.trim()
    if (!title) return
    void execute('layout.duplicate', {id: active.id, title})
    setSaveAs(null)
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/20" onPointerDown={e => { if (e.target === e.currentTarget) finish('commit') }}>
      <div role="dialog" aria-label="布局中心" className="anim-float flex max-h-[82vh] w-[760px] max-w-[94vw] flex-col rounded-panel border border-line bg-float shadow-float">
        <header className="flex flex-none items-center justify-between border-b border-inner px-4 py-2.5">
          <h2 className="text-[13px] font-semibold">布局中心</h2>
          <button type="button" className="ib" aria-label="关闭布局中心" title="关闭" onClick={() => finish('commit')}><X size={15} /></button>
        </header>

        <div className="flex flex-none items-center gap-1 px-4 pt-2.5">
          <div className="seg" role="tablist" aria-label="布局中心">
            <button type="button" role="tab" aria-selected={st.tab === 'prefab'} onClick={() => layoutCenter.set({open: true, tab: 'prefab'})}>预制布局</button>
            <button type="button" role="tab" aria-selected={st.tab === 'custom'} onClick={() => layoutCenter.set({open: true, tab: 'custom'})}>自定义布局</button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {st.tab === 'prefab' ? (
            <>
              <p className="pb-2 text-[12px] text-muted">
                {editing ? '套用模板会按新结构重排当前布局里的组件，点「取消编辑」可恢复。' : '选择模板会新建一套布局，当前布局原样保留；现有组件按顺序带入。'}
              </p>
              {WINDOW_ORDER.map(n => {
                const group = GRID_TEMPLATES.filter(t => t.cells.length === n)
                if (!group.length) return null
                return (
                  <section key={n} className="pb-2">
                    <p className="pb-1.5 text-[11px] text-faint">{n} 个窗口</p>
                    <div className="grid grid-cols-5 gap-2">
                      {group.map(tpl => (
                        <button key={tpl.key} type="button" data-tpl={tpl.key} onClick={() => void apply(tpl)} className="flex flex-col gap-1 rounded-ctl border border-transparent p-1 text-left hover:border-line hover:bg-bg">
                          <TemplateThumb tpl={tpl} />
                          <span className="truncate text-[11.5px]">{tpl.title}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                )
              })}
            </>
          ) : (
            <>
              <p className="mb-2 px-0.5 text-[11.5px] leading-[1.5] text-faint">点卡片切换布局 · 双击页签改名 · 拖动页签换位 · × 删除布局</p>
              <div className="grid grid-cols-4 gap-2">
                {layouts.map(l => (
                  <div
                    key={l.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={l.id === activeId}
                    data-layout={l.id}
                    onClick={() => switchTo(l.id)}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') switchTo(l.id) }}
                    className={`relative flex cursor-pointer flex-col gap-1 rounded-ctl border p-1.5 text-left hover:bg-bg ${l.id === activeId ? 'border-link' : 'border-transparent hover:border-line'}`}
                  >
                    {layouts.length > 1 && (
                      <button
                        type="button"
                        aria-label={`删除布局：${l.title}`}
                        title="删除该布局"
                        onClick={e => { e.stopPropagation(); void removeLayout(l.id) }}
                        className="absolute top-0.5 right-0.5 z-10 grid size-[18px] place-items-center rounded-full text-faint hover:bg-hover hover:text-fg"
                      >×</button>
                    )}
                    <LayoutPreview layout={l} />
                    <div className="flex items-center gap-1 text-[12px]">
                      <span className="min-w-0 flex-1 truncate font-medium">{l.title}</span>
                      {l.id === activeId && <em className="flex-none rounded-full bg-link-bg px-1.5 text-[10px] not-italic text-link">当前</em>}
                    </div>
                    <div className="text-[11px] text-faint">{l.items.length} 个容器 · {fmtTime(l.savedAt)}</div>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => { void execute('layout.new', {}); finish('commit') }}
                  className="flex min-h-[92px] flex-col items-center justify-center gap-1 rounded-ctl border border-dashed border-field-line text-[12px] text-muted hover:bg-bg"
                >
                  <span className="text-[16px] leading-none">＋</span>
                  <span>新建自定义布局</span>
                </button>
                <button
                  type="button"
                  onClick={() => { void execute('board.openIntraday', {}); finish('commit') }}
                  title="指标带（今天 vs 昨日同刻）、量与价、钱去哪了、异常流、分时、板块成分股一页铺开；已有就切过去"
                  className="flex min-h-[92px] flex-col items-center justify-center gap-1 rounded-ctl border border-dashed border-field-line text-[12px] text-muted hover:bg-bg"
                >
                  <span className="text-[16px] leading-none">◎</span>
                  <span>盘中盯盘看板</span>
                </button>
              </div>
            </>
          )}
        </div>

        <footer className="flex flex-none items-center gap-2 border-t border-inner px-4 py-2.5">
          {saveAs !== null ? (
            <form
              className="flex flex-1 items-center gap-2"
              onSubmit={e => { e.preventDefault(); doSaveAs() }}
            >
              <input
                autoFocus
                value={saveAs}
                onChange={e => setSaveAs(e.target.value)}
                onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setSaveAs(null) } }}
                placeholder="新布局名称"
                className="h-[28px] min-w-0 flex-1 rounded-ctl border border-field-line bg-bg px-2 text-[12px]"
              />
              <button type="submit" className="btn" disabled={!saveAs.trim()}>确定</button>
              <button type="button" className="btn" onClick={() => setSaveAs(null)}>取消</button>
            </form>
          ) : (
            <>
              {editing && (
                <button type="button" className="btn" onClick={() => finish('abort')} title="回到打开布局中心之前">取消编辑</button>
              )}
              <span className="flex-1" />
              <button type="button" className="btn" onClick={() => finish('commit')}>关闭</button>
              <button type="button" className="btn" onClick={() => setSaveAs(active ? `${active.title} 模板` : '新布局')}>{editing ? '保存模板…' : '另存为…'}</button>
              {editing ? (
                <button type="button" className="btn btn-pri" onClick={() => finish('commit')}>保存并应用</button>
              ) : (
                <button type="button" className="btn btn-pri" onClick={() => finish('commit')}>编辑当前布局</button>
              )}
            </>
          )}
        </footer>
      </div>
    </div>
  )
}
