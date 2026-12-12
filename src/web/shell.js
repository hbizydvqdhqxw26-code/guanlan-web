let preferLive = false, timer = 0, closeDate, sessionDay
label.anchorLevel = '起始连板'
const pages = { market, live: livePage, sentiment, sectors, stock, screen, history: historyPage }
function footer(s) {
  $('footer').innerHTML =
    `<span><i class="dot"></i>${P.until ? dateText(day)+' 截至 '+esc(P.until) : isSnapshot() ? '最新快照' : page === 'live' ? 'Tushare 快照与资金流' : dateText(day) + ' 盘后'}　·　${esc(s)}</span>${btn(icon('circle-help') + ' 数据与接口', 'data-info')}`
}
function dates() {
  const i = days.indexOf(day)
  $('#date').innerHTML =
    btn(icon('chevron-left'), `data-step="1" aria-label="上个交易日" ${i === days.length - 1 ? 'disabled' : ''}`) +
    `<select aria-label="交易日">${options(Object.fromEntries(days.map((d) => [d, dateText(d)])), day)}</select>` +
    btn(icon('chevron-right'), `data-step="-1" aria-label="下个交易日" ${i === 0 ? 'disabled' : ''}`)
  $('#date select').onchange = (e) => change({ date: e.target.value, mode:null, anchor: null, offset: null })
}
function beginRoute() {
  const [path, args] = location.hash.slice(1).split('?')
  page = Object.hasOwn(pages, path) ? path : 'market'
  P = Object.fromEntries(new URLSearchParams(args))
  const marketPage=['market','sentiment'].includes(page)
  if(!marketPage)delete P.until
  day=marketPage?(P.mode==='live'?sessionDay:P.date||sessionDay):page==='live'?closeDate:P.date||closeDate
  if(!days.includes(day))throw Error('该日期不在可选交易日内')
  const navigation = k => ['market','sentiment'].includes(k)
   ? page==='live'||P.mode==='live' ? {date:null,mode:'live'} : {until:P.until}
   : {date:day===sessionDay?closeDate:day}
  $('nav').innerHTML = Object.entries(nav)
    .map(([k, [n, ic]]) => `<a href="${url(k,navigation(k))}" class="${k === page ? 'active' : ''}">${icon(ic)}${n}</a>`)
    .join('')
  document.title = '观澜 · ' + nav[page][0] + '　' + dateText(day)
  if (isSnapshot()) {
    document.title='观澜 · '+nav[page][0]+' · 最新快照'
    dates()
  } else if (page === 'live') {
    $('#date').innerHTML = btn('最新行情', 'disabled')
  } else dates()
}
async function render() {
  controller?.abort()
  controller = new AbortController()
  const id = ++sequence
  clearInterval(timer)
  timer = 0
  $('dialog').close()
  $('#suggest').hidden = true
  echarts.disconnect('pulse')
  for (const c of charts.values()) c.dispose()
  charts.clear()
  $('main').innerHTML = '<div class="loading">读取行情与研究数据</div>'
  $('footer').innerHTML = ''
  try {
    {
      const cal = await api('calendar')
      days=cal.days
      preferLive=cal.preferLive
      sessionDay=cal.date
      closeDate=cal.closeDate
    }
    beginRoute()
    await pages[page]()
    if ((page === 'live' || isSnapshot() || !P.date && !P.until && ['market','sentiment'].includes(page)) && id === sequence)
      timer = setInterval(async () => {
        if (document.hidden || $('dialog').open || search.value)return
        if(page==='live'||isSnapshot()){render();return}
        const cal=await safe(api('calendar'))
        if(id===sequence&&cal.date&&cal.date!==sessionDay)render()
      }, 35000)
  } catch (e) {
    if (id !== sequence || e.name === 'AbortError') return
    $('main').innerHTML = box(
      '未能读取所选数据',
      empty(e.message) +
        `<div class="flex">${btn('重试', 'data-retry', 'primary')}${page === 'stock' ? btn('不复权日线', 'data-raw', 'ghost') : ''}${link('最近交易日', 'market', { date: days[0] })}</div>`,
    )
  }
}
async function exportScreen() {
  const r = await api('screen', { ...P, study: 1, limit: 6000, offset: 0 }),
    cols = [
      'code',
      'name',
      'industry',
      'close',
      'pct',
      'amount',
      'turn',
      'ratio',
      'cap',
      'pe',
      'level',
      'ret5',
      'vol5',
      'vwap',
    ]
  const csv = [cols.map((k) => label[k]), ...r.rows.map((x) => cols.map((k) => x[k]))]
    .map((row) =>
      row
        .map(
          (v) =>
            '"' +
            String(v ?? '')
              .replace(/"/g, '""')
              .replace(/^[=+@]/, "'$&") +
            '"',
        )
        .join(','),
    )
    .join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }))
  a.download = '观澜选股-' + day + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
