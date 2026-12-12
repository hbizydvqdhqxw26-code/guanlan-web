import type {GridItem, LayoutDef, LinkGroups, PanelInstance} from './appState'

// 首次启动铺的默认预设布局（同步正式版常用工作台布局并补齐验收全覆盖页面）：
// 仅使用公开市场级组件与通用参照标的（宁德时代 / 电池板块），不复制本机用户的自选、连接配置或历史硬编码日期——
// 独立候选版或新机器首次打开即可通过顶栏一键切换 4 个常用布局页，无需每次手动逐个添加组件。

const L = (i: string, x: number, y: number, w: number, h: number): GridItem => ({i, x, y, w, h})

/** 预设联动组：组 1 放一只通用参照股与板块，确保首启成分股/分时/日K均有真实画面。 */
function demoLinks(): LinkGroups {
  return {
    '1': {
      symbol: {code: 'sz300750', name: '宁德时代', type: 'stock'},
      sector: {bk: 'BK1033', name: '电池'},
    },
    '2': {symbol: null, sector: null},
    '3': {symbol: null, sector: null},
    '4': {symbol: null, sector: null},
  }
}

export const DEMO_LAYOUTS: LayoutDef[] = [
  {
    id: 'demo-live',
    title: '看盘',
    links: demoLinks(),
    items: [
      L('d-live-mt', 0, 0, 4, 9),
      L('d-live-br', 4, 0, 4, 10),
      L('d-live-se', 8, 0, 4, 16),
      L('d-live-bd', 0, 9, 4, 10),
      L('d-live-ct', 4, 10, 4, 9),
      L('d-live-ff', 8, 16, 4, 10),
      L('d-live-sc', 0, 19, 8, 8), L('d-live-m',0,27,4,10), L('d-live-k',4,27,4,10),
      L('d-live-an', 8, 26, 4, 11),
      L('d-live-rk', 0, 37, 6, 10), L('d-live-w',6,37,6,10),
    ],
  },
  {
    id: 'demo-intraday',
    title: '盘中盯盘',
    links: demoLinks(),
    items: [
      L('d-in-mt', 0, 0, 5, 9),
      L('d-in-se', 5, 0, 4, 9),
      L('d-in-br', 9, 0, 3, 9),
      L('d-in-ff', 0, 9, 7, 8),
      L('d-in-bd', 7, 9, 5, 8),
      L('d-in-an', 0, 17, 4, 7),
      L('d-in-mn', 4, 17, 4, 7),
      L('d-in-ct', 8, 17, 4, 7),
    ],
  },
  {
    id: 'demo-market',
    title: '盘后',
    links: demoLinks(),
    items: [
      L('d-ld', 0, 0, 7, 12),
      L('d-news', 7, 0, 5, 12),
      L('d-up', 0, 12, 5, 12),
      L('d-zt', 5, 12, 7, 15),
      L('d-lhb', 0, 24, 5, 18),
    ],
  },
  {
    id: 'demo-quotes',
    title: '个股行情',
    links: demoLinks(),
    items: [
      L('d-w1', 0, 0, 4, 24),
      L('d-ob1', 4, 0, 4, 12),
      L('d-k1', 8, 0, 4, 12),
      L('d-mn1', 4, 12, 4, 12),
      L('d-fn1', 8, 12, 4, 12),
      L('d-ft1', 0, 24, 12, 12),
    ],
  },
]

