'use strict'
// The page never reclassifies stocks or computes rates. Drill-down groups
// belong to one immutable observation, including its quote request time.
const isSnapshot = () => ['market','sentiment'].includes(page) && (P.mode==='live'||!P.until&&day===sessionDay&&preferLive)
const rate = (v,n=1) => v==null?'—':num(v,n)+'%'
const levels = n => n===1?'首板':n+'板'
const outcomeNames = {advanced:'晋级',red:'其余上涨',flat:'平盘',green:'其余下跌',limitDown:'跌停'}
let observation, groups, cycleData, pulseData, selectedIndex, frozen, activeList
function pointArgs(){
  return P.mode==='live'?{mode:'live',date:null,asof:observation?.at}:{date:day,until:P.until,asof:observation?.live?observation.at:null}
}
async function showTickerMinutes(code,date,minute){
 const head=title(esc(code)+' · '+dateText(date)+' 分时',btn(icon('x'),'data-close'))
 modal(head+empty('读取个股分时…'))
 const data=await safe(api('minute',{code,date,until:minute==='latest'?null:minute}))
 if(!$('dialog').open)return
 if(data.error){$('#detail').innerHTML=head+empty(data.error);return}
 const rows=data.rows
 $('#detail').innerHTML=head+`<div class="hint">${esc(data.source)}　${rows[0].time} – ${rows.at(-1).time}　现价 ${num(rows.at(-1).close)}　均价 ${num(rows.at(-1).avg)}</div><div id="minuteDetail" style="height:320px"></div>`
 chart('minuteDetail',{xAxis:{...axis,data:rows.map(x=>x.time)},yAxis,series:[line('现价',rows.map(x=>x.close),blue),line('成交均价',rows.map(x=>x.avg),gold)]})
}
function groupBtn(html,name,rows,cls='',date=observation.date,extra=''){
  if(rows==null)return `<span class="${cls}">${html}</span>`
  const i=groups.push({name,rows,date})-1
  return btn(html,`data-sample="${i}" aria-label="${esc(name)}" ${extra}`,cls)
}
const helpLine = (x) => `<div class="hint">${x}</div>`
async function showMembers(group){
  const {name,date}=group
  const id=sequence
  const key=activeList={}
  const header=title(esc(name),btn(icon('x'),'data-close aria-label="关闭"'))
  modal(header+empty('读取样本…'))
  let rows=group.rows
  if(!Array.isArray(rows)&&typeof rows==='object'){
    const s=date===observation.date?observation.emotion:await safe(api('sentiment',{date}))
    if (!$('dialog').open||id!==sequence||activeList!==key)return
    if(!s[rows.pool]){$('#detail').innerHTML=header+empty(s.error||'未取得名单');return}
    rows=rows.level==null?s[rows.pool]:s[rows.pool].filter(r=>r.level===rows.level)
  }
  if(typeof rows==='string'){
    const args=date===observation.date?pointArgs():{date}
    const data=await safe(api('observe',{...args,group:rows}))
    if (!$('dialog').open||id!==sequence||activeList!==key)return
    if(data.error){$('#detail').innerHTML=header+empty(data.error);return}
    rows=data.rows
  }
  const prior=rows.some(r=>r.todayLevel!=null)
  const isLive=isSnapshot()&&date===observation.date
  const target=date
  const minute=group.minute||(date===observation.date?(observation.replay?observation.cutoff:isLive?'latest':''):'')
  const head=header+`<div class="split memberinfo"><span>${dateText(date)} · ${isLive&&!group.minute?'快照 '+observation.end:minute?'截至 '+minute:'盘后'} · <b>${count(rows.length)} 家</b></span><small>${minute?'点股看该时点前的分时':'点股进入当日行情'}</small></div>`
  if(!rows.length){$('#detail').innerHTML=head+empty('该组为 0 家');return}
  const keys=['name','pct','close','amount','level','todayLevel','outcome','first','last','turn'].filter(k=>rows.some(r=>r[k]!=null&&r[k]!==''&&(k!=='level'||r[k]>0)))
  if(!keys.includes('name'))keys.unshift('name')
  if(rows[0].minuteClose!=null)keys.push('minuteClose')
  const traceable = page==='sentiment' && cycleData?.rows?.some(x=>x.date===date) && !prior && rows.some(r=>r.level>0)
  if(traceable)keys.splice(1,0,'trail')
  const names={...label,minuteClose:'15:00 末价',trail:'天梯',level:prior?'昨板':'板位',first:prior?'昨首封':'首封',todayLevel:'今板',outcome:'去向'}
  let subset=rows,offset=0
  $('#detail').innerHTML=head+'<div class="split membertools"><input placeholder="在名单内查找" aria-label="在名单内查找"><div id="paging"></div></div><div class="table" id="memberRows"></div>'
  function paint(){
    const slice=subset.slice(offset,offset+80)
    $('#paging').innerHTML=btn('上一页','data-back '+(offset?'':'disabled'))+`<small>${subset.length?offset+1:0}–${offset+slice.length} / ${subset.length}</small>`+btn('下一页','data-more '+(offset+80>=subset.length?'disabled':''))
    $('#paging [data-back]').onclick=()=>{offset-=80;paint()}
    $('#paging [data-more]').onclick=()=>{offset+=80;paint()}
    $('#memberRows').innerHTML=slice.length?`<table><thead><tr>${keys.map(k=>'<th>'+names[k]+'</th>').join('')}</tr></thead><tbody>${slice.map(r=>`<tr tabindex="0" data-member-code="${esc(r.code)}" data-minute="${minute}" data-date="${target}">${keys.map(k=>`<td>${k==='trail'?btn('轨迹','data-tracepick="'+r.code+'"','link'):k==='outcome'?outcomeNames[r[k]]||'—':k==='todayLevel'?r[k]?levels(r[k]):'—':cell(r,k)}</td>`).join('')}</tr>`).join('')}</tbody></table>`:empty('没有匹配的股票')
    $('#memberRows').scrollTop=0
  }
  $('#detail input').oninput=e=>{subset=rows.filter(r=>(r.code+r.name).toLowerCase().includes(e.target.value.trim().toLowerCase()));offset=0;paint()}
  paint()
}
document.addEventListener('click',e=>{
  const trace=e.target.closest('[data-tracepick]')
  if(trace){
    frozen=trace.dataset.tracepick
    $('dialog').close()
    highlight(frozen)
    $('.matrix .traced')?.scrollIntoView({block:'center',inline:'nearest'})
    return
  }
  const pick=e.target.closest('button[data-point]')
  if(pick){
   const x=pulseData.rows.find(r=>r.time===pick.dataset.time)
   return showMembers({name:x.time+' · '+pick.getAttribute('aria-label'),date:observation.date,minute:x.time,rows:x.members[pick.dataset.point].map(code=>({code}))})
  }
  const b=e.target.closest('button[data-sample]')
  if(b)showMembers(groups[b.dataset.sample]).catch(err=>{if(err.name!=='AbortError')notify(err.message)})
})
function observeBar(o){
  const m=o.market, live=o.live
  const source=live?`<b class="gold">${o.postPending?'已收盘 · 盘后数据待齐':o.current?o.phase+'快照':'非当前时点'}</b>　${dateText(o.date)}　${o.start}–${o.end}　·　有效 ${count(m.total)} / ${count(o.universe)}　·　限价推算 ${count(o.limitCoverage)}　·　请求 ${o.at}`:
    o.replay?`<b class="gold">${dateText(o.date)} · 截至 ${o.cutoff}</b>　有效 ${count(m.total)} 家 · 含 ST · 以分钟末价判断触限 · 昨板取上日正式池`:
    `<b>${o.phase==='休市'||o.phase==='盘前'?o.phase+' · 上日收盘':o.phase}</b>　${dateText(o.date)}　·　前一交易日 ${abbr(o.previous)}　·　全 A 有效成交 ${count(m.total)} 家`
  const tabs=`<div class="tabs"><a href="${url(page,{date:live?closeDate:day})}" class="${!o.estimated?'on':''}">盘后 / 历史</a><a href="${url(page,{date:null,mode:'live'})}" class="${live?'on':''}">最新快照</a>${o.cutoff>='11:00'||o.replay?`<a href="${url(page,{date:o.date,until:o.replay?o.cutoff:'11:00'})}" class="${o.replay?'on':''}">${o.replay?o.cutoff:'11:00'} 回放</a>`:''}</div>`
  return `<div class="observebar"><div class="row">${tabs}<span>${source}</span></div>${live?btn(icon('refresh-cw')+' 35 秒刷新','data-retry'):`<small>上海时间　·　请求 ${o.requested}</small>`}</div>`
}
function breadth(o){
  const m=o.market
  return box('涨跌分布',`<div class="split breadthcounts">
    ${groupBtn(`上涨 <b>${count(m.up)}</b><small data-delta="up"></small>`,'上涨', 'up','up')}
    ${groupBtn('平 '+count(m.flat),'平盘','flat')}
    ${groupBtn(`<small data-delta="down"></small><b>${count(m.down)}</b> 下跌`,'下跌','down','down')}
    </div>${rail(m)}
    <div class="split breadthshare"><span>上涨占比 <b>${rate(m.red)}</b></span><small id="position"></small></div>
    <div id="dist" class="chart"></div><div id="binNote" class="hint">点柱查看名单 · 单位 %</div>
    <div class="obline"><span>个股中位 ${signed(m.median)}</span>${o.replay?'有效限价 '+count(o.limitCoverage)+' 家':groupBtn('均价上方 '+rate(m.abovePct),'成交均价上方 · '+m.valid+' 家均价有效','above')}</div>`,
    groupBtn(count(m.total)+' 家 '+icon('arrow-right'),'全部成交','all','link'),'breadthbox')
}
function drawDist(previous){
  const m=observation.market
  if(m.missingPools?.some(k=>k==='zt'||k==='dt')){
    $('#dist').innerHTML=empty('缺涨跌停池，无法分离涨跌停档')
    return
  }
  distribution('dist',m,{},previous,(bin,series)=>{
    const prior=series==='上日收盘'
    showMembers({name:bin.label+' · 涨跌分布',rows:'bin.'+bin.key,date:prior?observation.previous:observation.date})
  })
  if(previous)$('#binNote').textContent='虚线为上日收盘 · 点柱看名单 · 涨跌停单列'
}
function ladder(o){
  const s=o.emotion
  const today=s.rungs||[],maxN=Math.max(1,...today.map(r=>r.count))
  const rows=today.map(r=>{
    const n=r.level,desc=levels(n),base=s.yzt?.filter(x=>x.level===n-1)
    const label=r.broken?'断层':r.count===0&&r.base?'未晋级':r.excluded&&!r.base&&!r.count?'无样本':count(r.count)
    const meter=`<span>${desc}</span><i><em style="width:${100*r.count/maxN}%"></em></i><strong>${label}</strong>`
    const detail=base?.length?groupBtn(`<span>${r.advanced}/${r.base}</span><b>${rate(r.rate,0)}</b>${signed(r.avg)}`,'昨日'+levels(n-1)+' · 今日表现',base,'rbase'):'<div class="rbase muted"><span>—</span><span>—</span><span>—</span></div>'
    return `<div class="rung ${!r.count?'nohit':''}" title="${esc(r.members.map(x=>x.name).slice(0,12).join('、'))}">${groupBtn(meter,desc+' · 本日全部',r.members,'rtoday')}${detail}</div>`
  }).join('')
  const y=s.outcomes&&Object.keys(outcomeNames).map(k=>[k,s.outcomes[k]])
  const outcome=y?`<div class="outbar">${y.map(([k,v])=>`<i class="${k}" style="flex:${v}"></i>`).join('')}</div><div class="outcomes">${y.map(([k,v])=>groupBtn(`<i class="${k}"></i>${outcomeNames[k]} <b>${v}</b>`,'昨涨停 → '+outcomeNames[k],s.yzt.filter(x=>x.outcome===k))).join('')}</div>`:''
  const summary=`<div class="poolsummary">${[['zt','涨停','up'],['zb',o.estimated?'触板未封':'炸板','gold'],['dt','跌停','down']].map(([k,t,c])=>groupBtn(`${t}<b class="${c}">${count(s[k+'Count'])}</b><small data-delta="${k}Count"></small>`,t,s[k])).join('')}<span>${o.estimated?'触后在板':'封板'} <b>${rate(o.estimated?s.atLimitPct:s.seal)}</b></span></div>`
  const leader=s.rungs?.find(x=>x.count>0)
  const high=leader?`<div class="highs"><small>最高 ${leader.level} 板</small>${leader.members.slice(0,3).map(x=>btn(esc(x.name||x.code),`data-name="${esc(x.name)}" data-code="${x.code}"`)).join('')}${groupBtn('连板 '+count(s.multi)+' 家','全部连板',s.zt.filter(x=>x.level>1),'link')}</div>`:''
  const main=rows?`<div class="rung runghead"><span class="rtoday">当日梯队</span><div class="rbase"><span>晋级/昨样本</span><span>晋级率</span><span>昨组均涨</span></div></div><div class="rungs">${rows}</div>`:helpLine('缺少涨停池或上一日板位，无法计算阶梯')
  const prior=s.yzt?`<div class="priorline">${groupBtn('昨板 '+s.yztCount+' 家 '+signed(s.premium),'昨涨停 · 有成交',s.yzt)}${groupBtn('跌幅 ≥5%　'+count(s.losses),'昨涨停 · 跌幅至少 5%',s.yzt.filter(x=>x.loss),'down')}${s.excluded?.length?groupBtn('未纳入 '+s.excluded.length,'昨板未纳入 · 缺成交或有效限价',s.excluded):''}</div>`+outcome:helpLine('昨日涨停名单缺失')
  return box('连板晋级',summary+high+main+prior,page==='market'?link('天梯与四池','sentiment',P.mode==='live'?{date:null,mode:'live'}:{until:P.until}):`<small>晋级 ${count(s.advanced)} / ${count(s.yztCount)}　${rate(s.promotion)}</small>`,'ladderbox')
}
function priceBox(o,ind){
  const m=o.market
  const gap=ind.gap==null?'时点未齐':(ind.opposite?'反向 ':'指数差 ')+signed(ind.gap,' pp')
  return box('指数与个股',`<div class="split pair"><span class="accent">${esc(ind.name)} ${signed(ind.pct)}</span><span class="gold">中位 ${signed(m.median)}</span><b>${gap}</b></div>
   <div id="comparison" class="chart">${empty('读取对照序列…')}</div>
   <div id="volumeNote" class="hint"></div><div class="obline"><span>全 A 成交 <b>${money(m.amount)}</b></span><span id="volumeMove"></span></div>`,
   o.estimated?`<small>指数 ${esc(ind.time||'缺报')}</small>`:tabs('span',{pulse:'分时',compare:'对照',20:'20日',60:'60日',250:'年线'},P.span||'auto'),'pricebox')
}
function dayPlot(ind,bars){
  chart('comparison',{xAxis:{...axis,boundaryGap:false,data:bars.map(x=>abbr(x.date))},yAxis,series:[line(ind.name,bars.map(x=>x.close),blue,true)]})
  $('#volumeNote').textContent=ind.name+' · 收盘点位'
}
function paintComparison(){
  if(!$('#comparison'))return
  const o=observation, ind=selectedIndex, p=pulseData, c=cycleData
  const span=o.estimated?'pulse':P.span||'pulse'
  for(const b of $$('[data-key="span"]'))b.classList.toggle('on',b.dataset.val===span)
  if(!o.estimated && c?.rows)$('#volumeMove').innerHTML='较上日 '+signed(c.rows[0].amountChange)
  if(['20','60','250'].includes(span)&&ind.bars)return dayPlot(ind,ind.bars.slice(-Number(span)))
  if(o.live&&p?.currentAmount) {
    const a=p.currentAmount
    $('#volumeMove').innerHTML=`沪深 ${a.time} 较昨同分 ${signed(a.change)}`
    $('#volumeMove').title=`沪 ${a.shAt} · 深 ${a.szAt} · 同分钟非同秒`
  }
  if(span==='pulse'){
    if(!p)return
    if(p.error){
      $('#comparison').innerHTML=empty(p.error)
      return
    }
    const last=p.currentAmount||p.last
    $('#volumeNote').innerHTML=`${last?'沪深 '+last.time+' · '+money(last.today)+'　较昨同期 '+signed(last.change):'同期成交暂无数据'}<br>${p.breadth?'中位 '+p.step+' 分钟 · 指数 1 分钟':'指数 1 分钟 · '+(p.unavailable?'中位缺报':'重算广度中')} · 下图虚线为昨同期`
    pairedChart('comparison',p.rows,'time',[['indexPct',ind.name,blue],['median','个股中位',gold]],[['today','本日',blue],['yesterday','上日同期','#9fa9b9']],true)
    if(p.breadth&&charts.get('rhythm')){
      charts.get('comparison').group='pulse'
      charts.get('rhythm').group='pulse'
      echarts.connect('pulse')
    }
    return
  }
  if(!c)return
  if(c.error){$('#comparison').innerHTML=empty(c.error);return}
  pairedChart('comparison',c.rows.toReversed(),'date',[['index',ind.name,blue],['median','个股中位',gold]],[['amountChange','全 A 较上日',blue]],false)
  $('#volumeNote').innerHTML='上图每日涨跌幅 · 下图成交额较上日变化'
}
function pairedChart(id,rows,key,price,volume,intraday){
  const time=rows.map(x=>intraday?x.time:abbr(x[key]))
  const data=(k)=>rows.map(x=>x[k]??null)
  const categories=[0,1].map(i=>({...axis,gridIndex:i,boundaryGap:!intraday,data:time,axisLabel:{...axis.axisLabel,show:i===1,interval:Math.max(0,Math.round(rows.length/5)-1),showMaxLabel:true,hideOverlap:true}}))
  const series=price.concat(volume).map(([k,n,color],i)=>{
    const lower=i>=price.length
    const values=data(k)
    const graph={...line(n,values,color),xAxisIndex:+lower,yAxisIndex:+lower,symbol:'circle',symbolSize:3,showSymbol:rows.length<=50||k==='median',connectNulls:intraday&&k==='median'}
    if(k==='amountChange')return {name:n,tooltip:{valueFormatter:v=>rate(v,2)},type:'bar',xAxisIndex:1,yAxisIndex:1,barWidth:'55%',data:values,itemStyle:{color:e=>e.value>=0?up:down}}
    graph.tooltip={valueFormatter:v=>v==null?'—':lower?num(v)+' 亿':rate(v,2)}
    if(lower){graph.data=values.map(v=>v==null?null:v/1e8);if(i===3)graph.lineStyle.type='dashed'}
    return graph
  })
  chart(id,{
    grid:[{left:57,right:16,top:14,height:'48%'},{left:57,right:16,top:'68%',bottom:24}],
    xAxis:categories,
    yAxis:[0,1].map(i=>({...yAxis,gridIndex:i,scale:false,splitNumber:i?2:4,axisLabel:{...yAxis.axisLabel,fontSize:10,formatter:v=>i&&intraday?num(v,0)+'亿':v+'%'}})),
    axisPointer:{link:[{xAxisIndex:'all'}]},series
  })
}
function cyclePanel(c){
  const dates=c.rows.toReversed()
  const fields=[['index',selectedIndex.name],['median','个股中位'],['red','上涨占比'],['amountChange','全 A 量变'],['ztCount','涨停'],['zbCount','炸板'],['dtCount','跌停'],['height','最高板'],['promotion','昨板晋级'],['premium','昨板均涨']]
  const pos=c.positions
  const list=fields.map(([k,name])=>{
    const max=Math.max(...dates.map(x=>x[k]||0),1)
    const p=pos[k]
    const cells=dates.map(x=>{
      const v=x[k],live=c.estimated&&x.date===c.date
      if(v==null)return '<td class="nil">—</td>'
      const isSigned=['index','median','premium','amountChange'].includes(k)
      const share=['red','promotion'].includes(k)
      const amount=k==='amountChange'
      const tint=amount||k==='zbCount'||k==='height'||k==='promotion'?blue:k==='dtCount'?down:(isSigned?v>=0:k==='red'?v>50:true)?up:down
      const scale=isSigned?Math.min(1,Math.abs(v)/(amount?20:3)):share?v/100:v/max
      const bg=tint+Math.round(9+scale*64).toString(16).padStart(2,'0')
      const data=isSigned?(v>0?'+':'')+num(v,amount?1:2)+'%':share?rate(v):v
      const args=live&&c.replay?{date:c.date,until:c.cutoff}:live?{mode:'live',date:null}:{date:x.date}
      const action=k==='ztCount'?'sentiment':'market'
      const text=live&&k==='zbCount'?'触 '+v:data
      const body=k==='ztCount'&&x.zt?groupBtn(text,abbr(x.date)+' 涨停',x.zt,'',x.date):
        ['dtCount','zbCount','red','premium','promotion','height'].includes(k)?groupBtn(text,abbr(x.date)+' '+name+(k==='red'?' · 上涨股':''),k==='red'?'up':{pool:{dtCount:'dt',zbCount:'zb',height:'zt',premium:'yzt',promotion:'yzt'}[k],level:k==='height'?x.height:null},'',x.date):`<a href="${url(action,{...args,idx:P.idx})}" title="${dateText(x.date)} · ${name}">${text}</a>`
      return `<td class="${x.opposite&&k==='median'?'diverged':''}" style="background:${bg}">${body}</td>`
    }).join('')
    return `<tr><th>${name}</th>${cells}<td class="position" title="前期不高于本日的有效交易日数">${p?p.below+' / '+p.n:'—'}</td></tr>`
  }).join('')
  return `<div class="cycleScroll"><table class="cycle"><thead><tr><th>交易日</th>${dates.map(x=>`<th>${c.estimated&&x.date===c.date?c.replay?c.cutoff:'快照':btn(abbr(x.date),'data-day="'+x.date+'"')}</th>`).join('')}<th>历史 ≤ 本日</th></tr></thead><tbody>${list}</tbody></table></div>`
}
function matrix(c){
  const dates=c.rows.slice(0,10)
  const height=Math.max(1,...dates.map(x=>x.height||0))
  const body=Array.from({length:height},(_,i)=>{
    const n=height-i
    return `<tr><th>${levels(n)}</th>${dates.map(x=>{
      if(x.zt==null||x.height==null)return '<td class="nil">缺</td>'
      const stocks=x.zt.filter(r=>r.level===n)
      if(!stocks.length)return n<x.height?'<td class="gap">断层</td>':'<td class="muted">·</td>'
      const countLink=groupBtn(stocks.length+' 家',abbr(x.date)+' '+levels(n),stocks,'matrixcount',x.date)
      return `<td data-xy="${x.date}-${n}">${countLink}${n>1?stocks.slice(0,3).map(r=>btn(esc(r.name||r.code),'data-path="'+r.code+'"','pathstock')).join(''):''}</td>`
    }).join('')}</tr>`
  }).join('')
  return `<div class="matrixScroll"><table class="matrix"><thead><tr><th>板位</th>${dates.map(x=>`<th>${c.estimated&&x.date===c.date?c.replay?c.cutoff:'快照':btn(abbr(x.date),'data-day="'+x.date+'"')}<small>${count(x.multi)} 连板</small></th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div><div id="trail">悬停看轨迹 · 点股名固定 · 点家数看全部</div>`
}
function highlight(code){
  const host=$('#trail')
  if(!host)return
  for(const node of $$('.matrix .traced'))node.classList.remove('traced')
  if(!code){host.textContent='悬停看轨迹 · 点股名固定 · 点家数看全部';return}
  let name=''
  const path=cycleData.rows.slice(0,10).toReversed().map(x=>{
    const r=x.zt?.find(r=>r.code===code)
    if(!r)return ''
    name=r.name||r.code
    document.querySelector(`[data-xy="${x.date}-${r.level}"]`)?.classList.add('traced')
    return `<span>${abbr(x.date)} <b>${levels(r.level)}</b></span>`
  }).filter(Boolean)
  for(const b of $$('[data-path]'))if(b.dataset.path===code)b.classList.add('traced')
  host.innerHTML=`<b class="gold">${esc(name)}</b> ${path.join(' · ')} ${observation.estimated?btn('分时','data-code="'+code+'"'):link('个股','stock',{code})}`
}
function onMatrix(){
  const node=$('.matrix')
  node.onmouseover=node.onfocusin=e=>{const b=e.target.closest('[data-path]');if(b)highlight(b.dataset.path)}
  node.onmouseleave=()=>highlight(frozen)
  node.onclick=e=>{const b=e.target.closest('[data-path]');if(b){frozen=frozen===b.dataset.path?'':b.dataset.path;highlight(frozen)}}
}
function pulsePanel(p){
  if(p.error)return empty(p.error)
  if(!p.samples){
    const s=observation.emotion
    if(s.timing){
      const max=Math.max(1,...s.timing.map(x=>x.total))
      return `<div class="timeTitle">盘后回看 · 首次触板时段与最终结果</div>
      <div class="touch"><small>首触时段</small><small>触板分布</small><small>封住</small><small>炸板</small><small>封板率</small></div>
      ${s.timing.map(x=>`<div class="touch"><span>${x.label}</span><div class="outbar" style="width:${100*x.total/max}%"><i style="flex:${x.ztCount}"></i><i style="flex:${x.zbCount}"></i></div>${groupBtn(x.ztCount,x.label+' · 收盘封住',x.zt,'up')}${groupBtn(x.zbCount,x.label+' · 收盘炸板',x.zb,'gold')}<span>${rate(x.seal)}</span></div>`).join('')}
      ${helpLine('仅据正式收盘池回看 · 时段左闭右开')}`
    }
    if(s.yzt&&p.live){
      return '<div class="timeTitle">昨板反馈 · 各层未晋级样本</div>'+ (s.rungs||[]).filter(r=>r.base).map(r=>{
        const failed=s.yzt.filter(x=>x.level===r.level-1&&!x.promoted)
        return groupBtn(`<span>昨${levels(r.level-1)}</span><span>${failed.length} / ${r.base} 家未晋级</span><span>整组均涨 ${signed(r.avg)}</span>`,'昨'+levels(r.level-1)+' · 未晋级',failed,'failedrow')
      }).join('')+helpLine('快照以有效限价推算')
    }
    return empty('此日没有批量分钟数据')
  }
  const pulseLabel=pulseSeries.map(([k,name,color])=>`<span style="color:${color}">${name}</span>`).join('')
  const timing=observation.emotion.timing?`<details><summary>正式池 · 首触时段与收盘结果</summary>${pulsePanel({samples:0})}</details>`:''
  const gaps=p.differences?.length?groupBtn(p.differences.length+' 股末价异于日线','15:00 分钟末价与日线收盘价不同',p.differences,'link'):''
  return `<div class="split pulseCaption"><div>${pulseLabel}</div><small>${p.step} 分钟</small></div><div class="chart" id="rhythm"></div><div id="rhythmInfo"></div>${helpLine('含 ST · 分钟覆盖 '+count(p.returnedCodes)+' / '+count(p.requestedCodes)+'　'+gaps)}${timing}`
}
const pulseSeries=[['up','上涨',up],['down','下跌',down],['atUp','末价涨停',up],['offHigh','触板未封',gold],['atDown','末价跌停',down]]
function drawPulse(p){
  const rows=p.rows
  const read=x=>{
    const member=(k,name,color)=>`<button data-point="${k}" data-time="${x.time}" aria-label="${name}" ${x.members?.[k]?'':'disabled'}>${name} <b style="color:${color}">${count(x[k])}</b></button>`
    $('#rhythmInfo').innerHTML=`<div><b>${x.time}</b>　${member('touched','累计触板',gold)}　中位 ${signed(x.median)}　<a class="link" href="${url(page,{date:observation.date,until:x.time,idx:P.idx})}">回放至此</a></div><div>${pulseSeries.map(([k,n,c],i)=>i<2?`<span>${n} <b style="color:${c}">${count(x[k])}</b></span>`:member(k,n,c)).join('')}</div><div>${member('priorMatched','昨板','#c6d8ee')} / ${count(x.prior)}　均涨 ${signed(x.premium)}　晋级 ${rate(x.promotion)}</div>`
  }
  chart('rhythm',{
    axisPointer:{link:[{xAxisIndex:'all'}]},tooltip:{show:true,trigger:'axis',showContent:false},
    grid:[{left:43,right:16,top:10,height:'37%'},{left:43,right:16,top:'56%',bottom:23}],
    xAxis:[0,1].map(i=>({...axis,gridIndex:i,boundaryGap:false,data:rows.map(x=>x.time),axisLabel:{...axis.axisLabel,show:i===1,interval:Math.max(0,Math.round(rows.length/5)-1),showMaxLabel:true,hideOverlap:true}})),
    yAxis:[0,1].map(i=>({...yAxis,gridIndex:i,scale:false,splitNumber:2})),
    series:pulseSeries.map(([k,name,color],i)=>({...line(name,rows.map(x=>x[k]??null),color),xAxisIndex:+(i>1),yAxisIndex:+(i>1),symbol:'circle',symbolSize:4,showSymbol:true,connectNulls:true}))
  })
  const last=rows.findLast(r=>r.up!=null)
  if(last)read(last)
  charts.get('rhythm').on('updateAxisPointer',e=>{
    const i=e.axesInfo?.[0]?.value
    if(i==null)return
    const x=rows.slice(0,i+1).findLast(r=>r.up!=null)
    if(x)read(x)
  })
}
function poolPanel(o){
  const s=o.emotion,key=Object.hasOwn(poolNames,P.pool)||(!o.estimated&&P.pool==='lhb')?P.pool:'zt'
  const names={...poolNames}
  if(!o.estimated)names.lhb='龙虎榜'
  else names.zb='触板未封'
  const t=tabs('pool',Object.fromEntries(Object.entries(names).map(([k,n])=>[k,n+' '+(s[k+'Count']??'')])),key)
  label.opens='开板'
  const keys=key==='yzt'?['name','pct','level','first']:o.estimated?['name','pct','level']:key==='zt'?['name','pct','level','first','last','opens','fund','turn','reason']:['name','pct','first','last','turn']
  return box(key==='lhb'?'龙虎榜':o.estimated?'限价推算':'涨跌停池',key==='lhb'?'<div id="seats">读取榜单…</div>':s[key]?.length===0?empty('该池为 0 家'):s[key]?((key==='yzt'?helpLine('板位与首封为昨日数据，涨跌幅取观察日'):'')+table(s[key],keys)):empty('当日没有取得这个池'),t,'pooltable')
}
async function loadCycle(args,id){
  const c=await safe(api('cycle',args))
  if(id!==sequence)return
  cycleData=c
  $('#cycleHost').innerHTML=c.error?empty(c.error):cyclePanel(c)
  if(!c.error)$('#cycleHost .cycleScroll').scrollLeft=9999
  if($('#matrixHost')){
    $('#matrixHost').innerHTML=c.error?empty(c.error):matrix(c)
    if(!c.error)onMatrix()
  }
  if(!c.error){
    for(const node of $$('[data-delta]')){
      const v=c.rows[0].delta?.[node.dataset.delta]
      if(v!=null){node.textContent=(v>0?'+':'')+count(v);node.title='较 '+abbr(c.previous)+' 收盘变化'}
    }
    if($('#dist')&&c.rows[1]?.bins&&!c.rows[1].missingPools?.length)drawDist(c.rows[1].bins)
    const p=c.positions.red
    if($('#position')&&p)$('#position').textContent='前 '+p.n+' 日有 '+p.below+' 日不高于本日'
  }
  paintComparison()
}
async function loadPulse(args,id){
  const complete=safe(api('pulse',args))
  if(!observation.replay){
    const quick=await safe(api('pulse',{...args,quick:1}))
    if(id!==sequence)return
    if(!quick.error){
      pulseData=quick
      paintComparison()
    }
  }
  const p=await complete
  if(id!==sequence)return
  pulseData=p
  if(!p.samples&&!p.error) $('.pulsebox h2').textContent=observation.live?'快照明细':'触板节奏'
  $('#pulseHost').innerHTML=(p.unavailable?helpLine(esc(p.unavailable)):'')+pulsePanel(p)
  if($('#rhythm'))drawPulse(p)
  paintComparison()
}
async function rankings(id){
  const [sec,rank]=await Promise.all([api('sectors'),api('screen',{sort:P.rank||'pct',limit:30})])
  const sector=P.sector||sec.rows[0]?.name
  const group=await api('screen',{sector,sort:'pct',limit:50})
  if(id!==sequence)return
  $('#rankings').innerHTML=box('行业 · 目录 '+abbr(observation.market.catalog),table(sec.rows,['name','median','red','leader'],'sector',false,sector),link('板块联读','sectors',{sector,group:'basic'}),'compact')+
    box(esc(sector)+' · 成分股',table(group.rows,['name','close','pct','amount']),link(group.count+' 家','sectors',{sector,group:'basic'}),'compact')+
    box('个股榜单',table(rank.rows,['name','close','pct','amount']),tabs('rank',{pct:'涨幅',amount:'成交额',amplitude:'振幅'},P.rank||'pct'),'compact')
}
async function workbench(emotion){
  const id=sequence
  groups=[]
  cycleData=pulseData=observation=frozen=null
  const o=await api('observe',pointArgs())
  if(id!==sequence)return
  observation=o
  const idx=Number.isInteger(+P.idx)&&o.indices[+P.idx]?+P.idx:0
  selectedIndex=o.indices[idx]
  const args={...pointArgs(),idx}
  const lazy=(id,text)=>`<div id="${id}">${empty(text)}</div>`
  const period=box('市场与短线 · 逐日对照',lazy('cycleHost','读取历史对照…'),'<small>金框为指数与中位反向 · 点日期回看</small>','historybox')
  const pulse=box('盘中变化',lazy('pulseHost','按 15 分钟重算全市场，首次加载约需一分钟…'),!emotion?link('查看天梯','sentiment',P.mode==='live'?{mode:'live',date:null}:{until:P.until}):link('看盘','market',P.mode==='live'?{mode:'live',date:null}:{until:P.until}),'pulsebox')
  const mx=box('连板天梯',lazy('matrixHost','读取十日梯队…'),'<small>最新在左 · 点家数查看整层</small>','matrixbox')
  const first=emotion?`<div class="grid ecology">${ladder(o)}${mx}</div>`:
    `${strip(o.indices)}<div class="grid overview">${priceBox(o,selectedIndex)}${breadth(o)}${ladder(o)}</div>`
  const base=o.replay?'stk_mins × stk_limit · 分钟末价、累计触板均不代表封单':o.live?'rt_k × stk_limit · 非 ST 有效限价推算，触板未封以最高价判定 · 仅沪深指数 · 盘中不与收盘算变化':
    'daily 与 limit_list_d · 池不含 ST · 昨板按本日成交匹配 · 左侧查本层，晋级率查昨日样本'
  $('main').innerHTML=`<div class="stack observe">${observeBar(o)}${first}
  <div class="grid evolution">${period}${pulse}</div>
  ${emotion?poolPanel(o):o.estimated?'':'<div class="grid three" id="rankings"></div>'}</div>`
  if(!emotion){
    if(!o.estimated)sparks(o.indices)
    drawDist()
  }
  footer(`Tushare ${base} · ${o.estimated?'点股看分时':'名称参考目录 '+dateText(o.market.catalog)}`)
  const background=fn=>fn.catch(e=>{if(e.name!=='AbortError'&&sequence===id)notify(e.message)})
  background(loadCycle(args,id))
  background(loadPulse(args,id))
  if(!emotion&&!o.estimated)background(rankings(id))
  if($('#seats')&&!o.estimated){
    const data=await safe(api('lhb'))
    if(id===sequence)$('#seats').innerHTML=data.error?empty(data.error):table(data.list,['name','pct','net','buy','sell','reason'],'seat')
  }
}
const market=()=>workbench(false), sentiment=()=>workbench(true)
