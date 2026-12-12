async function sentiment() {
  const [s, h] = await Promise.all([api('sentiment'), api('history', { days: 6 })])
  const key = P.pool || 'zt',
    list = key === 'lhb' ? await safe(api('lhb')) : null
  const pools = [...Object.entries(poolNames), ['lhb', '龙虎榜']]
  const grid = `<div class="cards">${h.rows.map((x) => btn(`<div class="split"><small>${abbr(x.date)}</small><span class="up">${x.height != null ? x.height + ' 板' : '—'}</span></div><b>${count(x.ztCount)} <small>涨停</small></b><small>${x.groups?.[x.height]?.slice(0, 2).map(esc).join(' · ') || '暂无连板记录'}</small>`, `data-day="${x.date}"`, x.date === day ? 'on' : '')).join('')}</div>`
  const keys = ['name', 'pct', 'level', 'first', 'last', 'opens', 'fund', 'turn', 'reason']
  label.opens = '开板'
  $('main').innerHTML =
    `<div class="stack"><div class="split"><h1>连板天梯</h1>${link('历史观察', 'history')}</div>${grid}
 <div class="grid aside"><div class="stack">
 ${box('短线情绪', sentimentMetrics(s) + '<div class="divider"></div>' + ladder(s), `<small>${abbr(day)}</small>`)}
 ${box(
   '昨日涨停跟踪',
   values([
     ['昨日样本', s.yztCount],
     ['晋级家数', s.advanced],
     ['晋级率', num(s.promotion, 1) + '%'],
   ]) +
     '<div class="divider"></div>' +
     link('查看固定名单', 'history', { tab: 'track' }),
 )}
 </div>
 ${box(list ? '龙虎榜' : '涨跌停池', list ? (list.error ? empty(list.error) : table(list.list, ['name', 'pct', 'net', 'buy', 'sell', 'reason'], 'seat')) : s[key] ? table(s[key], key === 'yzt' ? ['name', 'pct', 'level', 'first'] : key === 'zt' ? keys : ['name', 'pct', 'first', 'last', 'turn']) : empty('当日缺少这个池，不能按零家处理'), tabs('pool', Object.fromEntries(pools.map(([k, n]) => [k, n + ' ' + (s[k + 'Count'] ?? '')])), key))}
 </div></div>`
  showChanges()
  footer(
    list
      ? 'Tushare · 按股票保留净买入最大记录，点击查看分原因席位'
      : s.source + (s.reasonError ? ' · 题材缺失' : '') + ' · 昨涨停的连板与首封取自前一交易日',
  )
}
async function seats(code) {
  modal(title(esc(code) + ' · 龙虎榜席位', btn(icon('x'), 'data-close')) + '<div class="loading">读取买卖席位</div>')
  const data = await safe(api('lhb', { code }))
  if (!$('dialog').open) return
  $('#detail').innerHTML =
    title(esc(code) + ' · 龙虎榜席位', btn(icon('x'), 'data-close')) +
    link('查看个股', 'stock', { code }) +
    (data.error
      ? empty(data.error)
      : ['BUY', 'SELL']
          .map(
            (side) =>
              `<div class="divider"></div><h3>${side === 'BUY' ? '买入' : '卖出'}席位</h3>` +
              table(data[side], ['name', 'buy', 'sell', 'net', 'reason'], ''),
          )
          .join(''))
}
async function sectors() {
  const kind = P.group || 'industry',
    board = !['theme', 'basic'].includes(kind)
  const sec = await api('sectors', { group: kind })
  const selected = sec.rows.find((x) => x.name === P.sector) || sec.rows[0]
  if (!selected) throw Error('所选日期没有可用板块')
  const sector = selected.name
  const filter = board ? { board: selected.code } : kind === 'theme' ? { tag: sector } : { sector }
  const group = await api('screen', { ...filter, sort: P.sort || 'amount', order: P.order, limit: 6000 })
  const controls = tabs(
    'group',
    {
      industry: '二级行业',
      concept: '概念',
      region: '地域',
      primary: '一级行业',
      detail: '三级行业',
      basic: '基础行业',
      theme: '涨停题材',
    },
    kind,
  )
  const unit = board ? '板块涨幅' : '中位涨幅'
  const m = group.stats
  $('main').innerHTML =
    `<div class="stack"><div class="row">${controls}<small>${esc(sec.source)}</small></div><div class="grid aside">
 ${box('板块排行', table(sec.rows, board ? ['name', 'pct', 'up', 'down'] : ['name', 'median', 'red', 'total'], 'sector', false, sector), `<input id="findBoard" placeholder="搜索 ${sec.rows.length} 个板块" aria-label="搜索板块" style="width:146px">`)}
 <div class="stack">
 ${box(
   esc(sector) + (board ? ' · ' + esc(selected.code) + '　' + signed(selected.pct) : ''),
   values([
     ['涨幅中位', signed(m.median)],
     ['上涨', `<span class="up">${m.up}</span>`],
     ['平盘', m.flat],
     ['下跌', `<span class="down">${m.down}</span>`],
     ['成交额', money(m.amount)],
     ['均价上方', num(m.abovePct, 1) + '%'],
   ]) +
     rail(m) +
     '<div id="relation" class="plot"></div>',
   tabs('view', { map: '板块关系', bins: '涨跌分布' }, P.view || 'map'),
 )}
 ${box('成分股 · ' + group.count + (board ? ' / ' + group.members : ''), table(group.rows, ['name', 'close', 'pct', 'amount', 'amplitude', 'turn', 'vwap', 'level'], 'code', true), link('加入选股条件', 'screen', filter))}
 </div></div></div>`
  if (P.view === 'bins') distribution('relation', m, filter)
  else
    chart(
      'relation',
      {
        grid: { left: 42, right: 50, top: 24, bottom: 28 },
        tooltip: {
          trigger: 'item',
          formatter: (p) =>
            esc(p.name) +
            '<br>上涨占比 ' +
            p.value[0] +
            '%<br>' +
            unit +
            ' ' +
            p.value[1] +
            '%<br>' +
            (board ? '涨跌家数 ' + count(p.value[2]) : '成交额 ' + money(p.value[2])),
        },
        xAxis: { ...yAxis, min: 0, max: 100, name: '上涨比', axisLabel: { formatter: '{value}%' } },
        yAxis: { ...yAxis, name: unit, axisLabel: { formatter: '{value}%' } },
        series: [
          {
            type: 'scatter',
            data: sec.rows
              .filter((x) => x.red != null)
              .map((x) => ({
                name: x.name,
                value: [x.red, board ? x.pct : x.median, board ? x.moving : x.amount],
                itemStyle: {
                  color: x.name === sector ? blue : (board ? x.pct : x.median) > 0 ? up : down,
                  opacity: x.name === sector ? 1 : 0.66,
                },
                label: { show: x.name === sector, color: '#e6ecff', position: 'top', formatter: '{b}' },
              })),
            symbolSize: (v) => Math.min(42, 6 + Math.sqrt(board ? v[2] : v[2] / 1e8)),
            emphasis: { label: { show: true, formatter: '{b}', position: 'top', color: 'white' } },
          },
        ],
      },
      (e) => change({ sector: e.name }),
    )
  const groupTable = $('.aside .table')
  $('#findBoard').oninput = (e) => {
    const term = e.target.value.trim().toLowerCase()
    for (const tr of groupTable.querySelectorAll('tbody tr'))
      tr.hidden = !tr.dataset.sector.toLowerCase().includes(term)
    groupTable.scrollTop = 0
  }
  if (groupTable?.querySelector('.sel'))
    groupTable.scrollTop = Math.max(0, groupTable.querySelector('.sel').offsetTop - groupTable.offsetTop - 90)
  footer(
    board
      ? 'Tushare dc_member · 当日有成交样本 / 所选日成分 · 气泡为涨跌家数，横轴上涨占比不含平盘'
      : kind === 'theme'
        ? '同一只股票可命中多个题材 · 仅含涨停股'
        : `Tushare 行业目录 ${dateText(sec.catalog)} · 历史不还原当时归属 · 气泡大小表示成交额`,
  )
}
const presets = [
  ['全市场', '全部有成交 A 股', {}],
  ['首板涨停 · 非 ST', '当日涨停且连板数为 1', { pool: 'zt', minlevel: 1, maxlevel: 1, nost: 1 }],
  ['昨日涨停', '观察今日承接', { pool: 'yzt' }],
  ['连板强势 · 非 ST', '当日二连板及以上', { pool: 'zt', minlevel: 2, nost: 1 }],
  ['冲高回落', '曾封涨停，收盘未封住', { pool: 'zb' }],
  ['放量走强', '涨幅 ≥ 3%，成交量 ≥ 前 5 日均量 1.5 倍', { minpct: 3, minvol5: 1.5, above: 1 }],
  ['高成交额', '成交额 ≥ 20 亿，收在均价上', { minamount: 20, above: 1, nost: 1 }],
]
function options(entries, current) {
  return Object.entries(entries)
    .map(([k, v]) => `<option value="${esc(k)}" ${k === current ? 'selected' : ''}>${esc(v)}</option>`)
    .join('')
}
async function screen() {
  const [v, sec] = await Promise.all([api('screen', { ...P, study: 1, limit: 100 }), api('sectors')])
  const field = (k, t) =>
    `<label>${t}<input type="number" step="any" name="${k}" value="${esc(P[k])}" placeholder="不限"></label>`
  const check = (k, t) =>
    `<label><input type="checkbox" name="${k}" value="1" ${P[k] === '1' ? 'checked' : ''}>${t}</label>`
  const select = (k, opts) => `<select name="${k}">${options(opts, P[k])}</select>`
  const offset = Number(P.offset || 0)
  const control = `<small>${v.basicCount ? 'Tushare 日频指标 ' + v.basicCount + ' 家' : '换手仅覆盖涨跌停池内已知样本'}</small><form id="filters" class="stack">
 <div class="flex">${select('venue', { '': '全部 A 股', 主板: '主板', 创业板: '创业板', 科创板: '科创板', 北交所: '北交所' })}
 ${select('sector', { '': '全部行业', ...Object.fromEntries(sec.rows.map((x) => [x.name, x.name])) })}
 ${select('pool', { '': '不限股票池', ...poolNames })}
 ${check('nost', '除 ST')}${check('above', '收在均价上方')}
 ${['board', 'tag']
   .filter((k) => P[k])
   .map((k) => btn(esc(P[k]) + ' ×', `type="button" data-key="${k}" data-val=""`, 'chip on'))
   .join('')}
 ${P.bin ? btn(esc(v.stats.bins.find((x) => x.key === P.bin)?.label) + ' ×', 'type="button" data-key="bin" data-val=""', 'chip on') : ''}</div>
 <div class="flex">${field('minpct', '涨幅 ≥ %')}${field('maxpct', '≤ %')}${field('minamount', '成交额 ≥ 亿')}${field('minvol5', '倍量 ≥')}${field('minlevel', '连板 ≥')}${field('maxlevel', '≤')}</div>
 <div class="flex"><input name="q" placeholder="代码 / 名称" value="${esc(P.q)}" style="width:138px"><input name="theme" placeholder="涨停题材关键词" value="${esc(P.theme)}" style="width:160px">
 ${field('minturn', '换手 ≥ %')}${field('minratio', '量比 ≥')}${field('mincap', '流通 ≥ 亿')}${field('maxpe', '市盈 ≤')}${field('minclose', '股价 ≥')}${field('maxclose', '≤')}<span class="spacer"></span>${btn('重置', 'type="button" data-preset="0"', 'ghost')}${btn('筛选', 'type="submit"', 'primary')}</div></form>`
  $('main').innerHTML = `<div class="grid aside">
 ${box('策略库', presets.map(([n, h], i) => btn(`<span>${n}<small>${h}</small></span>${icon('chevron-right')}`, `data-preset="${i}"`, 'preset ' + (P.preset == i || (!Object.keys(P).some((k) => k != 'date') && !i) ? 'on' : ''))).join(''))}
 <div class="stack">${box('条件选股', control, `<small>条件同时满足</small>`)}
 ${box(count(v.count) + ' 只命中', table(v.rows, ['name', 'close', 'pct', 'amount', 'turn', 'ratio', 'level', 'vol5', 'ret5', 'industry', 'vwap', 'amplitude', 'cap', 'pe'], 'code', true), `<div class="flex"><small>平均 ${signed(v.stats.mean)}　涨 ${v.stats.up} / 跌 ${v.stats.down}</small>${btn('导出 CSV', 'data-export', 'ghost')}${btn(icon('chevron-left'), `data-offset="${offset - 100}" ${offset <= 0 ? 'disabled' : ''}`)}<small>${offset / 100 + 1} / ${Math.ceil(v.count / 100) || 1}</small>${btn(icon('chevron-right'), `data-offset="${offset + 100}" ${offset + 100 >= v.count ? 'disabled' : ''}`)}</div>`)}
 </div></div>`
  $('#filters').onsubmit = (e) => {
    e.preventDefault()
    go('screen', { ...Object.fromEntries(new FormData(e.target)), bin: P.bin, board: P.board, tag: P.tag })
  }
  footer(
    `日线 Tushare · 倍量为当日成交量 / 前 5 交易日均量 · ${v.basicCount ? '日频指标 ' + v.basicCount + ' 家' : '日频指标未取得，换手仅显示池内已知值'}`,
  )
}
async function historyPage() {
  const tab = P.tab || 'trend',
    dates = days.slice(days.indexOf(day) + 1),
    anchor = P.anchor || dates[0]
  const head = `<div class="split row"><h1>历史观察</h1>${tabs('tab', { trend: '市场演变', track: '固定名单' }, tab)}</div>`
  if (tab === 'track') {
    const pool = P.pool || 'zt',
      v = await api('track', { anchor, pool })
    $('main').innerHTML = `<div class="stack">${head}${box(
      '跨日跟踪',
      `<div class="flex">固定在 <select id="anchor">${options(Object.fromEntries(dates.map((d) => [d, dateText(d)])), anchor)}</select>${tabs('pool', { zt: '涨停', zb: '炸板', dt: '跌停' }, pool)} · 观察日 ${dateText(day)}</div><div class="divider"></div>` +
        values([
          ['原名单', v.total],
          ['有成交', v.rows.length],
          ['上涨', v.stats.up],
          ['下跌', v.stats.down],
          ['当日中位', signed(v.stats.median)],
          ['均价上方', num(v.stats.abovePct, 1) + '%'],
        ]),
    )}
  ${box('名单明细', table(v.rows, ['name', 'anchorClose', 'anchorLevel', 'close', 'pct', 'rawChange', 'amount', 'level', 'industry']))}</div>`
    $('#anchor').onchange = (e) => change({ anchor: e.target.value })
    footer(v.note)
    return
  }
  const h = await api('history', { days: P.days || 10 }),
    rows = h.rows.toReversed()
  $('main').innerHTML = `<div class="stack">${head}
 ${box('市场宽度与涨停家数', '<div class="legend"><span class="accent">上涨占比 %</span><span class="up">涨停家数</span><span class="gold">炸板家数</span></div><div id="history"></div>', tabs('days', { 5: '5 日', 10: '10 日', 20: '20 日', 30: '30 日' }, P.days || 10))}
 ${box('逐日对照', table(h.rows, ['date', 'up', 'flat', 'down', 'median', 'amount', 'abovePct', 'ztCount', 'zbCount', 'dtCount', 'seal', 'height', 'premium', 'promotion'], 'day', false, day), '<small>选择一行回到当日看盘</small>')}</div>`
  chart(
    'history',
    {
      xAxis: { ...axis, data: rows.map((r) => abbr(r.date)) },
      yAxis: [
        { ...yAxis, min: 0, max: 100 },
        { ...yAxis, min: 0, splitLine: { show: false } },
      ],
      series: [
        line(
          '上涨占比 %',
          rows.map((r) => r.red),
          blue,
          true,
        ),
        ...['ztCount', 'zbCount'].map((k, i) => ({
          name: label[k],
          type: 'bar',
          data: rows.map((x) => x[k]),
          color: i ? gold : up,
          yAxisIndex: 1,
          barMaxWidth: 18,
        })),
      ],
    },
    (e) => go('market', { date: rows[e.dataIndex].date }),
  )
  footer('Tushare 涨跌停池与日线 · — 表示该日缺少数据')
}
