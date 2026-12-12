import assert from 'node:assert/strict'
import {compactItems, placeCells} from './layoutAuto.ts'

// 运行：node --experimental-strip-types src/core/layoutAuto.test.mjs
// 契约 T06 第 2 条（R-WB-212 更正）：缺坐标的格子只带 w/h，落点全交给库的纵向压紧；
// 固定格标 static 不动；结果无重叠。自写的按行填排已删，所以自动格按数组顺序自上而下排开。

let n = 0
const ok = (cond, msg) => { assert.ok(cond, msg); n += 1 }
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n += 1 }

// 组件缺省尺寸取现役 def 的那一对（dayk 6×22、orderbook 3×20、watchlist 4×20…）
const DEFAULTS = {
  dayk: {w: 6, h: 22},
  minute: {w: 6, h: 14},
  orderbook: {w: 3, h: 20},
  watchlist: {w: 4, h: 20},
  ladder: {w: 8, h: 16},
  pool: {w: 6, h: 16},
  sentiment: {w: 6, h: 18},
  breadth: {w: 4, h: 14},
}
const blank = {w: 4, h: 8}
const defaults = type => (type == null ? blank : DEFAULTS[type])
const place = cells => placeCells(cells, {cols: 12, defaults})

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const noOverlap = rects => {
  for (let i = 0; i < rects.length; i++)
    for (let j = i + 1; j < rects.length; j++)
      if (overlaps(rects[i], rects[j])) return `第 ${i + 1} 格与第 ${j + 1} 格重叠`
  return null
}

// 1. 全自动：8 个组件都不给坐标，尺寸等于各自 defaultW×defaultH，按数组顺序自上而下排开、无重叠
const review = ['dayk', 'minute', 'orderbook', 'watchlist', 'ladder', 'pool', 'sentiment', 'breadth'].map(type => ({type}))
const r1 = place(review)
ok(r1.ok, '全自动摆放要成功')
eq(r1.rects.map(r => [r.w, r.h]), review.map(c => [DEFAULTS[c.type].w, DEFAULTS[c.type].h]), '每格尺寸等于组件缺省')
eq(noOverlap(r1.rects), null, '全自动结果不重叠')
ok(r1.rects.every(r => !r.fixed), '没给坐标的格子都算自动格')
eq(r1.rects.map(r => [r.x, r.y]), [
  [0, 0], [0, 22], [0, 36], [0, 56], [0, 76], [0, 92], [0, 108], [0, 126],
], '自动格按数组顺序自上而下排开（落点由库的纵向压紧算）')
ok(r1.rects.every(r => r.x === 0), '自动格不自己挑列：起点只有一个，左右由固定格与数组顺序决定')

// 2. 显式 w/h 覆盖缺省；给了 x/y 的格子当固定格，压缩不动
const r3 = place([
  {type: 'dayk', w: 4, h: 10},
  {type: 'minute', x: 6, y: 0},
])
ok(r3.ok, '显式尺寸与固定格要成功')
eq([r3.rects[0].w, r3.rects[0].h], [4, 10], '给了 w/h 就用给的')
eq(r3.rects[1], {x: 6, y: 0, w: 6, h: 14, fixed: true}, '固定格坐标与缺省尺寸都不变')

// 3. 含固定格：自动格撞上固定格时整张让到下方，固定格不动、两者都不改尺寸
const r4 = place([
  {type: 'watchlist', x: 0, y: 0},
  {type: 'dayk'},
  {type: 'orderbook'},
  {type: 'minute'},
])
ok(r4.ok, '含固定格要成功')
eq(r4.rects[0], {x: 0, y: 0, w: 4, h: 20, fixed: true}, '固定格留在原位')
eq(noOverlap(r4.rects), null, '含固定格也不重叠')
eq(r4.rects.slice(1).map(r => [r.w, r.h]), [[6, 22], [3, 20], [6, 14]], '自动格尺寸不被压缩改掉')
ok(r4.rects.slice(1).every(r => r.y >= 0), '自动格都还在画布内')

// 4. 固定格在中间、自动格在它上面：自动格被推到固定格下方，而不是压着它
const r5 = place([
  {type: 'ladder', x: 0, y: 10},
  {type: 'ladder'},
])
ok(r5.ok, '固定格在中间也要成功')
eq([r5.rects[0].x, r5.rects[0].y], [0, 10], '固定格仍在 10 行')
eq(noOverlap(r5.rects), null, '自动格不与固定格重叠')

// 5. 空白容器取占位定义的尺寸；type 省略与 null 同义
const r6 = place([{type: null}, {}, {type: 'orderbook'}])
ok(r6.ok, '空白容器要成功')
eq([r6.rects[0].w, r6.rects[0].h], [4, 8], '空白容器 4×8')
eq([r6.rects[1].w, r6.rects[1].h], [4, 8], 'type 省略与 null 同义')

// 6. 反例都点名第几格
const bad = (cells, msg) => {
  const r = place(cells)
  ok(!r.ok, msg)
  return r.ok ? '' : r.reason
}
eq(bad([{type: 'dayk'}, {type: 'dayk', x: 0}], '只给 x 不给 y'), '第 2 格：x/y 要么都给（固定落位），要么都不给（自动摆）')
eq(bad([{type: 'nope'}], '未注册的组件'), '第 1 格：未注册的组件 nope')
eq(bad([{type: 'dayk'}, {type: 'dayk', x: 8, y: 0}], 'x+w 超过 12 列'), '第 2 格：x+w=14 超出 12 列')
eq(bad([{type: 'dayk', w: 0}], '宽至少 1 格'), '第 1 格：宽高至少 1 格（给了 w=0、h=22）')
eq(bad([], '空清单'), 'cells 不能为空：目标布局至少要有一个容器')

// 7. 不改调用方传进来的数组（纯函数）
const input = [{type: 'dayk'}, {type: 'minute'}]
const snapshot = JSON.stringify(input)
place(input)
eq(JSON.stringify(input), snapshot, '调用方的 cells 不被改写')

// 8. compactItems 是画布几何的唯一来源：幂等、保序、无重叠
const items = [
  {i: 'a', x: 0, y: 10, w: 6, h: 6},
  {i: 'b', x: 0, y: 0, w: 6, h: 4},
  {i: 'c', x: 6, y: 12, w: 6, h: 4},
]
const once = compactItems(items, 12)
const twice = compactItems(once, 12)
eq(once.map(it => it.i), ['a', 'b', 'c'], '返回顺序与入参一致')
eq(twice, once.map(it => ({...it})), '再压一次结果不变（幂等）')
eq(noOverlap(once), null, '压紧后两两不重叠')
eq(items[0], {i: 'a', x: 0, y: 10, w: 6, h: 6}, '不改调用方传进来的数组')
ok(once.every(it => it.y <= items.find(o => o.i === it.i).y), '每个格子只会往上或不动')
eq(compactItems([], 12), [], '空清单返回空清单')

console.log(`PASS core.layoutAuto: ${n} 条断言全部通过`)
