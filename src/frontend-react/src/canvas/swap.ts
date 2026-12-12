// 容器互换位置（R-WB-122）：交换的是「位置占位」，容器本身（id、组件、参数、联动组、引用）不动。
// 纯函数、不 import 核心模块，便于用 node --experimental-strip-types 直接跑单测。
//
// 落位规则（回执「方案」一节同步写）：
//  1. 两个容器尺寸相同（w、h 都一样）：直接交换左上角，必然合法——两块占的格子正好互换。
//  2. 尺寸不同：**大的先占位**——大容器放到小容器原来的左上角、小容器放到大容器原来的左上角，
//     各自保留自己的 w/h，先后夹进画布。谁的原位被第三个容器占着、放不下时，按「离它本该去的
//     左上角最近的空位」让位（曼哈顿距离，平手先上后左），并依次退让：
//       a. 目标位本身合法 → 就用目标位（两块只是平移，允许与原位部分重叠，这正是互换）；
//       b. 目标位被挡 → 最近且**不与自己原位重叠**的空位（保证「真的挪开了」，
//          不会出现被挡一下就原地挪一行这种没意义的落位）；
//       c. 再不行 → 最近且**不等于自己原位**的空位（空间紧时允许压着自己的旧位置挪一点）；
//       d. 仍没有 → 报「画布已满」，整次互换失败、布局一格不动（不静默缩放）。
//     大容器的空位先定，小容器在「大容器已落位 + 其余容器」里再找，顺序始终保住「大的优先」。
//  3. 两者最终都留在原位（有解但换不动）同样判失败并说明，不改布局，不假装成功。

export interface PlacementLike {
  i: string
  x: number
  y: number
  w: number
  h: number
}

export const COLS = 12
/** 初始可视行数；这套布局实际占的行数可能更多（画布向下长），落位搜索按实际行数来。 */
export const ROWS = 24

/** 这份布局实际占的行数：至少 24，有容器落到更低就跟着长。 */
export const rowsOf = (items: readonly PlacementLike[]) => items.reduce<number>((m, it) => Math.max(m, it.y + it.h), ROWS)

const overlaps = (a: PlacementLike, b: PlacementLike) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

const clampSpot = (it: PlacementLike, x: number, y: number, rows: number) => ({
  x: Math.min(Math.max(0, Math.round(x)), COLS - it.w),
  y: Math.min(Math.max(0, Math.round(y)), rows - it.h),
})

const at = (it: PlacementLike, spot: {x: number; y: number}): PlacementLike => ({...it, x: spot.x, y: spot.y})

const freeOf = (items: PlacementLike[], rect: PlacementLike) => !items.some(it => overlaps(it, rect))

/** 这组矩形能不能原样落进画布（越界、互相重叠都算不行）。纵向边界 = 这份布局实际占的行数。 */
export function legal(items: PlacementLike[], rows = rowsOf(items)): boolean {
  for (const it of items) {
    if (it.x < 0 || it.y < 0 || it.w < 1 || it.h < 1) return false
    if (it.x + it.w > COLS || it.y + it.h > rows) return false
  }
  for (let p = 0; p < items.length; p++) {
    for (let q = p + 1; q < items.length; q++) if (overlaps(items[p], items[q])) return false
  }
  return true
}

/**
 * 离 (wantX, wantY) 最近的空位（曼哈顿距离，平手先上后左）；没有返回 null。
 * `accept` 可以进一步筛掉不要的落点（如「不与自己原位重叠」）。
 */
export function nearestFreeSlot(
  items: PlacementLike[],
  w: number,
  h: number,
  wantX: number,
  wantY: number,
  accept?: (x: number, y: number) => boolean,
  rows = ROWS,
): {x: number; y: number} | null {
  const ww = Math.min(w, COLS)
  const hh = Math.min(h, rows)
  let best: {x: number; y: number; d: number} | null = null
  for (let y = 0; y + hh <= rows; y++) {
    for (let x = 0; x + ww <= COLS; x++) {
      if (accept && !accept(x, y)) continue
      const probe = {i: '', x, y, w: ww, h: hh}
      if (items.some(it => overlaps(it, probe))) continue
      const d = Math.abs(x - wantX) + Math.abs(y - wantY)
      if (!best || d < best.d || (d === best.d && (y < best.y || (y === best.y && x < best.x)))) {
        best = {x, y, d}
        if (d === 0) return {x, y}
      }
    }
  }
  return best ? {x: best.x, y: best.y} : null
}