const search = $('#search input'),
  suggest = $('#suggest')
$('#search').insertAdjacentHTML('afterbegin', icon('search'))
let debounce,
  searchID = 0
search.oninput = () => {
  clearTimeout(debounce)
  const q = search.value.trim(),
    id = ++searchID
  if (!q) {
    suggest.hidden = true
    return
  }
  debounce = setTimeout(async () => {
    try {
      const r = await api('screen', { q, limit: 8,date:P.until?observation.previous:isSnapshot()?closeDate:day })
      if (id !== searchID) return
      suggest.innerHTML =
        r.rows.map((x) => btn(stockName(x) + signed(x.pct), `data-code="${x.code}"`)).join('') ||
        empty('未匹配到当日交易的证券')
      suggest.hidden = false
    } catch (e) {
      if (e.name !== 'AbortError') notify(e.message)
    }
  }, 180)
}
search.onkeydown = (e) => {
  if (e.key === 'Enter') {
    if (!suggest.hidden && suggest.querySelector('button')) suggest.querySelector('button').click()
    else go('screen', { q: search.value.trim() })
  }
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') suggest.hidden = true
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return
  if (e.key === '/' || (e.ctrlKey && e.key === 'k')) {
    e.preventDefault()
    search.focus()
    search.select()
  }
  if (e.key === 'Enter' && e.target.tagName === 'TR') e.target.click()
})
document.addEventListener('click', async (e) => {
  if (!e.target.closest('#search')) suggest.hidden = true
  const el = e.target.closest('button,tr,th')
  if (!el) return
  const d = el.dataset
  try {
    if ('closeMode' in d) go(page,{date:closeDate})
    else if (d.memberCode) {if(d.minute)await showTickerMinutes(d.memberCode,d.date,d.minute); else go('stock',{code:d.memberCode,date:d.date})}
    else if (d.key === 'group') change({ group: d.val, sector: null })
    else if (d.key) change({ [d.key]: d.val, offset: null })
    else if (d.step) change({ date: days[days.indexOf(day) + Number(d.step)], mode:null, anchor: null, offset: null })
    else if (d.day) go(page === 'history' ? 'market' : page, { date: d.day })
    else if (d.code) {
      search.value = ''
      suggest.hidden = true
      if (['market','sentiment','live'].includes(page)&&(P.until||isSnapshot()||page==='live'))await showTickerMinutes(d.code,page==='live'?sessionDay:day,P.until||'latest')
      else go('stock', { code: d.code })
    } else if (d.sector) change({ sector: d.sector })
    else if (d.sort) change({ sort: d.sort, order: P.sort === d.sort && P.order !== 'asc' ? 'asc' : 'desc', offset: 0 })
    else if (d.offset) change({ offset: d.offset })
    else if (d.preset) go('screen', { ...presets[d.preset][2], preset: d.preset })
    else if (d.paper) await showPapers(d.paper)
    else if (d.seat) await seats(d.seat)
    else if ('close' in d) $('dialog').close()
    else if ('retry' in d) render()
    else if ('raw' in d) change({ period: 'D', adj: 'raw' })
    else if ('export' in d) await exportScreen()
    else if (d.star) {
      const r = await fetch('/api/watch?code=' + encodeURIComponent(d.star), {
        method: 'POST',
        headers: { 'X-Guanlan': 'watch' },
      })
      if (r.ok) render()
      else notify('未能保存自选')
    } else if ('info' in d) {
      const s = await api('stats')
      modal(
        title('本机研究接口', btn(icon('x'), 'data-close')) +
          values([
            ['进程', s.pid],
            ['外部请求', s.external],
            ['内存命中', s.memoryHits],
            ['磁盘命中', s.diskHits],
            ['合并请求', s.joined],
          ]) +
          `<div class="divider"></div><p class="help">数据按上海交易日组织，开盘前及休市取上一交易日，开盘后看当日，收盘后区分行情与盘后池。盘中过程按限价表与已完成的 15 分钟线重建，含 ST。累计触板用最高价，分钟末用末价，均不表示盘口封单。行业基于可用的证券目录，历史归属可能与当时有差异。盘后池取 limit_list_d，不含 ST。最新快照按 rt_k 与当日 stk_limit 推算，触板未封不等同于盘后炸板。晋级率分母为昨板今日可匹配样本。指数差为指数涨幅减个股中位数，单位为百分点。历史位置以此前十日有效值统计。行业与概念历史成员取自 dc_member。盘口为独立最新快照。缺项保留为空。</p><pre>${esc(s.help)}</pre>`,
      )
    }
  } catch (err) {
    if (err.name !== 'AbortError') notify(err.message)
  }
})
window.addEventListener('hashchange', render)
window.addEventListener('resize', () => {
  for (const c of charts.values()) c.resize()
})
render()
