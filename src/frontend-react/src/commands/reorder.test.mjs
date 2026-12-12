import assert from 'node:assert/strict'
import {moveItem, sameOrder} from './reorder.ts'

// 运行：node --experimental-strip-types src/commands/reorder.test.mjs
// 布局页签拖动换位（R-WB-121）：顺序落在 layouts 数组本身，随存档持久化；拖回原位不该记操作。

let n = 0
function eq(actual, expected, msg) {
  assert.deepEqual(actual, expected, msg)
  n++
}
const ids = list => list.map(x => x.id)
const L = (...names) => names.map(id => ({id, title: id.toUpperCase()}))

// 1. 往后拖：A 从 0 拖到 2（移出后列表是 [B,C]，插到第 2 位 → 末尾）
eq(ids(moveItem(L('a', 'b', 'c'), 'a', 2)), ['b', 'c', 'a'], '往后拖到末尾')
// 2. 往前拖：C 从 2 拖到 0
eq(ids(moveItem(L('a', 'b', 'c'), 'c', 0)), ['c', 'a', 'b'], '往前拖到队首')
// 3. 中间换位：A 拖到 1
eq(ids(moveItem(L('a', 'b', 'c', 'd'), 'a', 1)), ['b', 'a', 'c', 'd'], '相邻换位')
// 4. 拖回原位：顺序不变
eq(ids(moveItem(L('a', 'b', 'c'), 'b', 1)), ['a', 'b', 'c'], '原位不变')
// 5. 落点超界夹到两端（拖出页签区也不越界）
eq(ids(moveItem(L('a', 'b', 'c'), 'a', 99)), ['b', 'c', 'a'], '落点越界夹到末尾')
eq(ids(moveItem(L('a', 'b', 'c'), 'c', -5)), ['c', 'a', 'b'], '落点越界夹到队首')
// 6. 不认识的 id：原样返回，不抛错
eq(ids(moveItem(L('a', 'b'), 'zz', 0)), ['a', 'b'], '未知 id 原样返回')
// 7. 不改原数组（命令 undo 依赖旧顺序仍在）
const src = L('a', 'b', 'c')
const out = moveItem(src, 'a', 2)
eq(ids(src), ['a', 'b', 'c'], '原数组未被修改')
eq(out === src, false, '返回新数组')
// 8. 其余字段跟着走（title 等不丢）
eq(out.map(x => x.title), ['B', 'C', 'A'], '整项一起移动')
// 9. 顺序比较：同序为真、换了顺序/长度不同为假
eq(sameOrder(L('a', 'b'), ['a', 'b']), true, '同序')
eq(sameOrder(L('a', 'b'), ['b', 'a']), false, '异序')
eq(sameOrder(L('a'), ['a', 'b']), false, '长度不同')

console.log(`PASS reorder: ${n} 条断言全部通过`)
