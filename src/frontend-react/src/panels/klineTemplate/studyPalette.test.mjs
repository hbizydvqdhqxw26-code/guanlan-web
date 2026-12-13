import {test} from 'node:test'
import assert from 'node:assert/strict'
import {studyLinePoints} from './studyPalette.ts'

test('both canvases hide the outgoing stroke across missing samples and preserve valid zeros', () => {
  const values = [1, 0, null, NaN, 3, 4]
  assert.deepEqual(studyLinePoints([1, 2, 3, 4, 5, 6], i => values[i]), [
    {time: 1, value: 1}, {time: 2, value: 0, color: 'transparent'},
    {time: 5, value: 3}, {time: 6, value: 4},
  ])
})
