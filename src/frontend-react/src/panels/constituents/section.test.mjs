import {test} from 'node:test'
import assert from 'node:assert/strict'
import {pageFromPacket, sortRows} from './packet.ts'
import {bindRank, groupAfterSymbol, rankVersion} from '../../commands/linkRules.ts'

test('last quote stays visible but does not rank or enter a price bucket', () => {
  const rows = pageFromPacket({status:'partial',data:{rows:[
    {code:'000001',price:109,change_pct:9,updated:false,tradeTime:'2026-12-11 10:59:00',band:6},
    {code:'000002',price:100,change_pct:0,updated:true,band:3},
    {code:'000003',price:null,updated:false}
  ]}}).rows
  const ranked = sortRows(rows, 'changePercent')
  assert.deepEqual(ranked.map(x=>x.price), [100,109,null])
  assert.equal(ranked[1].lastTime,'2026-12-11 10:59:00')
  assert.equal(ranked[1].band,undefined)
  assert.equal(ranked[0].band,3)
})

test('link uses the selected ranking version across an in-flight update then resumes live', () => {
  const sym={code:'sz000001'}
  bindRank(sym,'v1','v2')
  const link=groupAfterSymbol(undefined,sym)
  assert.equal(rankVersion(link.symbol,'v2'),'v1')
  assert.equal(rankVersion(link.symbol,'v3'),undefined)
  assert.equal(rankVersion({...sym},'v2'),undefined)
  assert.equal(rankVersion(JSON.parse(JSON.stringify(link)).symbol,'v2'),undefined)
})

test('membership follows explicit statistical eligibility independently of update badges',()=>{
  const rows=pageFromPacket({status:'partial',data:{rows:[
    {code:'000001',price:5,change_pct:1,updated:false,comparable:true,band:4},
    {code:'000002',price:9,change_pct:5,updated:true,comparable:false,band:5},
  ]}}).rows
  assert.deepEqual(rows.map(r=>r.band),[4,undefined])
})
