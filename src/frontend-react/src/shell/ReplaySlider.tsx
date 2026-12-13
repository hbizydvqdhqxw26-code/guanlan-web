import { useRef, useState } from 'react'

/** Only a committed slot changes the shared observation. The thumb owns its draft. */
export function ReplaySlider({ slots, until, onCommit }: {
  slots: string[]
  until: string
  onCommit: (time: string) => void
}) {
  const [draft, setDraft] = useState<number | null>(null)
  const dragging = useRef(false)
  const index = draft ?? slots.indexOf(until)
  const commit = (i: number) => {
    dragging.current = false
    setDraft(null)
    if (slots[i] && slots[i] !== until) onCommit(slots[i])
  }
  return (
    <div id="market-replay" className="num flex shrink-0 items-center gap-4 border-b border-line bg-panel px-4 py-2 text-xs">
      <span className="flex items-center gap-2 text-muted">
        {draft == null ? '回放' : '目标'}
        <strong className="text-[14px] text-accent">{slots[index] ?? until}</strong>
      </span>
      <span className="text-muted">{slots[0]}</span>
      <input
        type="range"
        className="min-w-0 flex-1 cursor-pointer touch-none accent-[var(--accent)]"
        aria-label="观察时点"
        aria-valuetext={slots[index] ?? until}
        min={0}
        max={Math.max(0, slots.length - 1)}
        step={1}
        value={Math.max(0, index)}
        disabled={slots.length < 2}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return
          dragging.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onChange={(e) => {
          const next = e.currentTarget.valueAsNumber
          if (dragging.current) setDraft(next)
          else commit(next)
        }}
        onPointerUp={(e) => {
          if (dragging.current && e.isPrimary) commit(e.currentTarget.valueAsNumber)
        }}
        onLostPointerCapture={() => {
          dragging.current = false
          setDraft(null)
        }}
      />
      <span className="text-muted">{slots.at(-1)}</span>
    </div>
  )
}
