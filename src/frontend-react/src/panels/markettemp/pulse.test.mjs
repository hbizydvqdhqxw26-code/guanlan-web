import assert from 'node:assert/strict'
import test from 'node:test'
import {amountProjection, indexPctSeries, medianSlots, pulseReading, ratioSlots, volumeRatioSeries} from './pulse.ts'
import {pulseSeries} from '../../core/pulseSeries.ts'

const amount = {
  today: [{t: '09:31', cum: 100}, {t: '09:32', cum: 220}, {t: '09:33', cum: 300}],
  prev: [{t: '09:31', cum: 200}, {t: '09:32', cum: 200}, {t: '09:33', cum: 0}],
  todayTotal: 300, prevTotal: 1000, prevAtNow: 250, todayDate: '2026-11-13', prevDate: '2026-11-12',
}

test('量能：预估全天 = 今天累计 ÷ 昨日同刻 × 昨日全天；今天分时没到不估', () => {
  assert.deepEqual(amountProjection(amount), {projected: 1200, ratio: 1.2, prevTotal: 1000})
  assert.equal(amountProjection({...amount, todayDate: '2026-11-12'}), null)
  assert.equal(amountProjection({...amount, prevAtNow: 0}), null)
  assert.deepEqual(volumeRatioSeries(amount).map(p => p.x), [], '开盘头 5 分钟不画')
  const s = volumeRatioSeries(amount, 0)
  assert.deepEqual(s.map(p => p.x), [1, 2, 3])
  assert.deepEqual(s.map(p => (p.y == null ? null : +p.y.toFixed(6))), [-50, 10, null], '昨日同分钟为 0 是未知，不是无穷')
})

test('指数涨幅与留存曲线：钟点换横坐标，未知保持 null', () => {
  assert.deepEqual(indexPctSeries([{t: '09:31', price: 101}, {t: '09:32', price: null}], 100).map(p => p.y && +p.y.toFixed(6)), [1, null])
  assert.ok(indexPctSeries([{t: '09:31', price: 101}], null).every(p => p.y == null))
  assert.deepEqual(pulseSeries([{time: '10:05', up: 3000}, {time: '13:05', up: null}], 'up'), [{x: 35, y: 3000}, {x: 125, y: null}])
  assert.deepEqual(pulseSeries(null, 'up'), [])
})

test('量与价的读法：指数与中位数背离、量价背离', () => {
  assert.deepEqual(pulseReading(1.5, 0.2, 15), ['指数强于多数股票 1.3 个点（权重在拉指数）', '比昨日同刻放量 15%'])
  assert.deepEqual(pulseReading(-0.5, 0.8, 12), ['多数股票强于指数 1.3 个点', '放量下跌'])
  assert.deepEqual(pulseReading(0.6, 0.3, -20), ['缩量上涨'])
  assert.deepEqual(pulseReading(null, 0.3, null), [])
})

test('量能比按槽位：开盘头 5 个槽位不画，昨日为 0 是未知；中位数落到对应槽位', () => {
  const r = ratioSlots([1, 1, 1, 1, 1, 120, 50, 7], [1, 1, 1, 1, 1, 100, 0, null])
  assert.deepEqual(r.map(v => (v == null ? null : +v.toFixed(6))), [null, null, null, null, null, 20, null, null])
  const slots = ['09:30', '09:35', '09:40']
  assert.deepEqual(medianSlots([{time: '09:35', median: 0.4}, {time: '09:40', median: null}, {time: '10:00', median: 1}], t => {
    const i = slots.indexOf(t)
    return i < 0 ? undefined : i
  }, 3), [null, 0.4, null])
})

import {displaySeries} from '../../views/series.ts'
test('dense session retains observed extremes and final print at adaptive density', () => {
  const raw=Array.from({length:240*12},(_,i)=>({x:i/12,y:i===4?6000:i===5?1:2200+i%17}))
  const compact=displaySeries(raw,480)
  assert.equal(compact.length,240)
  assert.equal(compact[0].low,1)
  assert.equal(compact[0].high,6000)
  assert.equal(compact.at(-1).y,raw.at(-1).y)
  assert.ok(displaySeries(raw,1560).length>compact.length)
})
test('no lunch, after-close or outage segment is invented',()=>{
 const a=pulseSeries(['10:01:10','10:07:20','12:11:01','13:22:10','15:00:00','15:02:17'].map((time,i)=>({time,up:i})), 'up')
 assert.deepEqual(displaySeries(a,450).map(p=>p.y),[0,null,1,null,3,null,4])
})
