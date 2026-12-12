import assert from 'node:assert/strict'
import test from 'node:test'
import {normalizeCode} from '../../lib/format.ts'
import {resolveSuperchartStarToggle} from './starToggle.ts'

test('超级图表星标仅在库里有旧键 hk700 时判定为已加自选并删除 hk700，而非误加 hk00700', () => {
  const decision = resolveSuperchartStarToggle('hk700', [{code: 'hk700', alarmPrice: 310}], normalizeCode)
  assert.deepEqual(decision, {action: 'remove', code: 'hk700'})
})

test('超级图表以规范键 hk00700 点击星标时若库中只存 hk700 则移出 hk700', () => {
  const decision = resolveSuperchartStarToggle('hk00700', [{code: 'hk700'}], normalizeCode)
  assert.deepEqual(decision, {action: 'remove', code: 'hk700'})
})

test('hk700 与 hk00700 并存时，星标精确匹配传入键，不误删另一条别名行', () => {
  const rows = [{code: 'hk700'}, {code: 'hk00700'}]
  assert.deepEqual(resolveSuperchartStarToggle('hk700', rows, normalizeCode), {action: 'remove', code: 'hk700'})
  assert.deepEqual(resolveSuperchartStarToggle('hk00700', rows, normalizeCode), {action: 'remove', code: 'hk00700'})
})

test('不在自选中的代码点击星标时按规范键加入自选', () => {
  const decision = resolveSuperchartStarToggle('300750', [{code: 'sh600519'}], normalizeCode)
  assert.deepEqual(decision, {action: 'add', code: 'sz300750'})
})
