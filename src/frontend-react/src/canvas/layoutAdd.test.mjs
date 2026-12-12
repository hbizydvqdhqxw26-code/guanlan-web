import assert from 'node:assert/strict'
import {appendBottom, contentBottom} from './layoutAdd.ts'

// 运行：node --experimental-strip-types src/canvas/layoutAdd.test.mjs
// R-WB-212：新增容器的落点只剩一条——接在内容最低处、整宽；落位由库的纵向压紧（core/layoutAuto.ts）算，
// 这里只验「起点给对了」，不再验自写的空位扫描（那套算法已删）。

let n = 0
function eq(actual, expected, msg) {
  assert.deepEqual(actual, expected, msg)
  n++
}

// 1. 内容最低处 = 所有 y+h 的最大值，不是最后一个元素的底边
{
  const items = [
    {i: 'a', x: 0, y: 0, w: 6, h: 10},
    {i: 'b', x: 6, y: 2, w: 6, h: 4},
    {i: 'c', x: 0, y: 10, w: 12, h: 3},
  ]
  eq(contentBottom(items), 13, '最低处取最高的那条底边（c 的 10+3）')
  eq(contentBottom([]), 0, '空画布最低处为 0')
}

// 2. 新格接在最低处、左边 0、整宽交给调用方给
{
  const items = [{i: 'a', x: 0, y: 0, w: 12, h: 20}]
  const next = appendBottom(items, {i: 'n', w: 12, h: 8})
  eq(next.length, 2, '追加一个格子')
  eq(next[1], {i: 'n', x: 0, y: 20, w: 12, h: 8}, '接在内容最低处、左对齐')
  eq(items.length, 1, '不改调用方传进来的数组')
  eq(items[0], {i: 'a', x: 0, y: 0, w: 12, h: 20}, '旧格原样保留')
}

// 3. 空画布：新格落在 0 行
{
  eq(appendBottom([], {i: 'n', w: 12, h: 8}), [{i: 'n', x: 0, y: 0, w: 12, h: 8}], '空画布从第 0 行起')
}

// 4. 新格永远在最低处：即使上面有洞也不往上塞（升不升由库压紧定，不在这一层看空位）
{
  const items = [
    {i: 'a', x: 0, y: 0, w: 6, h: 4},
    {i: 'b', x: 0, y: 10, w: 6, h: 4},
  ]
  const next = appendBottom(items, {i: 'n', w: 3, h: 3})
  eq(next[2].y, 14, '上面的洞不在这里判：新格排在最低处')
}

console.log(`PASS canvas.layoutAdd: ${n} 条断言全部通过`)
