function plotK(bars, study) {
  const dates = bars.map((b) => dateText(b.date)),
    grid = [
      { top: 22, left: 60, right: 20, height: '55%' },
      { top: '66%', left: 60, right: 20, height: '19%' },
    ]
  const items = [
    {
      type: 'candlestick',
      name: '开收低高',
      data: bars.map((b) => [b.open, b.close, b.low, b.high]),
      itemStyle: { color: up, color0: down, borderColor: up, borderColor0: down },
    },
    ...['ma5', 'ma10', 'ma20', 'ma60'].map((k, i) =>
      line(
        k.toUpperCase(),
        bars.map((b) => b[k] ?? null),
        [gold, blue, '#b593ff', '#61d4c9'][i],
      ),
    ),
  ]
  const indicators = { macd: ['dif', 'dea'], kdj: ['k', 'd', 'j'], rsi: ['rsi'], vol: [] }
  if (study === 'vol' || study === 'macd')
    items.push({
      name: study === 'vol' ? '成交量（手）' : 'MACD',
      type: 'bar',
      xAxisIndex: 1,
      yAxisIndex: 1,
      data: bars.map((b) => ({
        value: b[study],
        itemStyle: { color: (study === 'vol' ? b.close >= b.open : b.macd >= 0) ? up : down },
      })),
    })
  indicators[study].forEach((k, i) =>
    items.push({
      ...line(
        k.toUpperCase(),
        bars.map((b) => b[k] ?? null),
        [gold, blue, '#b593ff'][i],
      ),
      xAxisIndex: 1,
      yAxisIndex: 1,
    }),
  )
  chart('chart', {
    grid,
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'cross' },
      confine: true,
      backgroundColor: '#222632',
      textStyle: { color: '#fff', fontSize: 12 },
      formatter: (ps) => {
        const b = bars[ps[0].dataIndex]
        return (
          dateText(b.date) +
          '<br>开 ' +
          num(b.open) +
          '　高 ' +
          num(b.high) +
          '<br>收 ' +
          num(b.close) +
          '　低 ' +
          num(b.low) +
          '<br>涨跌 ' +
          signed(b.pct) +
          '<br>成交额 ' +
          money(b.amount) +
          '<br>' +
          ps
            .slice(1)
            .map((p) => p.marker + ' ' + p.seriesName + '　' + num(p.value))
            .join('<br>')
        )
      },
    },
    xAxis: grid.map((_, i) => ({
      ...axis,
      data: dates,
      gridIndex: i,
      axisLabel: { show: i === 1, fontSize: 11, color: '#a2a9b6' },
    })),
    yAxis: grid.map((_, i) => ({
      ...yAxis,
      gridIndex: i,
      splitNumber: i ? 2 : 5,
      axisLabel: { color: '#a2a9b6', formatter: (n) => (i && study === 'vol' ? num(n / 10000, 0) + '万' : num(n)) },
    })),
    dataZoom: [
      { type: 'inside', xAxisIndex: [0, 1], startValue: Math.max(0, bars.length - 110), endValue: bars.length - 1 },
      {
        type: 'slider',
        xAxisIndex: [0, 1],
        bottom: 0,
        height: 22,
        borderColor: '#303541',
        fillerColor: '#4677d53a',
        backgroundColor: '#111419',
        textStyle: { color: '#bbc6d9' },
      },
    ],
    series: items,
  })
}
function minutePlot(rows) {
  const axes = rows.map((x) => x.time)
  chart('chart', {
    grid: [
      { top: 23, left: 55, right: 24, height: '60%' },
      { top: '71%', left: 55, right: 24, height: '22%' },
    ],
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    xAxis: [0, 1].map((i) => ({
      ...axis,
      gridIndex: i,
      data: axes,
      boundaryGap: false,
      axisLabel: { show: !i, interval: 59, color: '#939caf' },
    })),
    yAxis: [
      yAxis,
      {
        ...yAxis,
        gridIndex: 1,
        splitNumber: 2,
        axisLabel: { color: '#939caf', formatter: (v) => (v >= 10000 ? num(v / 10000, 1) + '万' : v) },
      },
    ],
    series: [
      line(
        '分时价',
        rows.map((x) => x.close),
        blue,
        true,
      ),
      line(
        '成交均价',
        rows.map((x) => x.avg),
        gold,
      ),
      {
        name: '成交量（手）',
        type: 'bar',
        color: '#5286d6',
        xAxisIndex: 1,
        yAxisIndex: 1,
        data: rows.map((x) => x.vol),
      },
    ],
  })
}
function bookView(v) {
  const side = (items, buy) =>
    items
      .map(
        ([price, lots], i) =>
          `<div class="split"><small>${buy ? '买' : '卖'}${buy ? i + 1 : 5 - i}</small><b class="${tone(price - v.prev)}">${price ? num(price) : '—'}</b><span>${count(lots)} 手</span></div>`,
      )
      .join('')
  return `<div class="stack" style="gap:6px">${side(v.ask, false)}<div class="split"><b class="${tone(v.pct)}">${num(v.close)}</b>${signed(v.pct)}</div>${side(v.bid, true)}</div><div class="divider"></div><small>腾讯 · ${dateText(v.date)} ${v.time.replace(/(..)(..)(..)/, '$1:$2:$3')}</small>`
}
async function stock() {
  const code = P.code || '300750.SZ',
    period = P.period || 'D',
    minute = period === 'min',
    adj = P.adj || 'raw',
    study = P.study || 'vol'
  const [data, w] = await Promise.all([
    api('stock', { code, period: minute ? 'D' : period, adj: minute ? 'raw' : adj }),
    safe(api('watch')),
  ])
  const q = data.quote || { code },
    isLatest = day === days[0],
    star = w.codes?.includes(code)
  const evidence = `<div class="help">${data.note ? esc(data.note) : esc(q.industry || '未分类') + ' · ' + esc(q.market || code)} ${q.reason ? '　' + esc(q.reason) : ''}</div>`
  const info = values([
    ['今开', num(q.open)],
    ['最高', num(q.high)],
    ['最低', num(q.low)],
    ['昨收', num(q.prev)],
    ['成交额', money(q.amount)],
    ['均价', num(q.vwap)],
  ])
  $('main').innerHTML = `<div class="grid withside"><div class="stack">
 <section><div class="split row"><div class="row"><h1>${esc(q.name || code)}</h1><small>${esc(code)}</small>${btn(icon('star') + (star ? '已自选' : '加自选'), `data-star="${code}"`, star ? 'gold' : 'ghost')}<strong class="big ${tone(q.pct)}">${num(q.close)}</strong>${signed(q.pct)}</div>
 ${q.industry ? link('行业联读', 'sectors', { sector: q.industry, group: 'basic' }) : ''}</div><div class="split row">${evidence}<div class="flex">${btn('公告', 'data-paper=notice', 'link')}${btn('研报', 'data-paper=report', 'link')}</div></div><div class="divider"></div>${info}</section>
 <section>
 <div class="split row">${tabs('period', { min: '分时', D: '日 K', W: '周 K', M: '月 K' }, period)}
 ${minute ? '' : tabs('adj', { raw: '不复权', qfq: '前复权', hfq: '后复权' }, adj) + tabs('study', { vol: '成交量', macd: 'MACD', kdj: 'KDJ', rsi: 'RSI' }, study)}</div>
 <div class="padded legend">${minute ? '<span class="accent">分时</span><span class="gold">均价</span>' : '<span class="gold">MA5</span><span class="accent">MA10</span><span style="color:#b593ff">MA20</span><span style="color:#61d4c9">MA60</span>'}<span id="quoteSource" class="muted"></span></div>
 <div id="chart">${minute ? '<div class="loading">读取分时</div>' : ''}</div>
 <div class="split replay"><small id="replayTime"></small>${minute ? '<input id="replay" aria-label="分时回放" type="range" class="spacer" min="1"><button id="play" class="ghost">回放</button>' : '<small>滚轮缩放 · 拖动平移 · 十字线联读</small>'}</div></section></div>
 <div class="stack">
 ${isLatest ? box('最新盘口', '<div id="book"><div class="empty">读取最新报价</div></div>', btn(icon('refresh-cw'), 'data-book aria-label="刷新盘口"')) : box('历史观察', `<p class="muted">${dateText(day)} 盘后 · 历史五档未覆盖</p>` + link('回到最近交易日', 'stock', { date: days[0], code }))}
 ${box('自选股', w.rows?.length ? table(w.rows, ['name', 'close', 'pct'], 'code', false, code) : empty(w.error || '点击星标加入本机自选'), '<small>所选交易日</small>')}
 ${box(
   '行情指标',
   values([
     ['换手率', q.turn == null ? '—' : num(q.turn) + '%'],
     ['振幅', q.amplitude == null ? '—' : num(q.amplitude) + '%'],
     ['量比', num(q.ratio)],
     ['市净率', num(q.pb)],
     ['市盈率 TTM', num(q.pe)],
     ['流通市值', money(q.cap)],
   ]) + `<p class="help padded">— 表示来源无数据或受接口频次限制</p>`,
 )}
 </div></div>`
  if (isLatest) {
    const refresh = async () => {
      const el = $('#book')
      const v = await safe(api('book', { code }))
      el.innerHTML = v.error ? empty(v.error) : bookView(v)
    }
    $('[data-book]').onclick = refresh
    refresh().catch(() => {})
  }
  if (!minute) {
    plotK(data.bars, study)
    $('#quoteSource').textContent = data.source + ' · ' + data.bars.length + ' 根'
  } else {
    const v = await safe(api('minute', { code }))
    if (v.error) {
      $('#chart').innerHTML = empty(v.error)
      $('#play').hidden = true
      $('#replay').hidden = true
    } else {
      $('#chart').innerHTML = ''
      $('#quoteSource').textContent = v.source + ' · ' + v.rows.length + ' 个时点'
      const slide = $('#replay'),
        play = $('#play')
      slide.max = v.rows.length
      slide.value = slide.max
      const draw = () => {
        minutePlot(v.rows.slice(0, +slide.value))
        $('#replayTime').textContent = v.rows[slide.value - 1].time
      }
      slide.oninput = draw
      draw()
      play.onclick = () => {
        if (timer) {
          clearInterval(timer)
          timer = 0
          play.textContent = '继续'
          return
        }
        if (slide.value === slide.max) slide.value = 1
        play.textContent = '暂停'
        timer = setInterval(() => {
          slide.stepUp()
          draw()
          if (slide.value === slide.max) {
            clearInterval(timer)
            timer = 0
            play.textContent = '回放'
          }
        }, 200)
      }
    }
  }
  footer('收盘价与盘口均不复权 · 日线 Tushare · 周月线按交易日合并，包含所选日所在的未完周期')
}
