import assert from 'node:assert/strict'
import {cellFromPoint} from './dropTarget.ts'

// 运行：node --experimental-strip-types src/canvas/dropTarget.test.mjs
// R-WB-122 追加：松手落点按指针 pixel 反推格子。2026-11-10 起拖动只判「画布内/外」——
// 拖到别的容器身上由库推开邻卡（RGL 自己交几何），不再在这里判定换位。

let n = 0
const ok = (cond, msg) => { assert.ok(cond, msg); n += 1 }
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n += 1 }

// 画布：1366 宽、24 行、gap 8、padding 8；12 列 → (1366-8*13)/12 = 105.17px/列
const W = 1366
const colWidth = (W - 8 * 13) / 12
const rowHeight = 28
const box = {left: 240, top: 56, width: W, height: 24 * (rowHeight + 8) + 8}
const g = {cols: 12, rows: 24, gap: 8, padding: 8, colWidth, rowHeight}
const at = (x, y) => cellFromPoint(box.left + 8 + x * (colWidth + 8) + 4, box.top + 8 + y * (rowHeight + 8) + 4, box, g)

// 1. 格子换算：左上角是 0,0；一格宽之后是 1,0；一行高之后是 0,1
eq(at(0, 0), {x: 0, y: 0}, '左上角第一格')
eq(at(1, 0), {x: 1, y: 0}, '往右一格')
eq(at(0, 1), {x: 0, y: 1}, '往下一格')
eq(at(11, 23), {x: 11, y: 23}, '右下角最后一格')

// 2. 间距里的点仍算前一格（间距 8px < 一整列），过了一整列间距才进下一格
const gapX = box.left + 8 + colWidth + 4
eq(cellFromPoint(gapX, box.top + 8 + 4, box, g), {x: 0, y: 0}, '按在间距里还算前一个格子')
eq(cellFromPoint(box.left + 8 + colWidth + 8 + 1, box.top + 8 + 4, box, g), {x: 1, y: 0}, '过了间距就是下一格')

// 3. 画布外：左右上下都返回 null（调用方据此「原地不动 + 提示」）
eq(cellFromPoint(box.left - 1, box.top + 100, box, g), null, '左边界外')
eq(cellFromPoint(box.left + box.width + 1, box.top + 100, box, g), null, '右边界外')
eq(cellFromPoint(box.left + 100, box.top - 1, box, g), null, '上边界外')
eq(cellFromPoint(box.left + 100, box.top + box.height + 1, box, g), null, '下边界外')

// 4. 画布内但压在余量上：夹到最近的有效格子，不当成画布外
eq(cellFromPoint(box.left + 2, box.top + 2, box, g), {x: 0, y: 0}, '左上内边距夹进第一格')
eq(cellFromPoint(box.left + box.width - 2, box.top + box.height - 2, box, g), {x: 11, y: 23}, '右下余量夹进最后一格')

// 5. 尺寸还没量出来（首帧 w=0）或列宽为 0：不猜，返回 null
eq(cellFromPoint(box.left + 10, box.top + 10, {...box, width: 0}, g), null, '画布宽度 0')
eq(cellFromPoint(box.left + 10, box.top + 10, box, {...g, colWidth: 0}), null, '列宽 0')
eq(cellFromPoint(NaN, box.top + 10, box, g), null, '坐标不是数')

console.log(`PASS canvas.dropTarget: ${n} 条断言全部通过`)
