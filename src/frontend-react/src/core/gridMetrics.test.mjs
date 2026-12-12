import assert from 'node:assert/strict'
import {test} from 'node:test'
import {GRID_GAP, colWidthFor, contentHeightPx, rowHeightFor, spanForPx, visibleRows} from './gridMetrics.ts'

test('canvas and stage use their respective minimum row heights and the same flooring formula', () => {
  assert.equal(GRID_GAP, 8)
  assert.equal(rowHeightFor(550, 24), 14)
  assert.equal(rowHeightFor(550, 24, 10), 14)
  assert.equal(rowHeightFor(500, 24, 14), 14)
  assert.equal(rowHeightFor(500, 24, 10), 12)
  assert.equal(rowHeightFor(300, 24, 10), 10)
  assert.equal(rowHeightFor(0, 24), 14)
  assert.equal(rowHeightFor(-8, 24, 10), 10)
  assert.equal(rowHeightFor(101, 4, 10, 4), 20)
})

test('column widths include the outside gaps and remain nonnegative', () => {
  assert.equal(colWidthFor(103, 3), 71 / 3)
  assert.equal(colWidthFor(100, 3, 4), 28)
  assert.equal(colWidthFor(32, 3), 0)
  assert.equal(colWidthFor(0, 3), 0)
  assert.equal(colWidthFor(-10, 3), 0)
  assert.equal(colWidthFor(100, 0), 0)
  assert.equal(colWidthFor(100, -1), 0)
})

test('pixel spans round up across cell gaps with a minimum of one cell', () => {
  assert.equal(spanForPx(10, 10), 1)
  assert.equal(spanForPx(11, 10), 2)
  assert.equal(spanForPx(28, 10), 2)
  assert.equal(spanForPx(29, 10), 3)
  assert.equal(spanForPx(24, 10, 4), 2)
  assert.equal(spanForPx(0, 0), 1)
  assert.equal(spanForPx(-20, 10), 1)
  assert.equal(spanForPx(30, -8), 1)
  assert.equal(spanForPx(30, -9), 1)
})

test('content height accounts for both outside gaps', () => {
  assert.equal(contentHeightPx(3, 14), 74)
  assert.equal(contentHeightPx(3, 10, 4), 46)
  assert.equal(contentHeightPx(0, 14), 8)
})

test('visible rows use the canvas scroll boundaries and clamp to the existing grid', () => {
  assert.deepEqual(visibleRows(0, 52, 8, 14), {first: 0, last: 1})
  assert.deepEqual(visibleRows(0, 53, 8, 14), {first: 0, last: 2})
  assert.deepEqual(visibleRows(21, 45, 8, 14), {first: 0, last: 2})
  assert.deepEqual(visibleRows(22, 45, 8, 14), {first: 1, last: 2})
  assert.deepEqual(visibleRows(22, 0, 8, 14), {first: 1, last: 1})
  assert.deepEqual(visibleRows(-12, 4, 8, 14), {first: 0, last: 0})
  assert.deepEqual(visibleRows(900, 40, 8, 14), {first: 7, last: 7})
  assert.deepEqual(visibleRows(22, 18, 5, 10, 4), {first: 1, last: 2})
  assert.deepEqual(visibleRows(10, 80, 0, 14), {first: 0, last: -1})
  assert.deepEqual(visibleRows(10, 80, -2, 14), {first: 0, last: -1})
})