export const DEMO_PANELS: Record<string, PanelInstance> = {
  // 1. 看盘（对齐正式版主屏）
  'd-live-mt': {id: 'd-live-mt', type: 'markettemp', link: '1'},
  'd-live-br': {id: 'd-live-br', type: 'breadth', link: '1'},
  'd-live-se': {id: 'd-live-se', type: 'sentiment', link: '1'},
  'd-live-bd': {id: 'd-live-bd', type: 'board', link: '1', params: {tab: 'rank', board: 'industry', level: 2, display: 'relationship'}},
  'd-live-ct': {id: 'd-live-ct', type: 'constituents', link: '1', params: {view: 'table'}},
  'd-live-ff': {id: 'd-live-ff', type: 'fundflow', link: '1', params: {tab: 'stock', ind: 'money', view: 'rank', dir: 'out', kind: 'industry', stock: 'r3_net'}},
  'd-live-sc': {id: 'd-live-sc', type: 'comparison', link: '1'},
  'd-live-an': {id: 'd-live-an', type: 'anomaly', link: '1', params: {aggregate: true, mode: 'rt', preset: 'all'}},
  'd-live-rk': {id: 'd-live-rk', type: 'ranking', link: '1'},

  // 2. 盘中盯盘（对齐正式版盘中屏）
  'd-in-mt': {id: 'd-in-mt', type: 'markettemp', link: '1'},
  'd-in-se': {id: 'd-in-se', type: 'sentiment', link: '1'},
  'd-in-br': {id: 'd-in-br', type: 'breadth', link: '1'},
  'd-in-ff': {id: 'd-in-ff', type: 'fundflow', link: '1', params: {tab: 'concept', view: 'rank', dir: 'out'}},
  'd-in-bd': {id: 'd-in-bd', type: 'board', link: '1', params: {display: 'relationship', level: 2, board: 'concept'}},
  'd-in-an': {id: 'd-in-an', type: 'anomaly', link: '1', params: {aggregate: true, preset: 'all', page: 1, mode: 'rt'}},
  'd-in-mn': {id: 'd-in-mn', type: 'minute', link: '1'},
  'd-in-ct': {id: 'd-in-ct', type: 'constituents', link: '1', params: {view: 'table'}},

  // 3. 盘后（对齐正式版盘后屏，不写死旧交易日）
  'd-ld': {id: 'd-ld', type: 'ladder', link: '1'},
  'd-news': {id: 'd-news', type: 'sentiment', link: '1'},
  'd-up': {id: 'd-up', type: 'anomaly', link: '1', params: {view: 'ladder'}},
  'd-zt': {id: 'd-zt', type: 'ztPool', link: '1', params: {pool: 'zt', sort: '', asc: false, screen: '', view: 'table'}},
  'd-lhb': {id: 'd-lhb', type: 'ranking', link: '1', params: {tab: 'summary', reason: '', sub: 'hot'}},

  'd-w1': {id:'d-w1',type:'watchlist',link:'1'},
  'd-ob1': {id:'d-ob1',type:'minute',link:'1'},
  'd-k1': {id:'d-k1',type:'dayk',link:'1'},
  'd-mn1': {id:'d-mn1',type:'board',link:'1'},
  'd-fn1': {id:'d-fn1',type:'constituents',link:'1'},
  'd-ft1': {id:'d-ft1',type:'ranking',link:'1'},
  'd-live-k': {id:'d-live-k',type:'dayk',link:'1'},
  'd-live-m': {id:'d-live-m',type:'minute',link:'1'},
  'd-live-w': {id:'d-live-w',type:'watchlist',link:'1'},
}

export const DEMO_ACTIVE = 'demo-live'

function cloneLinks(links: LinkGroups): LinkGroups {
  return {
    '1': {symbol: links['1'].symbol ? {...links['1'].symbol} : null, sector: links['1'].sector ? {...links['1'].sector} : null},
    '2': {symbol: links['2'].symbol ? {...links['2'].symbol} : null, sector: links['2'].sector ? {...links['2'].sector} : null},
    '3': {symbol: links['3'].symbol ? {...links['3'].symbol} : null, sector: links['3'].sector ? {...links['3'].sector} : null},
    '4': {symbol: links['4'].symbol ? {...links['4'].symbol} : null, sector: links['4'].sector ? {...links['4'].sector} : null},
  }
}

/** 首启要灌进 app 的那部分状态（深拷贝，避免运行时改动污染静态常量）。 */
export function demoState(): {layouts: LayoutDef[]; panels: Record<string, PanelInstance>; activeLayout: string} {
  return {
    layouts: DEMO_LAYOUTS.map(l => ({
      ...l,
      links: cloneLinks(l.links),
      items: l.items.map(it => ({...it})),
    })),
    panels: Object.fromEntries(
      Object.entries(DEMO_PANELS).map(([k, v]) => [
        k,
        {
          ...v,
          ...(v.params ? {params: JSON.parse(JSON.stringify(v.params)) as Record<string, unknown>} : {}),
          ...(v.symbol ? {symbol: {...v.symbol}} : {}),
        },
      ]),
    ),
    activeLayout: DEMO_ACTIVE,
  }
}
