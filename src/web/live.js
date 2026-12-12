async function livePage() {
  const direction = P.direction || 'in',
    mode = P.mode || 'leaders'
  const [v, f] = await Promise.all([api('live'), safe(api('flow', { direction }))])
  const m = v.stats
  $('main').innerHTML = `<div class="stack">
 ${box(
   '最新快照 · ' + dateText(v.date),
   values([
     ['上涨', `<span class="up">${count(m.up)}</span>`],
     ['平盘', m.flat],
     ['下跌', `<span class="down">${count(m.down)}</span>`],
     ['涨幅中位', signed(m.median)],
     ['成交额', money(m.amount)],
     ['覆盖', count(m.total) + ' / ' + count(v.universe)],
   ]) +
     rail(m) +
     `<div class="split row"><small>Tushare rt_k · 报价时间 ${v.start} 至 ${v.end} · 仅计当日有效成交</small><small>请求 ${v.requested||v.at}（沪） 采集 · 缓存 30 秒 · 前台每 35 秒刷新</small></div>`,
   '<div class="row">'+link('同刻看盘','market',{date:null,mode:'live'})+link('晋级与名单','sentiment',{date:null,mode:'live'})+btn(icon('refresh-cw') + ' 刷新', 'data-retry', 'ghost')+'</div>',
 )}
 <div class="grid two">
 ${box('个股榜单', table(v[mode], ['name', 'close', 'pct', 'amount', 'amplitude', 'vwap']), tabs('mode', { leaders: '涨幅', losers: '跌幅' }, mode))}
 ${box('资金流向', f.error ? empty(f.error) : `<small>${esc(f.source)} · ${dateText(f.date)} · ${f.coverage} / ${f.universe} 家</small>` + table(f.rows, ['name', 'pct', 'net', 'netRatio', 'small']), tabs('direction', { in: '主力流入', out: '主力流出' }, direction))}
 </div></div>`
  footer('最新行情单独取样，点击个股打开最近盘后日与最新盘口。')
}
async function showPapers(kind) {
  const code = P.code || '300750.SZ'
  const heading = title(esc(code) + (kind === 'notice' ? ' · 公司公告' : ' · 机构研报'), btn(icon('x'), 'data-close'))
  modal(heading + '<div class="loading">读取公开资料</div>')
  const v = await safe(api('papers', { code, kind }))
  if (!$('dialog').open) return
  $('#detail').innerHTML =
    heading +
    (v.error
      ? empty(v.error)
      : `<small>${esc(v.source)} · 截止 ${dateText(day)}</small><div class="divider"></div>` +
        (v.rows
          .map(
            (x) =>
              `<a href="${esc(x.url)}" class="row padded" target="_blank" rel="noopener noreferrer"><small style="white-space:nowrap">${esc(x.date)}</small>${esc(x.title)}${icon('external-link')}</a>`,
          )
          .join('') || empty('首批记录未命中这个时间窗')))
}
