import { openChart, type Target } from '../superchart/open'
import { useScene } from '../../core/projection'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useWatch } from '../../core/desk'
import { execute } from '../../core/commands'
export interface AddToWatchTarget {
  code: string
  name: string
  x: number
  y: number
  list?: readonly Target[]
  origin?: string
  day?: string
  onOpenContext?: () => void
  onOpenChart?: () => void
}
export function AddToWatchMenu({ target, onClose }: { target: AddToWatchTarget; onClose: () => void }) {
  const watch = useWatch(),
    [error, set] = useState('')
  const { point, change } = useScene()
  const { code, name, x, y } = target
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return createPortal(
    <div className="fixed inset-0 z-[3000]" onPointerDown={onClose} onContextMenu={(e) => e.preventDefault()}>
      <div
        role="menu"
        className="absolute flex min-w-36 flex-col gap-1 rounded-xl border border-line bg-panel p-2 shadow-xl"
        style={{ left: Math.min(x, innerWidth - 190), top: Math.min(y, innerHeight - 196) }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <span className="px-2 text-xs text-muted">
          {name} · {code}
        </span>
        <button
          className="rounded-ctl p-2 text-left text-accent hover:bg-tile"
          onClick={() => {
            onClose()
            if (target.onOpenChart) return target.onOpenChart()
            const d = target.day || point.date
            if (d !== point.date) change(d)
            openChart(target, target.list ?? [target], target.origin ?? '个股', d, d === point.date ? point.until : undefined)
          }}
        >
          超级图表
        </button>
        <button
          className="rounded-ctl p-2 text-left hover:bg-tile"
          onClick={() => {
            if (target.onOpenContext) target.onOpenContext()
            else void execute('stock.openContext', { code, name })
            onClose()
          }}
        >
          打开个股行情
        </button>
        <button
          className="rounded-ctl p-2 text-left hover:bg-tile"
          disabled={!watch.data}
          onClick={() => void watch.toggle(code).then(onClose, (e) => set(e.message))}
        >
          {watch.has(code) ? '移出自选' : '加入自选'}
        </button>
        {error || watch.error}
      </div>
    </div>,
    document.body,
  )
}
