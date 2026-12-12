import assert from 'node:assert/strict'
import {legal, nearestFreeSlot, swapPlacement} from './swap.ts'

// 运行：node --experimental-strip-types src/canvas/swap.test.mjs
// 容器互换位置（R-WB-122）：换的是位置占位，容器 id 与内容不动；同尺寸直接换，尺寸不同「大的先占位」。

let n = 0
function eq(actual, expected, msg) {
  assert.deepEqual(actual, expected, msg)
  n++
}
const byId = (items, id) => items.find(it => it.i === id)
const P = (i, x, y, w, h) => ({i, x, y, w, h})

// 1. 同尺寸：左右对调
{
  const items = [P('a', 0, 0, 6, 12), P('b', 6, 0, 6, 12)]
  const r = swapPlacement(items, 'a', 'b')
  eq(r.ok, true, '同尺寸互换成功')
  eq(r.how, 'same-size', '走同尺寸分支')
  eq([byId(r.items, 'a').x, byId(r.items, 'a').y], [6, 0], 'a 到 b 原来的位置')
  eq([byId(r.items, 'b').x, byId(r.items, 'b').y], [0, 0], 'b 到 a 原来的位置')
  eq(r.items.map(it => it.i), ['a', 'b'], '容器 id 与顺序不变（不重建）')
  eq(items[0].x, 0, '入参未被修改')
}

// 2. 同尺寸：上下对调，w/h 原样
{
  const r = swapPlacement([P('a', 0, 0, 12, 8), P('b', 0, 8, 12, 8)], 'a', 'b')
  eq(r.ok, true, '上下对调成功')
  eq([byId(r.items, 'a').y, byId(r.items, 'a').h], [8, 8], 'a 到下方并保留自己的高度')
  eq([byId(r.items, 'b').y, byId(r.items, 'b').h], [0, 8], 'b 到上方并保留自己的高度')
}

// 2b. 高度不同：大的（12×16）先占上方原位，小的（12×8）让到最近空位
{
  const r = swapPlacement([P('a', 0, 0, 12, 8), P('b', 0, 8, 12, 16)], 'a', 'b')
  eq(r.ok, true, '高度不同也能换')
  eq([byId(r.items, 'b').y, byId(r.items, 'b').h], [0, 16], '大容器占上方原位、高度不变')
  eq(byId(r.items, 'a').y >= 16, true, '小容器让到空位、不与大容器重叠')
  eq(legal(r.items), true, '结果合法')
}

// 3. 尺寸不同、互换后合法：大的先占小的位，小的回大的原位
{
  const items = [P('big', 0, 0, 8, 12), P('small', 8, 0, 4, 6)]
  const r = swapPlacement(items, 'big', 'small')
  eq(r.ok, true, '尺寸不同也能换')
  eq([byId(r.items, 'big').x, byId(r.items, 'big').y, byId(r.items, 'big').w, byId(r.items, 'big').h], [4, 0, 8, 12], '大容器到小容器原位、尺寸不变（8 宽右边界夹到 x=4）')
  eq([byId(r.items, 'small').x, byId(r.items, 'small').y], [0, 0], '小容器回大容器原位')
  // 大容器 8 宽放在 x=8 会出界，必须夹回来
  eq(byId(r.items, 'big').x + byId(r.items, 'big').w <= 12, true, '夹进画布右界')
  eq(legal(r.items), true, '结果合法（不重叠不越界）')
}

// 4. 参数顺序无关：先给小的、后给大的，结果一样
{
  const items = [P('big', 0, 0, 8, 12), P('small', 8, 0, 4, 6)]
  const A = swapPlacement(items, 'big', 'small')
  const B = swapPlacement(items, 'small', 'big')
  eq(A.ok && B.ok && JSON.stringify(A.items) === JSON.stringify(B.items), true, '交换与参数顺序无关')
}

// 5. 尺寸不同且原位放不下：小容器按最近空位落下，仍合法
{
  // 大块 12×8 在左上；小块 6×10 在右上。互换后大块夹回左上，小块原位被压，让到下方最近空位
  const items = [P('big', 0, 0, 12, 8), P('small', 6, 0, 6, 10)]
  const r = swapPlacement(items, 'big', 'small')
  eq(r.ok, true, '放不下时要让位而不是失败')
  eq(r.how, 'big-first-shrink-free', '走到让位分支')
  eq(legal(r.items), true, '让位后合法')
  eq([byId(r.items, 'small').x, byId(r.items, 'small').y], [0, 8], '让到离原位最近的空位')
  eq([byId(r.items, 'small').w, byId(r.items, 'small').h], [6, 10], '让位不缩尺寸')
}

// 6. 三容器：大容器目标位被第三方占着 → 大容器按最近空位让位（Router 2026-11-09 复现组）
//    日K 8×12@(0,0) + 盘口 4×6@(8,0) + 涨跌分布 4×6@(8,6)，互换日K↔盘口
{
  const three = [P('dayk', 0, 0, 8, 12), P('ob', 8, 0, 4, 6), P('breadth', 8, 6, 4, 6)]
  const r = swapPlacement(three, 'dayk', 'ob')
  eq(r.ok, true, '三容器互换有解，不再抛「这不该发生」')
  eq(r.how, 'big-first-shrink-free', '大容器走了让位分支')
  eq([byId(r.items, 'dayk').x, byId(r.items, 'dayk').y], [4, 12], '日K 让到离目标位最近、且不压第三容器也不压自己旧位的空位')
  eq([byId(r.items, 'ob').x, byId(r.items, 'ob').y], [0, 0], '盘口占日K原位')
  eq([byId(r.items, 'breadth').x, byId(r.items, 'breadth').y], [8, 6], '第三容器一格不动')
  eq([byId(r.items, 'dayk').w, byId(r.items, 'dayk').h], [8, 12], '让位不缩尺寸')
  eq(legal(r.items), true, '结果合法（不重叠不越界）')
  eq(three[0].y, 0, '入参未被修改')
}

