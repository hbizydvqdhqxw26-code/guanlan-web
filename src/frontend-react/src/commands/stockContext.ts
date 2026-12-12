// 个股看板的固定拼法（《现有组件换画法》·个股看板）：不另写组件，用现有组件在展台拼出四区。
//   头部带   盘口：现价、涨幅、换手、量比、五档；
//   走势区   分时（叠昨收，当天异动落在时间轴上）+ 日 K；
//   归属与原因 异动监控的历史页，按这只股票的代码筛：涨停、开板、大笔买卖的时间线；
//   同组对照 板块成分股的小图画法（所属行业），自己高亮；在展台里点另一只就切到那一只的看板。
// 所属行业不知道时（没有带板块代码进来），同组那一格换成公告。纯数据，可直接单测。

export interface StockContextCell {
  type: string
  x: number
  y: number
  w: number
  h: number
  code?: string
  link?: '1' | '2' | '3' | '4' | 'none'
  params?: Record<string, unknown>
}

export function stockContextCells(code: string, sector: {bk: string; name: string} | null): StockContextCell[] {
  const digits = code.replace(/^(sh|sz|bj)/i, '')
  return [
    {type: 'watchlist', x: 0, y: 0, w: 3, h: 13, code, link: '1'},
    {type: 'minute', x: 3, y: 0, w: 5, h: 13, code, link: '1'},
    {type: 'dayk', x: 8, y: 0, w: 4, h: 13, code, link: '1'},
    {type: 'anomaly', x: 0, y: 13, w: 5, h: 11, link: '1', params: {mode: 'hist', keyword: digits, page: 1}},
    sector
      ? {type: 'constituents', x: 5, y: 13, w: 7, h: 11, link: '1', params: {bk: sector.bk, name: sector.name, view: 'mini', focus: code}}
      : {type: 'ranking', x: 5, y: 13, w: 7, h: 11, code, link: '1'},
  ]
}