/**
 * 给一个容器找落点：目标位优先；被挡时按「不压自己原位 → 至少离开原位」逐级退让。
 * @param obstacles 已确定不动的容器（不含这个容器自己，也不含即将让位的那一个）
 * @returns null = 这个尺寸已经没有任何可落的位置
 */
function settle(
  it: PlacementLike,
  obstacles: PlacementLike[],
  want: {x: number; y: number },
  rows: number,
): {x: number; y: number} | null {
  if (freeOf(obstacles, at(it, want))) return want
  const self = at(it, {x: it.x, y: it.y})
  return (
    nearestFreeSlot(obstacles, it.w, it.h, want.x, want.y, (x, y) => !overlaps(self, {...it, x, y}), rows) ??
    nearestFreeSlot(obstacles, it.w, it.h, want.x, want.y, (x, y) => !(x === it.x && y === it.y), rows)
  )
}

export type SwapResult<T> =
  | {ok: true; items: T[]; how: 'same-size' | 'big-first' | 'big-first-shrink-free'}
  | {ok: false; reason: string}

/**
 * 在同一份容器清单里交换 a、b 的位置。
 * @returns 新的清单（不改入参）；失败时给一句可直接展示的原因（布局由调用方保证没被动过）。
 */
export function swapPlacement<T extends PlacementLike>(items: T[], aId: string, bId: string): SwapResult<T> {
  const a = items.find(it => it.i === aId)
  const b = items.find(it => it.i === bId)
  if (!a || !b) return {ok: false, reason: '互换的两个容器必须在当前布局里'}
  if (aId === bId) return {ok: false, reason: '不能和自己互换位置'}
  // 落位搜索的纵向边界：布局实际占的行数（24 是最低值，画布可以更长）
  const rows = rowsOf(items)

  const replace = (from: T, spot: {x: number; y: number}): T => ({...from, x: spot.x, y: spot.y})

  // 1. 同尺寸：直接换左上角
  if (a.w === b.w && a.h === b.h) {
    const next = items.map(it => (it.i === aId ? replace(a, {x: b.x, y: b.y}) : it.i === bId ? replace(b, {x: a.x, y: a.y}) : it))
    // 两块同尺寸的矩形互换占位后，各自占据的正是对方原来的格子，第三方的相交关系不变——
    // 只要入参本身合法，这里不可能非法。留着当不变量断言（入参非法时才会触发）。
    if (!legal(next)) return {ok: false, reason: '互换后布局不合法（内部校验失败，布局未改动）：入参本身不合法，请把当前布局报给开发者'}
    return {ok: true, items: next, how: 'same-size'}
  }

  // 2. 尺寸不同：大的先占位，小的让位
  const area = (it: PlacementLike) => it.w * it.h
  const big = area(b) > area(a) ? b : a
  const small = big === a ? b : a
  const rest = items.filter(it => it.i !== big.i && it.i !== small.i)

  const bigWant = clampSpot(big, small.x, small.y, rows)
  const bigSpot = settle(big, rest, bigWant, rows)
  if (!bigSpot) {
    return {ok: false, reason: `画布已满：找不到 ${big.w}×${big.h} 的空位放开出的容器，先缩小容器再互换（布局未改动）`}
  }
  const placedBig = replace(big, bigSpot)
  const others = [...rest.map(it => ({...it})), placedBig]

  const smallWant = clampSpot(small, big.x, big.y, rows)
  const smallSpot = settle(small, others, smallWant, rows)
  if (!smallSpot) {
    return {ok: false, reason: `画布已满：找不到 ${small.w}×${small.h} 的空位放另一个容器，先缩小容器再互换（布局未改动）`}
  }

  // 3. 两边都留在原位 = 有解但换不动，别假装成功
  if (bigSpot.x === big.x && bigSpot.y === big.y && smallSpot.x === small.x && smallSpot.y === small.y) {
    return {ok: false, reason: '画布已满：两个容器都只能留在原位，这次互换没有可换的位置（布局未改动）'}
  }

  const next = items.map(it => (it.i === big.i ? replace(big, bigSpot) : it.i === small.i ? replace(small, smallSpot) : it))
  // 每个落点都对着障碍集验过，「不该发生」只剩内部 bug 一种可能；失败也不改布局
  if (!legal(next)) return {ok: false, reason: '互换后布局不合法（内部校验失败，布局未改动），请把当前布局报给开发者'}
  const bothAtWant = bigSpot.x === bigWant.x && bigSpot.y === bigWant.y && smallSpot.x === smallWant.x && smallSpot.y === smallWant.y
  return {ok: true, items: next, how: bothAtWant ? 'big-first' : 'big-first-shrink-free'}
}
