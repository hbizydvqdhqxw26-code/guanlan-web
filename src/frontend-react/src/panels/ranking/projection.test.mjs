import assert from 'node:assert/strict'
import test from 'node:test'
import { PAGE_SIZE, rankRows, stockFields, stockOrder } from './projection.ts'

test('行情按完整范围提供七项排序，字段仅在第 81 行有值也保留', () => {
  const rows = Array.from({ length: 81 }, (_, i) => ({ code: String(100000 + i), amount: 81 - i }))
  Object.assign(rows[80], { close: 10, pct: 0, turn: 0, ratio: 0, volume_ratio_rt: 1.5, float_mv: 800000 })
  const options = stockFields(rows)
  assert.deepEqual(options.map((o) => o.value), ['price', 'change_pct', 'turnover', 'volume_ratio_rt', 'volume_ratio', 'amount', 'float_mv'])
  assert.deepEqual(stockOrder(options), { field: 'amount', ascending: false })
  for (const { value } of options) {
    const result = rankRows([...rows], { field: value, ascending: true }, false)
    assert.equal(result.slice(0, PAGE_SIZE)[0].code, '100080')
    assert.equal(result.slice(PAGE_SIZE).length, 1)
  }
})

test('双向排序保留真实零，缺值置尾，数值相等或同为空时按代码升序', () => {
  const rows = [null, 0, undefined, 2, 0, -1].map((pct, i) => ({ code: String(i), pct })).reverse()
  for (const ascending of [true, false]) {
    const sorted = rankRows([...rows], { field: 'change_pct', ascending }, false)
    assert.equal(sorted.map((r) => r.code).join(''), ascending ? '514302' : '314502')
  }
})

test('回放临时使用成交额降序，盘中有股本即可用换手和市值', () => {
  const pref = { field: 'float_mv', asc: true }
  const replay = { close: 20, pct: 1, amount: 100, ratio: null, turn: null, float_mv: null }
  const live = { ...replay, turn: 2.1, float_mv: 10000000 }
  const options = stockFields([replay])
  assert.deepEqual(options.map((o) => o.value), ['price', 'change_pct', 'amount'])
  assert.deepEqual(stockOrder(options, pref.field, pref.asc), { field: 'amount', ascending: false })
  assert.deepEqual(stockOrder(stockFields([live]), pref.field, pref.asc), { field: 'float_mv', ascending: true })
  assert.deepEqual(stockFields([live]).map((o) => o.value), ['price', 'change_pct', 'turnover', 'amount', 'float_mv'])
})

test('资金按净额方向排，异动按日内回落深度排', () => {
  const rows = [{ code: 'A', net: -10, fromHigh: -5 }, { code: 'B', net: 10, fromHigh: -8 }]
  const order = { field: 'main_net', ascending: true }
  assert.equal(rankRows([...rows], order, false)[0].code, 'A')
  assert.equal(rankRows([...rows], { ...order, ascending: false }, false)[0].code, 'B')
  assert.equal(rankRows([...rows], order, true)[0].code, 'B')
})

test('本轮未更新的个股保留原价，升降序均排在本轮样本之后', () => {
  const rows = [{code: 'a', close: 99, updated: false}, {code: 'b', close: 2}, {code: 'c', close: 3, updated: true}]
  for (const ascending of [true, false]) {
    const sorted = rankRows([...rows], {field: 'price', ascending}, false)
    assert.equal(sorted.at(-1), rows[0])
    assert.equal(sorted[0].code, ascending ? 'b' : 'c')
  }
})
