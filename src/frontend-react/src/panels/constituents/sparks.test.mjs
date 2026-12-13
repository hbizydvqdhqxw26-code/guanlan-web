import assert from 'node:assert/strict'
import test from 'node:test'
import {overlaySeries, priceSeries} from './sparks.ts'
import {minutePct, minuteScale, minuteSlots} from '../../lib/minuteSeries.ts'

test('同组分时独立处理缺参考价、无成交和异日记录，不混用价格与百分比', () => {
  const date = '2026-12-11'
  const group = {items: [
    {code: 'a', date, points: [{time: '09:30', price: 11, pct: 0}, {time: '09:31', price: 12}]},
    {code: 'b', date, pre_close: 10, points: [{time: '09:30', price: 11, pct: 10}]},
    {code: 'c', date, pre_close: 10, points: []},
    {code: 'd', date, pre_close: null, points: [{time: '2026-12-10 10:00', price: 90}]},
  ]}
  const pct = overlaySeries(group, '20261211')
  const prices = priceSeries(group, '20261211')
  assert.deepEqual([...pct.keys()], ['b'])
  assert.equal(pct.get('b')[0].y, 10)
  assert.deepEqual([...prices.keys()], ['a'])
  assert.deepEqual(prices.get('a').slice(0, 3).map(p => p.y), [11, 12, null])
})

test('无参考价时保留绝对价格和成交量，不生成涨幅或昨收基准', () => {
  const series = {preClose: null, points: [{t: '11:30', price: 15, volume: 70}, {t: '13:01', price: 14, volume: 80}]}
  const scale = minuteScale(series)
  assert.equal(scale.hasPreClose, false)
  assert.equal(minutePct(14, series.preClose), null)
  assert.deepEqual(minuteSlots(series).slice(120, 122).map(p => [p.price, p.volume]), [[15, 70], [14, 80]])
})
