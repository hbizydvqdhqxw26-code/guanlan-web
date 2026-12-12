export function spreadLabels1D(ys: readonly number[], height: number, gap = 13): number[] {
  const order = ys.map((y, index) => ({y: Math.min(height, Math.max(0, y)), index}))
    .sort((a, b) => a.y - b.y)

  for (let i = 1; i < order.length; i++) {
    if (order[i].y - order[i - 1].y < gap) order[i].y = order[i - 1].y + gap
  }

  const last = order.at(-1)
  if (last && last.y > height) {
    last.y = height
    for (let i = order.length - 2; i >= 0; i--) {
      if (order[i + 1].y - order[i].y < gap) order[i].y = order[i + 1].y - gap
    }
  }

  const result = new Array<number>(ys.length)
  for (const {y, index} of order) result[index] = y
  return result
}

export function selectNonOverlapping1D<T>(
  items: readonly T[],
  xOf: (item: T) => number,
  priorityOf: (item: T) => number,
  minGapPx: number,
): T[] {
  const ranked = items.map((item, index) => ({item, index, x: xOf(item), priority: priorityOf(item)}))
    .sort((a, b) => b.priority - a.priority)
  const selected: typeof ranked = []
  for (const entry of ranked) {
    if (selected.every(other => Math.abs(entry.x - other.x) >= minGapPx)) selected.push(entry)
  }
  return selected.sort((a, b) => a.x - b.x || a.index - b.index).map(({item}) => item)
}

export interface Rect2D {
  x: number
  y: number
  width: number
  height: number
}

export interface Obstacle2D extends Rect2D {
  kind: 'hard' | 'soft'
}

export interface LabelCandidate2D {
  id: string
  anchorX: number
  anchorY: number
  width: number
  height: number
  priority: number
  movable?: boolean
  altAnchors?: readonly {x: number; y: number}[]
}

export interface PlacedLabel2D extends Rect2D {
  id: string
  usedFallback: boolean
  forced: boolean
}

function overlaps(a: Rect2D, b: Rect2D, gap: number): boolean {
  return a.x < b.x + b.width + gap && b.x < a.x + a.width + gap
    && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap
}

export function placeLabels2D(
  candidates: readonly LabelCandidate2D[],
  bounds: {width: number; height: number},
  obstacles: readonly Obstacle2D[],
  {pad = 4, labelGap = 3, obstacleGap = 1, cullMargin = 24, forcePriority = 100}: {
    pad?: number
    labelGap?: number
    obstacleGap?: number
    cullMargin?: number
    forcePriority?: number
  } = {},
): {placed: PlacedLabel2D[]; dropped: string[]} {
  const placed: PlacedLabel2D[] = []
  const dropped: string[] = []
  const ranked = candidates.filter(({id, anchorX: x, anchorY: y}) => {
    if (x >= -cullMargin && x <= bounds.width + cullMargin && y >= -cullMargin && y <= bounds.height + cullMargin) return true
    dropped.push(id)
    return false
  }).sort((a, b) => b.priority - a.priority)

  const hard = obstacles.filter(({kind}) => kind === 'hard')
  const soft = obstacles.filter(({kind}) => kind === 'soft')
  const hitsHard = (rect: Rect2D) => hard.some(obstacle => overlaps(rect, obstacle, obstacleGap))

  candidateLoop: for (const {id, anchorX, anchorY, width, height, movable, altAnchors, priority} of ranked) {
    const slotAt = (x: number, y: number): PlacedLabel2D => ({
      id,
      x: Math.max(pad, Math.min(x, bounds.width - width - pad)),
      y: Math.max(pad, Math.min(y, bounds.height - height - pad)),
      width,
      height,
      usedFallback: false,
      forced: false,
    })
    const anchors = [{x: anchorX, y: anchorY}, ...(altAnchors ?? [])]
    const steps = movable === false ? [0] : [0, 1, -1, 2, -2]
    let fallback: PlacedLabel2D | undefined

    for (const step of steps) {
      for (const {x, y} of anchors) {
        const slot = slotAt(x, y + step * (height + labelGap))
        if (placed.some(label => overlaps(slot, label, labelGap)) || hitsHard(slot)) continue
        if (soft.some(obstacle => overlaps(slot, obstacle, obstacleGap))) {
          fallback ??= slot
          continue
        }
        placed.push(slot)
        continue candidateLoop
      }
    }

    if (fallback) {
      placed.push({...fallback, usedFallback: true})
    } else {
      const primary = slotAt(anchorX, anchorY)
      if (priority >= forcePriority && !hitsHard(primary)) {
        placed.push({...primary, forced: true})
      } else {
        dropped.push(id)
      }
    }
  }

  return {placed, dropped}
}
