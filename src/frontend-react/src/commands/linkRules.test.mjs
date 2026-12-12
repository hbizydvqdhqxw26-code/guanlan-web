import assert from 'node:assert/strict'
import {groupAfterSymbol, symbolChangeIsNoop} from './linkRules.ts'

// 运行：node --experimental-strip-types src/commands/linkRules.test.mjs
// 对应 WB-BOARD-LINK-CHAIN-FE 验收 d：点个股不清 sector（R-WB-124/125），
// 以及「什么动作改变板块」只剩 link.setSector 一处（R-WB-127）。

let n = 0
function eq(actual, expected, msg) {
  assert.deepEqual(actual, expected, msg)
  n++
}

const bank = {bk: 'BK0475', name: '银行'}
const group = {symbol: {code: 'BK0475', name: '银行', type: 'sector'}, sector: bank}

// 1. Router 指定用例：点了一次板块（组里挂着板块）再点自选里的一只个股 → 板块必须留着
const after = groupAfterSymbol(group, {code: 'sh600519', name: '贵州茅台', type: 'stock'})
eq(after.sector, bank, '点个股不清板块（成分股表不会因此消失）')
eq(after.symbol, {code: 'sh600519', name: '贵州茅台', type: 'stock'}, '标的换成点的那只')
eq(group.sector, bank, '入参未被修改')
eq(group.symbol.code, 'BK0475', '入参标的未被修改')

// 2. 本来没板块：点个股不凭空造板块，也不报错
eq(groupAfterSymbol({symbol: null, sector: null}, {code: 'sz300750'}).sector, null, '无板块仍是 null')
eq(groupAfterSymbol(undefined, {code: 'sz300750'}).sector, null, '组不存在也不崩')

// 3. 点另一只「属于别的板块」的个股：也不换板块（2026-11-09 02:20 主 Worker 裁定，语义「不换」）
const other = groupAfterSymbol({symbol: {code: 'sh600519', name: '贵州茅台', type: 'stock'}, sector: bank},
  {code: 'sz000858', name: '五粮液', type: 'stock'})
eq(other.sector, bank, '点白酒股不把组板块改成白酒——板块只由 link.setSector 换')

// 4. 板块本身当标的（type='sector'）：板块跟着这只板块走，免得标的是 A、成分股还挂着 B
const switched = groupAfterSymbol(group, {code: 'BK0428', name: '新能源', type: 'sector'})
eq(switched.sector, {bk: 'BK0428', name: '新能源'}, '板块当标的时板块同步')

// 5. 同一只再点一次＝没变（R-WB-023 不记操作）
eq(symbolChangeIsNoop(group, {code: 'BK0475', name: '银行', type: 'sector'}, {code: 'BK0475', name: '银行'}), true,
  '标的、板块、选中都没变 → 不记')
eq(symbolChangeIsNoop(group, {code: 'sh600519', name: '贵州茅台', type: 'stock'}, {code: 'sh600519', name: '贵州茅台'}), false,
  '标的变了 → 记')
eq(symbolChangeIsNoop({symbol: {code: 'sh600519', name: '贵州茅台', type: 'stock'}, sector: null},
  {code: 'sh600519', name: '贵州茅台', type: 'stock'}, {code: 'sh600519', name: '贵州茅台'}), true, '同标的同空板块 → 不记')
eq(symbolChangeIsNoop(group, {code: 'BK0475', name: '银行', type: 'sector'}, {code: 'sz300750', name: '宁德时代'}), false,
  '全局选中不同 → 记')
eq(symbolChangeIsNoop({symbol: {code: 'sh600519', name: '贵州茅台', type: 'stock'}, sector: null},
  {code: 'sh600519', name: '贵州茅台', type: 'stock'}, null), false, '没有选中记录 → 记')

// 6. name 缺省与类型缺省：按 stock 比较，name 未给时不与 name 有值判等
eq(symbolChangeIsNoop({symbol: {code: 'sh600519', name: '贵州茅台', type: 'stock'}, sector: null},
  {code: 'sh600519'}, {code: 'sh600519'}), false, '同代码但 name 由有变无 → 记')

console.log(`PASS commands.linkRules: ${n} 条断言全部通过`)
