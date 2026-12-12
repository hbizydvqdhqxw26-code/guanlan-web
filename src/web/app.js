'use strict'
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)]
const esc = (v) =>
  String(v ?? '').replace(
    /[<>"&']/g,
    (s) => ({ '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '&': '&amp;' })[s],
  )
const icon = (n) => `<svg aria-hidden="true"><use href="/icons.svg#${n}"/></svg>`
const num = (v, n = 2) =>
  v == null ? '—' : Number(v).toLocaleString('zh-CN', { minimumFractionDigits: n, maximumFractionDigits: n })
const count = (v) => num(v, 0),
  money = (v) => (v == null ? '—' : Math.abs(v) >= 1e8 ? num(v / 1e8) + '亿' : num(v / 1e4, 1) + '万')
const tone = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : ''),
  signed = (v, u = '%') => (v == null ? '—' : `<span class="${tone(v)}">${v > 0 ? '+' : ''}${num(v)}${u}</span>`)
const dateText = (d) => d?.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3') || '—'
const abbr = (d) => dateText(d).slice(5)
const btn = (label, data, cls = '') => `<button class="${cls}" ${data}>${label}</button>`
const tabs = (key, options, current) =>
  `<div class="tabs">${Object.entries(options)
    .map(([k, v]) => btn(esc(v), `data-key="${key}" data-val="${esc(k)}"`, String(current) === k ? 'on' : ''))
    .join('')}</div>`
const link = (label, to, query = {}) =>
  `<a class="link" href="${esc(url(to, query))}">${label} ${icon('arrow-right')}</a>`
const title = (t, extra = '') => `<div class="title"><h2>${t}</h2>${extra}</div>`
const box = (t, html, extra = '', cls = '') => `<section class="${cls}">${title(t, extra)}${html}</section>`
const empty = (t) => `<div class="empty">${esc(t)}</div>`
const values = (pairs, cls = '') =>
  `<div class="values ${cls}">${pairs.map(([k, v]) => `<div><small>${k}</small><b>${v ?? '—'}</b></div>`).join('')}</div>`
const rail = (x) =>
  `<div class="rail"><i style="flex:${x.up}"></i><i style="flex:${x.flat}"></i><i style="flex:${x.down}"></i></div>`
const label = {
  netRatio: '主力净占比',
  small: '小单净额',
  code: '代码',
  name: '名称',
  close: '现价',
  pct: '涨跌幅',
  amount: '成交额',
  vol: '成交量',
  turn: '换手率',
  vwap: '成交均价',
  industry: '行业',
  reason: '题材 / 原因',
  first: '首封',
  last: '末封',
  level: '连板',
  fund: '封单额',
  cap: '流通市值',
  ratio: '量比',
  pe: 'PE TTM',
  amplitude: '振幅',
  mean: '平均涨幅',
  median: '涨幅中位',
  leader: '领涨股',
  red: '上涨占比',
  total: '家数',
  buy: '买入额',
  sell: '卖出额',
  net: '净买入',
  date: '日期',
  anchorClose: '起始价',
  rawChange: '未复权价差',
  up: '上涨',
  down: '下跌',
  flat: '平盘',
  ztCount: '涨停',
  zbCount: '炸板',
  dtCount: '跌停',
  premium: '昨板溢价',
  height: '最高板',
  seal: '封板率',
  abovePct: '收在均价上',
  promotion: '晋级率',
  ret5: '5日涨幅',
  vol5: '量 / 前5日',
  time: '时间',
}
const sorts = ['pct', 'close', 'amount', 'level', 'turn', 'ratio', 'amplitude', 'cap', 'pe', 'ret5', 'vol5']
const poolNames = { zt: '涨停', zb: '炸板', dt: '跌停', yzt: '昨涨停' }
const stockName = (r) =>
  `<b>${esc(r.name || r.code)}</b>${r.code && r.name ? `<small>${esc(r.code.slice(0, 6))}</small>` : ''}`
function cell(r, k) {
  const v = r[k]
  if (k === 'name') return stockName(r)
  if (v == null || v === '') return '—'
  if (['pct', 'median', 'mean', 'premium', 'rawChange', 'ret5'].includes(k)) return signed(v)
  if (['netRatio', 'red', 'turn', 'amplitude', 'seal', 'abovePct', 'promotion'].includes(k)) return num(v, 1) + '%'
  if (['amount', 'fund', 'cap', 'sell', 'buy'].includes(k)) return money(v)
  if (k === 'net' || k === 'small') return `<span class="${tone(v)}">${money(v)}</span>`
  if (k === 'date') return dateText(v)
  if (k === 'leader') return esc(v.name || v.code)
  if (['close', 'anchorClose', 'vwap', 'ratio', 'pe', 'vol5'].includes(k)) return num(v)
  if (k === 'level') return v ? `<span class="badge">${v === 1 ? '首板' : v + '板'}</span>` : '—'
  if (k === 'height') return v + '板'
  return esc(v)
}
function table(rows, keys, kind = 'code', sortable = false, selected = '') {
  if (!rows?.length) return empty('当前条件下没有记录')
  return `<div class="table"><table><thead><tr>${keys.map((k) => `<th ${sortable && sorts.includes(k) ? 'data-sort="' + k + '"' : ''}>${label[k] || esc(k)}${sortable && k === (P.sort || 'amount') ? (P.order === 'asc' ? ' ↑' : ' ↓') : ''}</th>`).join('')}</tr></thead>
 <tbody>${rows.map((r) => `<tr ${kind ? `tabindex="0" data-${kind}="${esc(kind === 'sector' ? r.name : kind === 'day' ? r.date : r.code)}"` : ''} class="${selected && (r.name === selected || r.code === selected || r.date === selected) ? 'sel' : ''}">${keys.map((k) => `<td ${['reason', 'industry'].includes(k) ? `class="text" title="${esc(r[k])}"` : ''}>${cell(r, k)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
}
let days = [],
  day = '',
  P = {},
  page = 'market',
  sequence = 0,
  controller,
  toastHandle
const nav = {
  market: ['看盘', 'layout-dashboard'],
  live: ['盯盘', 'clock-3'],
  sentiment: ['情绪', 'activity'],
  sectors: ['板块', 'layers'],
  stock: ['个股', 'chart-candlestick'],
  screen: ['选股', 'list-filter'],
  history: ['复盘', 'history'],
}
const charts = new Map(),
  up = '#fc6069',
  down = '#20c49b',
  blue = '#75a5ff',
  gold = '#e9ba67'
const url = (to, args = {}) =>
  '#' + to + '?' + new URLSearchParams(Object.entries({ date: day, ...args }).filter(([, v]) => v != null && v !== ''))
function go(to, args) {
  const hash = url(to, args)
  if (location.hash === hash) render()
  else location.hash = hash
}
function change(values) {
  go(page, { ...P, ...values })
}
function notify(s) {
  clearTimeout(toastHandle)
  $('#notice').textContent = s
  $('#notice').hidden = false
  toastHandle = setTimeout(() => ($('#notice').hidden = true), 4500)
}
function modal(html) {
  $('#detail').innerHTML = html
  $('dialog').showModal()
}
async function api(route, args = {}, signal = controller?.signal) {
  const p = new URLSearchParams(
    Object.entries({
      ...(!['calendar', 'stats', 'book', 'live'].includes(route) ? { date: day } : {}),
      ...args,
    }).filter(([, v]) => v != null && v !== ''),
  )
  const res = await fetch('/api/' + route + '?' + p, { signal })
  const data = await res.json()
  if (!res.ok) throw Error(data.error || res.statusText)
  return data
}
function safe(p) {
  return p.catch((e) => {
    if (e.name === 'AbortError') throw e
    return { error: e.message }
  })
}
function chart(id, opt, click) {
  const dom = $('#' + id)
  if (!dom) return
  if (charts.has(id)) charts.get(id).dispose()
  const c = echarts.init(dom, null, { renderer: 'canvas' })
  charts.set(id, c)
  c.setOption({
    animation: false,
    textStyle: { color: '#98a1b0', fontFamily: 'Segoe UI, Microsoft YaHei UI' },
    grid: { left: 8, right: 12, top: 22, bottom: 6, containLabel: true },
    tooltip: {
      trigger: 'axis',
      backgroundColor: '#20242d',
      borderColor: '#3b414c',
      textStyle: { fontSize: 12, color: '#edf1f9' },
      confine: true,
    },
    ...opt,
  })
  if (click) c.on('click', click)
}
const axis = {
  type: 'category',
  axisLine: { show: false },
  axisTick: { show: false },
  axisLabel: { fontSize: 11, color: '#8f97a7' },
}
const yAxis = {
  type: 'value',
  scale: true,
  splitNumber: 4,
  splitLine: { lineStyle: { color: '#2c3039', type: 'dashed' } },
  axisLabel: { color: '#8f97a7', fontSize: 11 },
}
const line = (name, data, color, fill = false) => ({
  name,
  data,
  type: 'line',
  symbol: 'none',
  lineStyle: { width: 1.6 },
  color,
  areaStyle: fill
    ? {
        color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
          { offset: 0, color: color + '42' },
          { offset: 1, color: color + '00' },
        ]),
      }
    : undefined,
})
function strip(list) {
  return `<div class="strip">${list.map((x, i) => btn(`<div><small>${esc(x.name)}</small><div><b>${num(x.close)}</b>${signed(x.pct)}</div></div><div class="spark" id="s${i}"></div>`, `data-key="idx" data-val="${i}"`, +P.idx === i || (!P.idx && !i) ? 'ticker active' : 'ticker')).join('')}</div>`
}
function sparks(list) {
  list.forEach((x, i) => {
    if (x.bars)
      chart('s' + i, {
        grid: { top: 4, bottom: 4, left: 1, right: 1 },
        tooltip: { show: false },
        xAxis: { show: false, type: 'category' },
        yAxis: { show: false, scale: true },
        series: [
          line(
            x.name,
            x.bars.slice(-24).map((b) => b.close),
            x.pct > 0 ? up : down,
            true,
          ),
        ],
      })
  })
}
function distribution(id, m, filter = {}) {
  chart(
    id,
    {
      grid: { left: 0, right: 0, top: 25, bottom: 23 },
      xAxis: {
        ...axis,
        data: ['跌停', '<-7', '-7~-5', '-5~-2', '-2~0', '平', '0~2', '2~5', '5~7', '>7', '涨停'],
        axisLabel: { fontSize: 10, color: '#979eac', interval: 0 },
      },
      yAxis: { show: false },
      series: [
        {
          name: '家数',
          type: 'bar',
          barWidth: '68%',
          label: { show: true, position: 'top', color: '#c6cbd4', fontSize: 10 },
          data: m.bins.toReversed().map((b) => ({
            name: b.label,
            value: b.count,
            itemStyle: {
              color: b.direction === 'up' ? up : b.direction === 'flat' ? '#787f90' : down,
              borderRadius: [3, 3, 0, 0],
            },
          })),
        },
      ],
    },
    (e) => go('screen', { ...filter, bin: m.bins[10 - e.dataIndex].key }),
  )
}
function ladder(s) {
  if (s.error) return empty(s.error)
  if (!s.groups) return empty('该日缺少连板数据')
  return `<div class="ladder">${Object.entries(s.groups)
    .reverse()
    .map(
      ([level, list]) =>
        `<div><small>${level} 板</small>${list
          .slice(0, 3)
          .map((n) => btn(esc(n), `data-name="${esc(n)}"`))
          .join('')}${list.length > 3 ? btn('+' + (list.length - 3), `data-level="${level}"`, 'link') : ''}</div>`,
    )
    .join('')}</div>`
}
function sentimentMetrics(s) {
  return values(
    [
      ['涨停', `<span class="up">${count(s.ztCount)}</span><small data-delta="ztCount"></small>`],
      ['炸板', count(s.zbCount) + '<small data-delta="zbCount"></small>'],
      ['跌停', `<span class="down">${count(s.dtCount)}</span><small data-delta="dtCount"></small>`],
      ['封板率', num(s.seal, 1) + '%'],
      ['最高板', s.height == null ? '—' : s.height + ' 板'],
      ['昨板溢价', signed(s.premium)],
    ],
    'wide',
  )
}
async function market() {
  const [m, s, ix, sec, rank] = await Promise.all([
    api('market'),
    safe(api('sentiment')),
    api('indices'),
    api('sectors'),
    api('screen', { sort: P.rank || 'pct', limit: 30 }),
  ])
  const ind = ix.rows[P.idx || 0] || ix.rows[0],
    sector = P.sector || sec.rows[0]?.name
  const group = await api('screen', { sector, sort: 'pct', limit: 50 })
  const bars = ind.bars?.slice(-Number(P.span || 60))
  $('main').innerHTML = `<div class="stack">${strip(ix.rows)}
 <div class="grid three">
 ${box(
   '大盘温度',
   `<div class="row"><span class="muted">${ind.name}</span><b class="big">${num(ind.close)}</b>${signed(ind.pct)}</div>
 <div id="mainIndex" class="chart" style="height:184px">${ind.error ? empty(ind.error) : ''}</div>
 <div class="divider"></div><div class="split"><small>全 A 成交额</small><strong>${num(m.amount / 1e12, 3)} 万亿</strong><small>收在均价上</small><strong>${num(m.abovePct, 1)}%</strong></div>`,
   tabs('span', { 20: '20 日', 60: '60 日', 250: '年线' }, P.span || 60),
 )}
 ${box(
   '涨跌分布',
   `<div class="split"><span class="up">上涨 <b class="big">${count(m.up)}</b><small data-delta="up"></small></span><small>平盘 ${m.flat}</small><span class="down"><b class="big">${count(m.down)}</b> 下跌<small data-delta="down"></small></span></div>${rail(m)}
 <div class="chart" id="dist" style="height:164px"></div><div class="divider"></div><div class="split"><small>涨幅中位</small>${signed(m.median)}<small>涨跌比</small><b>${num(m.ratio)}</b><small>样本 ${count(m.total)}</small></div>`,
   link('全部行情', 'screen'),
 )}
 ${box('短线情绪', s.error ? empty(s.error) : sentimentMetrics(s) + `<div class="divider"></div><div class="split"><small>连板梯队</small><small>连板 ${count(s.multi)} 家</small></div>` + ladder(s), link('四池明细', 'sentiment'))}
 </div><div class="grid three">
 ${box('行业排行', table(sec.rows, ['name', 'median', 'red', 'leader'], 'sector', false, sector), link('板块联读', 'sectors', { sector, group: 'basic' }), 'compact')}
 ${box(esc(sector) + ' · 成分股', table(group.rows, ['name', 'close', 'pct', 'amount']), link(group.count + ' 家', 'sectors', { sector, group: 'basic' }), 'compact')}
 ${box('个股榜单', table(rank.rows, ['name', 'close', 'pct', 'amount']), tabs('rank', { pct: '涨幅', amount: '成交额', amplitude: '振幅' }, P.rank || 'pct'), 'compact')}
 </div></div>`
  sparks(ix.rows)
  distribution('dist', m)
  if (bars)
    chart('mainIndex', {
      xAxis: { ...axis, boundaryGap: false, data: bars.map((b) => abbr(b.date)) },
      yAxis,
      series: [
        line(
          ind.name,
          bars.map((b) => b.close),
          blue,
          true,
        ),
      ],
    })
  showChanges()
  footer(
    `Tushare 日线、指数与涨跌停 · 同花顺涨停原因 · 行业目录 ${dateText(m.catalog)}${m.missingPools?.length ? ' · 缺 ' + m.missingPools.join('、') : ''}`,
  )
}
async function showChanges() {
  const id = sequence
  try {
    const h = await api('history', { days: 2 })
    if (sequence !== id || !h.change) return
    for (const node of $$('[data-delta]')) {
      const v = h.change[node.dataset.delta]
      if (v == null) continue
      node.textContent = ' ' + (v > 0 ? '+' : '') + count(v)
      node.title = '较 ' + dateText(h.rows[1].date) + ' 变化'
    }
  } catch (e) {
    if (e.name !== 'AbortError') notify('上日对比未取得')
  }
}