// 6b. 同一组反着换（先给小的 id）结果一致，仍是让位分支
{
  const three = [P('dayk', 0, 0, 8, 12), P('ob', 8, 0, 4, 6), P('breadth', 8, 6, 4, 6)]
  const A = swapPlacement(three, 'dayk', 'ob')
  const B = swapPlacement(three, 'ob', 'dayk')
  eq(A.ok && B.ok && JSON.stringify(A.items) === JSON.stringify(B.items), true, '三容器下交换与参数顺序无关')
}

// 7. 同尺寸 + 第三容器：交换仍合法 —— 同尺寸分支那句「不该发生」在合法入参下不可达
{
  const same = [P('a', 0, 0, 6, 8), P('b', 6, 0, 6, 8), P('c', 0, 8, 12, 4)]
  const r = swapPlacement(same, 'a', 'b')
  eq(r.ok, true, '三容器同尺寸互换成功')
  eq(r.how, 'same-size', '仍走同尺寸分支')
  eq([byId(r.items, 'a').x, byId(r.items, 'b').x], [6, 0], '两块各到对方原位')
  eq([byId(r.items, 'c').x, byId(r.items, 'c').y], [0, 8], '第三容器不受影响')
  eq(legal(r.items), true, '结果合法')
}

// 8. 空间真的不够：报「画布已满」，布局一格不动（不是「内部错误」）
{
  const tight = [P('big', 0, 0, 12, 16), P('small', 0, 16, 4, 8), P('fill', 4, 16, 8, 8)]
  const r = swapPlacement(tight, 'big', 'small')
  eq(r.ok, false, '无解时失败')
  assert.match(r.reason, /画布已满/, '失败原因说「画布已满」，不提示用户报缺陷')
  assert.doesNotMatch(r.reason, /不该发生/, '正常无解不再冒充内部错误')
  eq(JSON.parse(JSON.stringify(tight)), [P('big', 0, 0, 12, 16), P('small', 0, 16, 4, 8), P('fill', 4, 16, 8, 8)], '失败时入参布局原样')
}

// 8b. 有解就不许「原地不动」：大容器目标位被挡时，能挪就必须挪
{
  const three = [P('dayk', 0, 0, 8, 12), P('ob', 8, 0, 4, 6), P('breadth', 8, 6, 4, 6)]
  const r = swapPlacement(three, 'dayk', 'ob')
  const moved = r.ok && (byId(r.items, 'dayk').x !== 0 || byId(r.items, 'dayk').y !== 0) && (byId(r.items, 'ob').x !== 8 || byId(r.items, 'ob').y !== 0)
  eq(moved, true, '两个容器都真的挪了位置（不是静默无操作）')
}

// 8d. 大容器兜底成功、小容器再无处可去：报的是「画布已满：找不到 3×24…」，点名小容器那一档
//     3×24 竖条 + 9×12 主图 + 9×12 填满下半（12×24 刚好铺满）
{
  const full = [P('strip', 0, 0, 3, 24), P('big', 3, 0, 9, 12), P('fill', 3, 12, 9, 12)]
  const r = swapPlacement(full, 'big', 'strip')
  eq(r.ok, false, '小容器无处可去时失败')
  assert.match(r.reason, /画布已满/, '仍说「画布已满」')
  assert.match(r.reason, /3×24/, '原因点明卡住的是小容器的尺寸，不是大容器')
  assert.doesNotMatch(r.reason, /不该发生/, '不冒充内部错误')
  eq(JSON.parse(JSON.stringify(full)), [P('strip', 0, 0, 3, 24), P('big', 3, 0, 9, 12), P('fill', 3, 12, 9, 12)], '失败时入参布局原样')
  // 同一份布局换一对（大容器 ↔ 填满下半的那块）是大对大的同尺寸互换，仍合法
  const same = swapPlacement(full, 'big', 'fill')
  eq(same.ok, true, '同尺寸那一对仍能互换')
  eq(legal(same.items), true, '互换结果合法')
}


// 8c. 边界：未知 id、自己和自己
eq(swapPlacement([P('a', 0, 0, 1, 1)], 'a', 'zz').ok, false, '未知 id 失败')
eq(swapPlacement([P('a', 0, 0, 1, 1)], 'a', 'a').ok, false, '自己和自己失败')

// 9. 最近空位：取曼哈顿距离最小、平手先上后左；accept 可再筛落点
{
  const items = [P('block', 0, 0, 12, 4)]
  eq(nearestFreeSlot(items, 4, 4, 0, 0), {x: 0, y: 4}, '被压住时落在最近的下方')
  eq(nearestFreeSlot([], 4, 4, 5, 5), {x: 5, y: 5}, '空画布就落在想要的位置')
  eq(nearestFreeSlot(items, 4, 4, 0, 0, (_x, y) => y >= 8), {x: 0, y: 8}, 'accept 把不想要的落点筛掉')
}

// 10. 合法性校验本身：越界与重叠都要拒绝
eq(legal([P('a', 8, 0, 6, 2)]), false, '越界不合法')
eq(legal([P('a', 0, 0, 6, 2), P('b', 3, 0, 6, 2)]), false, '重叠不合法')
eq(legal([P('a', 0, 0, 6, 2), P('b', 6, 0, 6, 2)]), true, '紧邻是合法的')

console.log(`PASS swap: ${n} 条断言全部通过`)
