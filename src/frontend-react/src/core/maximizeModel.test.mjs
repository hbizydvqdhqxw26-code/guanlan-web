import assert from 'node:assert/strict'
import {
  MAXIMIZE_CLOSED,
  closedMaximize,
  closingMaximize,
  fitTransform,
  openedMaximize,
  shouldExitMaximized,
} from './maximizeModel.ts'

// 运行：node --experimental-strip-types src/core/maximizeModel.test.mjs

let n = 0
function eq(actual, expected, msg) {
  assert.equal(actual, expected, msg)
  n++
}

const layout = {id: 'L1', items: [{i: 'p1'}, {i: 'p2'}]}
const panels = {p1: {type: 'dayk'}, p2: {type: 'minute'}}
const identity = {panelId: 'p1', layoutId: 'L1', panelType: 'dayk'}

// 1. 正常放大中：不退出
eq(shouldExitMaximized(identity, layout, panels, 'board'), false, '容器/布局/类型都没变时不退出')
eq(shouldExitMaximized(null, layout, panels, 'board'), false, '本来没放大就不退出')

// 2. 四个自动退出条件
eq(shouldExitMaximized(identity, layout, panels, 'settings'), true, '切到非画布页退出')
eq(shouldExitMaximized(identity, {...layout, id: 'L2'}, panels, 'board'), true, '切布局退出')
eq(shouldExitMaximized(identity, {id: 'L1', items: [{i: 'p2'}]}, panels, 'board'), true, '格子在布局里没了退出')
eq(shouldExitMaximized(identity, layout, {p2: panels.p2}, 'board'), true, '容器实例被删退出')
eq(shouldExitMaximized(identity, layout, {p1: {type: 'minute'}, p2: panels.p2}, 'board'), true, '同一格换了组件退出')

// 3. 空白容器也是真实类型：null 与 null 相等，不算换组件
eq(
  shouldExitMaximized({panelId: 'p1', layoutId: 'L1', panelType: null}, layout, {p1: {type: null}, p2: panels.p2}, 'board'),
  false,
  '空白容器类型没变不退出',
)

// 4. 从格子到整窗：translate + scale，origin 由调用方固定为左上
eq(
  fitTransform({left: 100, top: 200, width: 300, height: 150}, {left: 0, top: 0, width: 1200, height: 800}),
  'translate(100px, 200px) scale(0.25, 0.1875)',
  '格子 → 整窗',
)
eq(
  fitTransform({left: 100, top: 200, width: 300, height: 150}, {left: 40, top: 60, width: 600, height: 300}),
  'translate(60px, 140px) scale(0.5, 0.5)',
  '带偏移的目标矩形',
)
eq(fitTransform({left: 0, top: 0, width: 0, height: 10}, {left: 0, top: 0, width: 100, height: 100}), null, '源矩形没有面积不编造动画')
eq(fitTransform({left: 0, top: 0, width: 10, height: 10}, {left: 0, top: 0, width: 0, height: 100}), null, '目标矩形没有面积不编造动画')

// 5. 开/关状态机：打开记录 id/布局/组件与开场矩形；关闭先 marking，再清空
const opened = openedMaximize('p1', 'L1', 'dayk', {left: 10, top: 20, width: 300, height: 150})
eq(opened.panelId, 'p1', '打开记录容器')
eq(opened.layoutId, 'L1', '打开记录布局')
eq(opened.panelType, 'dayk', '打开记录组件类型')
eq(opened.closing, false, '打开时不在关闭中')
eq(opened.from?.width, 300, '打开记录开场矩形')
const closing = closingMaximize(opened)
eq(closing.closing, true, '关闭请求先置 closing')
eq(closing.panelId, 'p1', '缩回动画期间仍保留 id，格子还在整窗')
eq(closingMaximize(closing), closing, '重复关闭请求保持同一份状态')
eq(closedMaximize(), MAXIMIZE_CLOSED, '关闭完成回到空状态')
eq(MAXIMIZE_CLOSED.panelId, null, '空状态没有容器')

console.log(`PASS maximizeModel: ${n} 条断言全部通过`)
