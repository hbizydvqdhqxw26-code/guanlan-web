import assert from 'node:assert/strict'
import {panelPct, previewBlocks} from './preview.ts'

// 运行：node --experimental-strip-types src/canvas/preview.test.mjs
// 布局预览（R-WB-042）：占比算式与复盘版一致；名称/占比按块的大小降级；空白容器标「空白」。

let n = 0
function eq(actual, expected, msg) {
  assert.deepEqual(actual, expected, msg)
  n++
}
const P = (i, x, y, w, h) => ({i, x, y, w, h})
const names = {'a': '日K', 'b': '盘口', 'c': '涨跌分布'}
const nameOf = id => names[id] ?? null

// 1. 占比：round(w/12*100)% × round(h/24*100)%
eq(panelPct(12, 24), '100%×100%', '整幅')
eq(panelPct(8, 12), '67%×50%', '8×12 → 67%×50%')
eq(panelPct(4, 6), '33%×25%', '4×6')
eq(panelPct(3, 8), '25%×33%', '3×8')
eq(panelPct(6, 12), '50%×50%', '6×12')
eq(panelPct(5, 4), '42%×17%', '四舍五入：5/12=41.7 → 42，4/24=16.7 → 17')

// 2. 名称与空白：有组件用组件名，空白容器 name=空白、blank=true
{
  const blocks = previewBlocks([P('a', 0, 0, 8, 12), P('zz', 8, 0, 4, 12)], nameOf)
  eq(blocks.map(b => b.name), ['日K', '空白'], '空白容器命名为「空白」')
  eq(blocks.map(b => b.blank), [false, true], 'blank 标记')
  eq(blocks[0].title, '日K · 67%×50%', 'title 给全名与占比')
  eq(blocks[1].title, '空白 · 33%×50%', '空白块也给 title')
}

// 3. 降级：宽 < 3 只画块；宽 ≥ 3 且高 ≥ 3 只名称；宽 ≥ 4 且高 ≥ 6 才给占比
{
  const cases = [
    [P('a', 0, 0, 2, 24), false, false, '窄条只画块'],
    [P('a', 0, 0, 3, 2), false, false, '3 列但只有 2 行：只画块'],
    [P('a', 0, 0, 12, 3), true, false, '整幅 3 行：只名称'],
    [P('a', 0, 0, 3, 6), true, false, '3 列放不下 8 字符的占比：只名称'],
    [P('a', 0, 0, 4, 6), true, true, '4×6：名称 + 占比'],
    [P('a', 0, 0, 4, 5), true, false, '4 列但 5 行：只名称'],
    [P('a', 0, 0, 12, 24), true, true, '整幅：两行都有'],
  ]
  for (const [item, showName, showPct, msg] of cases) {
    const [b] = previewBlocks([item], nameOf)
    eq([b.showName, b.showPct], [showName, showPct], msg)
  }
}

// 4. 9 格 4×8：每块都有名称与占比，位置不动、入参不变
{
  const items = []
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) items.push(P(`p${y}${x}`, x * 4, y * 8, 4, 8))
  const snapshot = JSON.stringify(items)
  const blocks = previewBlocks(items, id => ({p00: '日K', p11: '自选'})[id] ?? null)
  eq(blocks.length, 9, '9 块')
  eq(blocks.every(b => b.showName && b.showPct), true, '4×8 每块都给名称与占比')
  eq(blocks.every(b => b.pct === '33%×33%'), true, '4/12=33%，8/24=33%')
  eq(blocks[0].name, '日K', '有名字的块用名字')
  eq(blocks[1].name, '空白', '没名字的块是空白')
  eq(blocks.map(b => [b.x, b.y, b.w, b.h]), items.map(it => [it.x, it.y, it.w, it.h]), '位置与大小原样')
  eq(JSON.stringify(items), snapshot, '入参未被修改')
}

// 5. 空布局：0 块（由调用方显示「空白画布」）
eq(previewBlocks([], nameOf).length, 0, '空布局没有块')

console.log(`PASS preview: ${n} 条断言全部通过`)
