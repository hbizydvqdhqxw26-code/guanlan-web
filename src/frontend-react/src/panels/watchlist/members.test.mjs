import test from 'node:test'
import assert from 'node:assert/strict'
import { members, scopeCodes } from './members.ts'

test('固定分组引用与空组不会扩大范围', () => {
  const scope = { kind: 'group', groupId: 'g' }
  assert.equal(scopeCodes(scope, [], ['other']), undefined)
  assert.deepEqual(scopeCodes(scope, [{id:'g',codes:[]}]), [])
})
test('浏览器只读服务端成员，不按展示列和排序重算，保留待确认', async t => {
  const requests=[]
  t.mock.method(globalThis,'fetch',async input=>{
    const url=new URL(input,'http://localhost')
    requests.push(url)
    return Response.json({date:'20261211',codes:['300750.SZ'],pending:['300750.SZ'],unknown:1,cutoff:url.searchParams.get('until')||'15:00'})
  })
  const board={id:'b',screen:{sort:'fx1',visible:['fx2']}}
  const current=await members(board,{date:'20261211',asof:'10:30:00'})
  assert.deepEqual(current.codes,current.pending)
  await members(board,{date:'20261211',until:'11:00'})
  assert.deepEqual(requests.map(r=>r.pathname+r.search),['/api/watch?members=b&date=20261211','/api/watch?members=b&date=20261211&until=11%3A00'])
})
test('服务端成员缺失时不返回空成功', async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({error:'成员计算中'},{status:422}))
  await assert.rejects(members({id:'b'},{date:'20261211'}),/计算中/)
})
