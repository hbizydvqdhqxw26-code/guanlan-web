import { useEffect, useRef, useState } from 'react'
import { useDesk } from '../core/desk'
import { execute, undo } from '../core/commands'
import { app } from '../core/appState'
import { saveNow } from '../core/persist'
import type { Stock } from '../core/backend'
import { normalizeCode } from '../lib/format'
export function Search() {
  const [q, set] = useState(''),
    ref = useRef<HTMLInputElement>(null)
  const feed = useDesk<{ rows: Pick<Stock, 'code' | 'name'>[] }>('chartSearch', { q }, !!q)
  const list = feed.data?.rows.filter((r) => r.name.includes(q) || r.code.includes(q.toUpperCase())).slice(0, 9) ?? []
  const open = (r: Pick<Stock, 'code' | 'name'>) => {
    void execute('link.setSymbol', { link: '1', code: normalizeCode(r.code), name: r.name })
    set('')
    ref.current?.blur()
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (!e.ctrlKey && !e.metaKey) return
      const k = e.key.toLowerCase()
      if (k === 'k') {
        e.preventDefault()
        ref.current?.focus()
        return
      }
      if ((e.target as HTMLElement)?.matches('input,textarea,select,[contenteditable]')) return
      if (k === 'z') {
        e.preventDefault()
        void undo()
      }
      if (k === 's') {
        e.preventDefault()
        saveNow()
      }
      if (/^[1-9]$/.test(k)) {
        const l = app.get().layouts[Number(k) - 1]
        if (l) {
          e.preventDefault()
          void execute('layout.switch', { layout: l.id })
        }
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  return (
    <div className="relative ml-auto">
      <input
        aria-label="搜索股票"
        ref={ref}
        placeholder="联动 1 · 搜索 Ctrl K"
        value={q}
        className="w-32 rounded-ctl bg-tile px-2 py-1"
        onChange={(e) => set(e.target.value.trim())}
        onBlur={() => set('')}
        onKeyDown={(e) => {
          if (e.key === 'Escape') ref.current?.blur()
          if (e.key === 'Enter' && list.length) open(list[0])
        }}
      />
      {q && (
        <div className="absolute right-0 z-[180] flex w-56 flex-col rounded-lg border border-line bg-panel p-2 shadow-xl">
          {list.map((r) => (
            <button
              key={r.code}
              className="p-2 text-left text-fg hover:bg-tile"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => open(r)}
            >
              {r.code}　{r.name}
            </button>
          ))}
          {!list.length && (feed.error || (feed.data ? '未找到' : '查询中…'))}
        </div>
      )}
    </div>
  )
}
