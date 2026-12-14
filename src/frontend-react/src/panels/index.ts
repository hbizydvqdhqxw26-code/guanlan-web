import { definePanel, type PanelDef } from '../core/panels'
import { MarketTempView } from './markettemp/MarketTempView'
import { BreadthView } from './breadth/BreadthView'
import { SentimentView } from './sentiment/SentimentView'
import { SuperchartPanel } from './superchart/Panel'
import { Comparison } from '../views/Comparison'
import { LadderView } from './ladder/LadderView'
import { ZtPoolView } from './pool/ZtPoolView'
import { BoardView } from './board/BoardView'
import { ConstituentsView } from './constituents/ConstituentsView'
import { RankingView } from './ranking/RankingView'
import { WatchlistView } from './watchlist/WatchlistView'
import { ScreenerView } from './screener/ScreenerView'
import { MinuteView, DayKView } from './Charts'
function add(type: string, title: string, group: PanelDef['group'], View: PanelDef['View'], description: string) {
  definePanel({
    type,
    title,
    group,
    View,
    description,
    projection: type,
    commands: [],
    defaultW: ['comparison', 'superchart', 'screener'].includes(type) ? 8 : 4,
    defaultH: 10,
    minPxW: 236,
    minPxH: 194,
    headerSymbol: type === 'minute' || type === 'dayk',
  })
}
add('markettemp', '大盘温度', '大盘与资金', MarketTempView, '指数、个股中位与成交进度')
add('breadth', '涨跌分布', '大盘与资金', BreadthView, '市场广度与各档完整样本')
add('sentiment', '短线情绪', '大盘与资金', SentimentView, '涨跌停、晋级与昨板反馈')
add('fundflow', '资金流向', '大盘与资金', RankingView, '主力资金日榜')
add('comparison', '市场与短线 · 逐日对照', '大盘与资金', Comparison, '市场广度、短线与连板个股轨迹')
add('board', '板块排行', '板块与连板', BoardView, '行业与概念关系图、排行')
add('constituents', '板块成分股', '板块与连板', ConstituentsView, '同组涨跌、分时及走势叠加')
add('ladder', '连板天梯', '板块与连板', LadderView, '多日连板矩阵')
add('ztPool', '四池', '板块与连板', ZtPoolView, '涨停、炸板、跌停与昨日涨停')
add('watchlist', '自选', '行情', WatchlistView, '全部自选、固定分组与动态板块')
add('ranking', '行情排行', '行情', RankingView, '按现价、涨幅、换手、量比、成交额或流通市值排序')
add('screener', '股票筛选', '行情', ScreenerView, '按证券范围和量价条件筛选，自选列并连续切股')
add('anomaly', '异动观察', '行情', RankingView, '相对日内最高价回落至少 5%')
add('superchart', '超级图表', '图表', SuperchartPanel, '联动标的、多周期行情与指标')
add('minute', '分时', '图表', MinuteView, '个股价格、均价与成交量')
add('dayk', '日 K', '图表', DayKView, '日周月线、复权及基础指标')
