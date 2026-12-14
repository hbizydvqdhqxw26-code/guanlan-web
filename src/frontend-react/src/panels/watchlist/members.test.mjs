import test from 'node:test'
import assert from 'node:assert/strict'
import { members, boardQuery } from './members.ts'
import { queryClient } from '../../core/queryClient.ts'
import { defaults } from '../screener/model.ts'

const board = { id: 'b', name: '三信号', screen: { ...defaults, scope: { kind: 'group', groupId: 'g' } } }
test('保留分组引用，空组不回落到市场，删组后停止查询', async () => {
  assert.throws(() => boardQuery(board, []), /不存在/)
  const empty = boardQuery(board, [{ id: 'g', codes: [] }])
  assert.equal(empty, null)
  const p = boardQuery(board, [{ id: 'g', codes: ['600000.SH', '000001.SZ'] }])
  assert.equal(p.codes, '000001.SZ,600000.SH')
  assert.equal(p.fields, 'code,name')
  assert.equal(p.limit, '6000')
})
test('成员版本共用、不同板块串行、失败可重试、回放和实时隔离', async (t) => {
  const params = boardQuery({ ...board, screen: defaults }, [])
  const date = '20261211'
  const v1 = { date, asof: '11:00:01' },
    v2 = { date, asof: '11:00:02' }
  let calls = 0,
    active = 0,
    peak = 0,
    fail = false
  t.after(() => queryClient.clear())
  t.mock.method(globalThis, 'fetch', async (input) => {
    const q = new URL(input, 'http://localhost').searchParams
    const asof = q.get('asof') ?? undefined
    const rows = asof === v1.asof ? [{ code: '300750.SZ' }] : []
    ++calls
    peak = Math.max(peak, ++active)
    await new Promise((r) => setTimeout(r, 12))
    --active
    return Response.json({
      date,
      asof,
      live: !!asof,
      replay: !asof,
      cutoff: q.get('until') || '11:00',
      offset: 0,
      limit: 6000,
      rows,
      count: rows.length,
      unknown: 1,
      error: fail ? '行情未就绪' : undefined,
    })
  })
  const [a, b] = await Promise.all([members(params, v1), members(params, v1), members({ ...params, venue: 'SZ' }, v1)])
  assert.equal(calls, 2)
  assert.equal(peak, 1)
  assert.deepEqual(a, b)
  assert.equal(a.unknown, 1)
  fail = true
  await assert.rejects(members(params, v2), /未就绪/)
  fail = false
  assert.deepEqual((await members(params, v2)).codes, [])
  assert.deepEqual((await members(params, { date, until: '11:00' })).codes, [])
  assert.deepEqual((await members(params, v1)).codes, ['300750.SZ'])
  assert.equal(calls, 5)
})
