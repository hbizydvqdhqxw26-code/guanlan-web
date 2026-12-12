import {GRID, type GridItem} from './appState'

// 画布矩形的公共几何：夹进画布范围、找空位、把旧存档压回一屏。
// 画布横向固定 12 列；纵向 24 行是**初始可视高度**，不是硬边界——容器落得更低时画布向下长、可以滚（R-WB-168）。

const round = (v: number, d: number) => (Number.isFinite(v) ? Math.round(v) : d)

/** 这套布局实际要占多少行：至少 24（初始可视高），有格子落到 24 行以下就向下长。 */
export function contentRows(items: readonly {y: number; h: number}[]): number {
  return items.reduce<number>((m, it) => Math.max(m, it.y + it.h), GRID.rows)
}

/** 收进画布：宽高先封顶，再夹住左上角，保证 x+w ≤ 12；行数按 rows（默认 24，读旧档时就是那个硬顶）。 */
export function clampItem(it: GridItem, rows: number = GRID.rows): GridItem {
  const w = Math.min(Math.max(1, round(it.w, 4)), GRID.cols)
  const h = Math.min(Math.max(1, round(it.h, 8)), rows)
  return {
    i: it.i,
    x: Math.min(Math.max(0, round(it.x, 0)), GRID.cols - w),
    y: Math.min(Math.max(0, round(it.y, 0)), rows - h),
    w,
    h,
  }
}

export const overlaps = (a: GridItem, b: GridItem) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** 一组矩形能不能原样落进画布：坐标非整数、越界、重复 id、互相重叠都算非法，返回一句原因；合法返回 null。
 *  横向固定 12 列；纵向不设上限（画布可以向下长、可以滚）。
 *  命令（canvas.setLayout）、恢复（读档）、模板（canvas.applyTemplate）共用这一套，不各写一份。 */
export function checkItems(items: GridItem[]): string | null {
  const seen = new Set<string>()
  for (const it of items) {
    if (!it.i) return '容器 id 不能为空'
    if (seen.has(it.i)) return `容器 id 重复：${it.i}`
    seen.add(it.i)
    if (![it.x, it.y, it.w, it.h].every(Number.isInteger)) return `容器 ${it.i} 的坐标必须是整数`
    if (it.x < 0 || it.y < 0) return `容器 ${it.i} 的坐标不能为负`
    if (it.w < 1 || it.h < 1) return `容器 ${it.i} 的宽高至少 1 格`
    if (it.x + it.w > GRID.cols) return `容器 ${it.i} 超出 ${GRID.cols} 列`
  }
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (overlaps(items[i], items[j])) return `容器 ${items[i].i} 与 ${items[j].i} 重叠`
    }
  }
  return null
}

/** 从左上往右下找第一个放得下且不压别人的位置；放不下返回 null（由调用方决定退小还是拒绝）。
 *  rows 给到「现有内容底下再多一格」时，等于允许画布向下长（新增容器用这一档）；
 *  读旧档的「压回一屏」要传 24，保持当时的硬顶语义。 */
export function firstFreeSlot(items: GridItem[], w: number, h: number, rows = contentRows(items) + h): {x: number; y: number} | null {
  const ww = Math.min(w, GRID.cols)
  // Infinity（纵向不限）也要有个有限的扫描终点：现有内容底边再往下一格必然空着
  const limit = Number.isFinite(rows) ? rows : contentRows(items) + h
  const hh = Math.min(h, limit)
  if (ww < 1 || hh < 1) return null
  const hit = (x: number, y: number) =>
    items.some(it => x < it.x + it.w && it.x < x + ww && y < it.y + it.h && it.y < y + hh)
  for (let y = 0; y + hh <= limit; y++) {
    for (let x = 0; x + ww <= GRID.cols; x++) {
      if (!hit(x, y)) return {x, y}
    }
  }
  return null
}

/** 把一组矩形压进一屏：超出 24 行的旧存档按比例缩回（保持上下次序），
 *  缩放取整后仍叠在一起的，按阅读顺序重新落位；连退到 1×1 都找不到空位的，单独交回给调用方
 *  （WB-032：合法但一屏放不下的档要保留能放下的部分，不能整份当坏档换掉）。
 *  adjusted 是「按原样放不下、被挪位或缩小」的格子数，界面据此出声，别让用户的位置悄悄变了。
 *  **只给旧档（v1/v2）用**：那两版画布是 24 行硬顶，读不懂更高的档才需要压。
 *  v3 起的档可以超过 24 行，读档传 `rows = Infinity`，这套缩放/丢弃根本不会触发。 */
export function fitToGrid(items: GridItem[], rows: number = GRID.rows): {items: GridItem[]; dropped: GridItem[]; adjusted: number} {
  if (!items.length) return {items, dropped: [], adjusted: 0}
  const maxBottom = Math.max(...items.map(it => it.y + it.h))
  const scale = maxBottom > rows ? rows / maxBottom : 1
  const scaled = items.map(it =>
    clampItem(scale === 1 ? it : {...it, y: Math.round(it.y * scale), h: Math.max(1, Math.round(it.h * scale))}, rows),
  )
  const kept: GridItem[] = []
  const placed = new Map<number, GridItem>()
  const dropped: GridItem[] = []
  let adjusted = 0
  const order = scaled.map((it, idx) => ({it, idx})).sort((a, b) => a.it.y - b.it.y || a.it.x - b.it.x)
  for (const {it, idx} of order) {
    if (!kept.some(k => overlaps(k, it))) {
      kept.push(it)
      placed.set(idx, it)
      continue
    }
    // 叠上了：先按原尺寸找空位，放不下就一次次缩（先缩长边），最小到 1×1
    let w = it.w
    let h = it.h
    let spot = firstFreeSlot(kept, w, h, rows)
    while (!spot && (w > 1 || h > 1)) {
      if (w >= h) w = Math.max(1, w - 1)
      else h = Math.max(1, h - 1)
      spot = firstFreeSlot(kept, w, h, rows)
    }
    if (!spot) {
      dropped.push(it)
      continue
    }
    const next = {...it, x: spot.x, y: spot.y, w, h}
    adjusted++
    kept.push(next)
    placed.set(idx, next)
  }
  return {items: scaled.map((_, idx) => placed.get(idx)).filter((it): it is GridItem => !!it), dropped, adjusted}
}
