// 板块看板沿用展台的独立联动组，复用板块排行、板块日 K 与成分走势。
export interface BoardContextCell {
  type: string
  x: number
  y: number
  w: number
  h: number
  code?: string
  link?: '1' | '2' | '3' | '4' | 'none'
  params?: Record<string, unknown>
}

export function boardContextCells(bk: string, name: string, kind: 'industry' | 'concept'): BoardContextCell[] {
  return [
    {type: 'board', x: 0, y: 0, w: 6, h: 10, code: bk, link: '1', params:{board:kind}},
    {type: 'dayk', x: 6, y: 0, w: 6, h: 10, link: '1', params: {tab: kind === 'concept' ? 'concept' : 'sector', sel: bk, selName: name}},
    {type: 'constituents', x: 0, y: 10, w: 12, h: 14, link: '1', params: {bk, name, view: 'overlay'}},
  ]
}
