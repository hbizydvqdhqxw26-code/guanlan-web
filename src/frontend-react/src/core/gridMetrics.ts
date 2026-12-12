export const GRID_GAP = 8

export function rowHeightFor(heightPx: number, initialRows: number, minRowHeight = 14, gap = GRID_GAP): number {
  return Math.max(minRowHeight, Math.floor((heightPx - gap * (initialRows + 1)) / initialRows))
}

export function colWidthFor(widthPx: number, cols: number, gap = GRID_GAP): number {
  return cols > 0 ? Math.max(0, (widthPx - gap * (cols + 1)) / cols) : 0
}

export function spanForPx(px: number, unit: number, gap = GRID_GAP): number {
  return unit + gap > 0 ? Math.max(1, Math.ceil((px + gap) / (unit + gap))) : 1
}

export function contentHeightPx(rows: number, rowHeight: number, gap = GRID_GAP): number {
  return gap + rows * (rowHeight + gap)
}

/** Zero-based row interval, excluding rows that only touch a viewport edge. */
export function visibleRows(scrollTop: number, heightPx: number, rows: number, rowHeight: number, gap = GRID_GAP): {first: number; last: number} {
  if (rows <= 0) return {first: 0, last: -1}

  const step = rowHeight + gap
  const firstRaw = Math.floor((scrollTop - gap - rowHeight) / step) + 1
  const lastRaw = Math.ceil((scrollTop + heightPx - gap) / step) - 1
  const first = Math.min(rows - 1, Math.max(0, firstRaw))
  const last = Math.min(rows - 1, Math.max(first, lastRaw))
  return {first, last}
}
