import {test} from 'node:test'
import assert from 'node:assert/strict'
import {saveKlineRange, rangeOnKlineUpdate, approachesKlineHistoryEdge} from './historyPagination.ts'

const slots = (start, length) => Array.from({length}, (_, i) => ({
  day: '2026-12-11', time: '10:' + String(start + i).padStart(2, '0'),
}))

test('history preserves timestamps and fractional zoom on prepend and rolling refresh', () => {
  const old = saveKlineRange('stock', {from: 3.25, to: 10.75}, slots(10, 20))
  assert.deepEqual(rangeOnKlineUpdate(old, slots(0, 30)), {from: 13.25, to: 20.75})
  assert.deepEqual(rangeOnKlineUpdate(old, slots(11, 20)), {from: 2.25, to: 9.75})
  assert.deepEqual(rangeOnKlineUpdate(old, slots(10, 21)), {from: 3.25, to: 10.75})
  assert.equal(approachesKlineHistoryEdge(3.25, 15), true)
  assert.equal(approachesKlineHistoryEdge(4, 3.25), false)
})

test('tail follows an appended bar and keeps its right margin at fixed count', () => {
  const old = saveKlineRange('stock', {from: 8.5, to: 21.5}, slots(10, 20))
  assert.deepEqual(rangeOnKlineUpdate(old, slots(10, 21)), {from: 9.5, to: 22.5})
  assert.deepEqual(rangeOnKlineUpdate(old, slots(11, 20)), {from: 8.5, to: 21.5})
})
