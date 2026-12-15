const {chromium}=require(process.env.PW || 'playwright')
const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const [, ,base,order,exe]=process.argv
const shuffled=order==='true'
;(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking']})
 try {
 const page=await browser.newPage({viewport:{width:2360,height:1510}})
 page.setDefaultTimeout(8000)
 const errors=[];page.on('pageerror',e=>errors.push(String(e)))
 const panel=name=>page.locator('[data-panel="'+name+'"]').first()
 await page.goto(base,{waitUntil:'domcontentloaded'})
 await page.getByText('盘中盯盘',{exact:true}).first().click()
 await panel('分时').waitFor()
 await page.getByText('行情排行',{exact:true}).first().click()
 const request=async(route,args={})=>{
  const res=await page.request.get(base+'/api/'+route,{params:args})
  const web=await res.json()
  assert(res.ok(),JSON.stringify(web).slice(0,120))
  const cli=JSON.parse(execFileSync(exe,[route,...Object.entries(args).map(([k,v])=>k+'='+v)],{encoding:'utf8',maxBuffer:4194304}))
  assert.deepEqual(cli,web,route+' CLI differs from HTTP')
  return web
 }
 const times=['14:59','15:00','15:02','15:10','15:15','15:20','15:30','15:40','16:00','16:10','16:15']
 let captured
const original=await page.evaluate(()=>performance.timeOrigin)
 for (let k=0;k<times.length;k++) {
  const time=times[k]
  if(k>0){
   const res=await page.request.post(base+'/advance?step='+k)
   assert(res.ok())
   const notice=await res.json()
   if(k>=6)assert.equal(notice.sync,'maintenance')
  }
  const obs=await request('observe',{panels:'1'})
  const tab=await request('desk',{view:'stocks'})
  const pinned=tab.asof?{asof:tab.asof}:{}
  const members=await request('desk',{view:'members',board:'BK1033.DC',...pinned})
  const watch=await request('screen',{view:'table',fields:'code,price,change_pct,amount',codes:'300750.SZ',...pinned})
  if(k===0){
  captured=JSON.parse(execFileSync(exe,['archive','save=1','date='+obs.date,'asof='+tab.asof,'codes=300750.SZ','fields=code,name,price,change_pct'],{encoding:'utf8'}))
  assert.equal(captured.count,1)
  assert.equal(captured.observation.version,tab.asof)
  assert.equal(captured.observation.kind,'original')
  assert.equal(captured.observation.marketAt,'2026-12-14 14:59:00')
  assert.equal(captured.observation.acquiredAt,'2026-12-14 14:59:20.000')
}
const ranked=tab.rows.find(r=>r.code==='300750.SZ')
  for(const row of [members.packet.data.rows[0],watch.rows[0]]){
   assert.deepEqual([row.code,row.price,row.change_pct,row.amount],[ranked.code,ranked.close,ranked.pct,ranked.amount],time)
  }
  const minute=await request('desk',{view:'minute',code:'300750.SZ'})
  const ix=obs.indices[0],sent=obs.emotion
  const price=c=>tab.rows.find(r=>r.code===c).close
  const a=k>=(shuffled?7:3)?11:10.7,b=k>=9?208:k>=8?205:k>=4?204:k>=2?203:202
  const pool=k>=(shuffled?5:4), history=k>=(shuffled?4:5)
  const index=k>=(shuffled?3:7)?4002.50:k>=2?4001.23:4000, line=k>=10?208:history?205:202
  const funds=k>=(shuffled?4:3)
  const avg=k>=10?205:history?203.5:202
  assert.deepEqual([price('000001.SZ'),price('300750.SZ'),ix.close,minute.minuteClose,minute.rows.at(-1).avg,sent.ztCount,sent.yztCount],[a,b,index,line,avg,+pool,2],time)
  if(k)assert(obs.lastObservation || obs.at)
  if(pool){
   const screen=await request('screen',{view:'table',fields:'code,in_zt,in_yzt,promoted,main_net',sort:'code',order:'asc'})
   assert.deepEqual(screen.rows.map(r=>r.promoted),[true,false])
   assert.equal(screen.rows[1].main_net,43210000)
   assert.equal(sent.zt[0].close,a)
   assert.equal(sent.yzt.find(r=>r.code==='300750.SZ').pct,(b-200)/2)
  }
  if(funds)assert.equal((await request('flow')).rows[0].net,43210000)
  if(history){
   const chart=await request('chart',{code:'300750.SZ',period:'1',studies:'{"ma":{"p1":2}}'})
   assert.equal(chart.series.ma.s1.at(-1),avg)
  }
  if(k>=2){
   const trend=await request('trend',{panels:'1'})
   assert.equal(trend.indices[0].price,index)
   if(k>=3)assert.equal(trend.indices[0].points.at(-1)?.price,3998)
   else assert.equal(trend.indices[0].points.length,0)
   assert.equal(trend.amount.last_time,'15:00')
   assert.equal(trend.amount.today_total,2468)
  }
  if(k>=9)assert.equal(sent.premium,7)
  const expected={
   '大盘温度':[index.toLocaleString('en-US',{minimumFractionDigits:2}),...(index===4001.23?['0.00%']:[])],
   '行情排行':[a.toFixed(2),b.toFixed(2),((b-200)/2).toFixed(2)+'%'],
   '分时':[line.toFixed(2),avg.toFixed(2),history?'15:00':'14:59'],
   '短线情绪':['昨板 2 家','可比 '+sent.premiumBase+'/2',pool?'晋级 50.0%':'触板未封',...(k>=9?['溢价 7.00%']:[])],
   '涨跌分布':[obs.market.median.toFixed(2)+'%'],
   '资金流向':funds?['宁德时代','4321']:['宁德时代'],
   '板块成分股':['宁德时代'],
   '板块排行':['电池'],
   '异动观察':['高点回落']
  }
  try{
   await page.waitForFunction(expected=>Object.entries(expected).every(([name,values])=>{
    const panel=document.querySelector('[data-panel="'+name+'"]')
    return panel && values.every(v=>panel.innerText.includes(v))
   }),expected,{timeout:5500})
   if(a===11&&k<8)await page.getByText(/正式样本 1\/2/).first().waitFor({timeout:3000})
  }catch(e){
   for (const [name,values] of Object.entries(expected)){
    const text=await panel(name).innerText()
    const missing=values.filter(v=>!text.includes(v))
    if(missing.length)console.log(time,name,missing,text.replace(/\s+/g,' ').slice(0,300))
   }
   throw e
  }
  if(k===0 && !shuffled){
   // Freeze only the HTTP ranking response. The linked charts have already
   // received the next SSE version when the visible old row is clicked.
   let release
   const gate=new Promise(resolve=>{release=resolve})
   const blocked=page.waitForRequest(r=>{
    const u=new URL(r.url())
    return u.searchParams.get('view')==='stocks'&&u.searchParams.has('asof')&&u.searchParams.get('asof')!==tab.asof
   })
   const hold=async route=>{
    const q=new URL(route.request().url()).searchParams
    if(q.get('view')==='stocks'&&q.get('asof')!==tab.asof)await gate
    await route.continue()
   }
   await page.route('**/api/desk?*',hold)
   try{
    const next=await (await page.request.post(base+'/tick')).json()
    assert(tab.asof && next.at && next.at!==tab.asof,JSON.stringify([tab.asof,next.at]))
    console.log('ranking vs next',tab.asof,next.at)
    await blocked
    const pin=async (name,code,stamp)=>{
     const received=page.waitForResponse(r=>{
      const u=new URL(r.url())
      return u.searchParams.get('view')==='minute'&&u.searchParams.get('code')===code
     })
     await panel('行情排行').locator('tbody tr').filter({hasText:name}).first().click()
     const r=await received
     assert.equal(new URL(r.url()).searchParams.get('asof'),stamp)
     const minute=await r.json()
     assert.equal(minute.at,stamp,JSON.stringify(minute).slice(0,400))
    }
    await pin('平安银行','000001.SZ',tab.asof)
    console.log('pinned ranking click while SSE advances',tab.asof,next.at)
   }finally{
    release()
    await page.unrouteAll({behavior:'wait'})
   }
   await panel('行情排行').locator('tbody tr').filter({hasText:'宁德时代'}).first().click()
  }
  assert.equal(await page.evaluate(()=>performance.timeOrigin),original)
  console.log(time,'CLI HTTP Chrome',a,b,index,line,avg,sent.premiumBase)
 }
 const saved=await request('archive',{date:captured.date,id:captured.id})
assert.equal(saved.rows[0].price,202)
const tape=await request('archive',{date:captured.date})
assert(tape.rows.length && tape.rows[0].acquiredAt && tape.rows[0].marketAt)
await page.getByRole('button',{name:'观察归档'}).click()
const dialog=page.getByRole('dialog')
await dialog.getByText(tape.rows[0].version,{exact:true}).first().waitFor()
await dialog.getByLabel('留存内容').selectOption(captured.id)
await dialog.getByText('202',{exact:true}).waitFor()
assert((await dialog.innerText()).includes(captured.observation.version))
await dialog.getByLabel('关闭弹窗').click()
await page.getByText('股票筛选',{exact:true}).first().click()
const screener=panel('股票筛选')
await screener.getByRole('button',{name:'处理筛选结果'}).click()
const written=page.waitForResponse(r=>r.url().includes('/api/archive?')&&r.request().method()==='POST')
await page.getByRole('button',{name:/保存全部命中研究截面/}).click()
const fresh=await (await written).json()
assert(fresh.id,JSON.stringify(fresh))
const closed=await request('archive',{date:fresh.date,id:fresh.id})
assert.equal(closed.rows.find(r=>r.code==='300750.SZ').price,208)
assert.equal(closed.observation.kind,'close')
assert.equal(closed.observation.marketAt,'2026-12-14 15:00:00')
assert.equal(closed.observation.acquiredAt,'2026-12-14 16:10:20')
assert.equal(await page.evaluate(()=>performance.timeOrigin),original)
console.log('G12 CLI 202, Chrome 208, HTTP immutable, observations',tape.count)
assert.deepEqual(errors,[])
 } finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
