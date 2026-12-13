import test from 'node:test'
import assert from 'node:assert/strict'
import {boardRelationship} from './relationship.ts'

test('板块关系图按口径选择横轴，两种涨幅不互相填补', () => {
  const row = {code: 'BK1244', name: '小家电'}
  const quote = {indexChangePct: 4.08, memberMedianPct: -0.6, mainPct: -8.32, share: 35}
  const point = (values, aggregate) => boardRelationship([{...row, quote: values}], aggregate).points[0]
  assert.equal(point(quote, false).x, 4.08)
  assert.equal(point(quote, true).x, -0.6)
  assert.equal(point({...quote, indexChangePct: null}, false), undefined)
  assert.equal(point({...quote, memberMedianPct: null}, true), undefined)
})
