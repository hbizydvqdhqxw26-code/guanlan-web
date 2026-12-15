import assert from 'node:assert/strict'
import {SLOTS} from '../minute/model.ts'
import {
  amountSlots,
  amountState,
  anchorsAt,
  filterAnchors,
  labelGapSlots,
  mainSlots,
  marketScale,
  selectAnchors,
  sparkPoints,
  timeOf,
} from './model.ts'
import {turnoverText, yiAxisText, yiCurveText} from '../dayk/tip.ts'
import {fmtMoneySummary} from '../../lib/format.ts'
import {indexAsOf, indexCards, marketTrendResult} from './trendResult.ts'
import {amountProjection} from './pulse.ts'

// 运行：node --experimental-strip-types src/panels/markettemp/markettemp.test.mjs
// 口径对照复盘版 MarketTempPanel.vue：241 格、span ×1.12、±3% 放缩量、日期不符不标。

let n = 0
function eq(actual, expected, msg) {
  assert.deepEqual(actual, expected, msg)
  n++
}
function near(actual, expected, msg) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${msg}: ${actual} ≠ ${expected}`)
  n++
}

const P = (t, price, amount = 0) => ({t, price, amount})
const idx = (over = {}) => ({
  code: 'sh000001',
  name: '上证指数',
  date: '2026-11-06',
  preClose: 100,
  price: 101,
  changePct: 1,
  points: [P('09:30', 100), P('10:00', 101), P('11:30', 99), P('13:01', 102), P('15:00', 101)],
  ...over,
})
const amt = (over = {}) => ({
  today: [],
  prev: [],
  todayTotal: 200,
  todaySH: 120,
  todaySZ: 80,
  prevTotal: 190,
  prevAtNow: 180,
  diffPct: 11.11,
  todayDate: '2026-11-06',
  prevDate: '2026-11-05',
  lastTime: '15:00',
  ...over,
})

const trendIndex = (code, date, time = '10:30') => ({
  code, date, points: [{time, price: 101}], price: 101, preclose: 100, change_pct: 1,
})
const sh = 'sh000001'
const sz = 'sz399001'
const priorDay = '2026-11-05'
const currentDay = '2026-11-06'
const tickOnly = marketTrendResult({
  indices: [{code: sh, date: currentDay, price: 4001.23, change_pct: 0, points: []}],
  amount: {today_date: currentDay, today: [{time: '15:00', cum: null}], today_total: 0, last_time: '15:00'},
}, null).data
eq([tickOnly.indices[0].price, tickOnly.indices[0].changePct], [4001.23, 0], '点位和零涨幅不依赖分钟')
eq([tickOnly.amount.lastTime, tickOnly.amount.todayTotal], [null, null], '空格子不提供量能截止时间')
const old = marketTrendResult({
  indices: [trendIndex(sh, priorDay), trendIndex(sz, priorDay)],
  amount: {today_date: priorDay, today: [{time: '10:30', cum: 120}], today_total: 120},
}, null).data
const current = marketTrendResult({indices: [trendIndex(sh, currentDay)], retry_error: '深证成指暂不可用'}, old)
eq(current.data.indices.map(i => i.code), [sh], '新交易日不沿用前一日缺失指数')
eq(current.data.amount.todayTotal, null, '新交易日也不沿用前一日成交额')
eq(current.retryError, '深证成指暂不可用', '单项真实错误交给 feed 重试')
eq(indexCards(current.data.indices).length, 5, '缺一条曲线不移除指数卡')
const missingCard = indexCards(current.data.indices).find(i => i.code === sz)
eq([missingCard.name, missingCard.price, missingCard.points.length], ['深证成指', null, 0], '未收到的指数只有身份信息')
const sameDay = marketTrendResult({indices: [trendIndex(sh, priorDay, '11:00')]}, old)
eq(sameDay.data.indices.map(i => i.code), [sh, sz], '同一交易日可以保留旧的缺失曲线')
eq(indexAsOf(sameDay.data.indices[1]), '2026-11-05 10:30', '保留的曲线时点仍为原时点')
eq(sameDay.data.indices[1].retained, true, '单独标记沿用曲线')
eq(sameDay.asOf, '2026-11-05 11:00', '主指数时点不借用量能')
assert.throws(() => marketTrendResult(null, old), /没有取到大盘分时/, 'RPC 无回包进入 feed 失败重试')
assert.throws(
  () => marketTrendResult({indices: [], retry_error: '取数超时'}, old), /取数超时/,
  '只有类型化重试提示的失败也保留上一份完整 feed 状态',
)

const incomplete = marketTrendResult({
  indices: [trendIndex(sh, currentDay)],
  amount: {
    today_date: currentDay, today: [{time: '09:30', cum: 120}], today_total: 120,
    prev_date: priorDay, prev: [{time: '09:30', cum: 100}], prev_total: 1000, prev_at_now: 100,
    diff_pct: 20, today_incomplete: '两市成交额分钟不齐',
  },
}, null)
eq(incomplete.data.amount.todayIncomplete, '两市成交额分钟不齐', '保留后端当日分钟缺段原因')
eq(incomplete.partial, '两市成交额分钟不齐', '缺段回包为部分结果')
eq(amountProjection(incomplete.data.amount), null, '截断曲线不推算全天')
eq(amountState(incomplete.data.amount).tag, '', '截断曲线不判放量缩量')

// 1. 复用分时的固定槽位，不复制第三份
eq(SLOTS.length, 241, '241 格')
eq(SLOTS[0], '09:30', '首格')
eq(SLOTS[120], '11:30', '上午末格')
eq(SLOTS[121], '13:01', '下午首格')
eq(SLOTS[240], '15:00', '末格')

// 2. 指数点落槽：按 HH:MM，13:00 不是槽位
const m = mainSlots([
  P('09:30', 100, 10),
  P('11:30', 101, 20),
  P('13:00', 999, 30),
  P('13:01', 102, 40),
  P('15:00', 103, 50),
  P('12:00', 888, 60),
], SLOTS)
eq(m.price.length, 241, '落槽后 241')
eq(m.price[0], 100, '09:30')
eq(m.amount[0], 10, '09:30 成交额')
eq(m.price[120], 101, '11:30')
eq(m.price[121], 102, '13:01')
eq(m.price[240], 103, '15:00')
eq(m.price.filter(v => v != null).length, 4, '13:00/12:00 丢弃')
eq(m.amount[240], 50, '15:00 成交额')

// 3. 对称 span：max(最高−昨收, 昨收−最低, |昨收|×0.2%) × 1.12
const s1 = marketScale(idx())
eq(s1.hasPreClose, true, '有昨收')
eq(s1.base, 100, '中心昨收')
near(s1.span, 2.24, '13:01 高 102，最大偏离 2 × 1.12')
const flat = marketScale(idx({points: [P('09:30', 100), P('10:00', 100)]}))
near(flat.span, 0.224, '平盘 0.2% 兜底 × 1.12')
const noPc = marketScale(idx({preClose: null, points: [P('09:30', 10), P('10:00', 11)]}))
eq(noPc.hasPreClose, false, '昨收未知')
eq(noPc.base, 10, '首点兜底')
near(noPc.span, 1.12, '首点兜底后的最大偏离')
const zeroPc = marketScale(idx({preClose: 0, points: [P('09:30', 10)]}))
eq(zeroPc.hasPreClose, false, '昨收 0 当未知')
eq(zeroPc.base, 10, '昨收 0 首点')
near(zeroPc.span, 0.0224, '昨收 0 的兜底')
const emptyPts = marketScale(idx({preClose: null, points: []}))
near(emptyPts.span, 0.0112, '无点也有非零区间')
eq(emptyPts.base, 0, '无点中心 0')

// 4. 成交额落槽并换亿
const a = amountSlots([
  {t: '09:30', cum: 1e8},
  {t: '11:30', cum: 2e8},
  {t: '13:00', cum: 9e8},
  {t: '13:01', cum: 3e8},
  {t: '15:00', cum: 4e8},
  {t: '10:00', cum: null},
], SLOTS)
eq(a.length, 241, '成交额 241')
eq(a[0], 1, '1 亿')
eq(a[120], 2, '2 亿')
eq(a[121], 3, '13:01')
eq(a[240], 4, '15:00')
eq(a[60], null, 'null 累计不落')
eq(a.filter(v => v != null).length, 4, '13:00 丢弃')

// 5. 放量/缩量：±3% 为界，缺字段不判定（不拿 0 当分母）
eq(amountState(amt({diffPct: 3})).tag, '放量', '+3% 放量边界')
eq(amountState(amt({diffPct: 2.99})).tag, '持平', '+2.99% 持平')
eq(amountState(amt({diffPct: -3})).tag, '缩量', '−3% 缩量边界')
eq(amountState(amt({diffPct: -2.99})).tag, '持平', '−2.99% 持平')
const st = amountState(amt({diffPct: 5}))
near(st.delta, 20, '绝对差 today − prev')
near(st.diff, 5, '百分比原样')
eq(amountState(amt({prevAtNow: 0})).tag, '', '昨日同期 0 不判定')
eq(amountState(amt({prevAtNow: null})).tag, '', '昨日同期缺')
const early = amountState(amt({todayTotal: 0, prevAtNow: 100, diffPct: -100}))
eq(early.tag, '缩量', '今日累计 0 是早盘真实值，仍判定')
eq(early.delta, -100, '今日累计 0 的绝对差')
eq(amountState(amt({todayTotal: null})).tag, '', '今日累计缺')
eq(amountState(amt({diffPct: null})).tag, '', 'diff_pct 缺')
eq(amountState(amt({diffPct: null})).delta, null, '缺字段 delta 为空')
eq(amountState(amt({prevAtNow: -1})).tag, '', '负分母不判定')

// 6. 异动过滤：日期/前缀/名称/槽位；日期未知不标
const raw = [
  {c_time: '2026-11-06 09:35:00', symbol_code: 'cls001', symbol_name: '半导体', float: 'up'},
  {c_time: '2026-11-05 09:35:00', symbol_code: 'cls001', symbol_name: '旧日期', float: 'up'},
  {c_time: '2026-11-06 09:40:00', symbol_code: 'sh600000', symbol_name: '浦发银行', float: 'up'},
  {c_time: '2026-11-06 09:45:00', symbol_code: 'cls002', symbol_name: '', float: 'up'},
  {c_time: '2026-11-06 12:00:00', symbol_code: 'cls003', symbol_name: '煤炭', float: 'up'},
  {c_time: '2026-11-06 13:00:00', symbol_code: 'cls004', symbol_name: '光伏', float: 'up'},
  {c_time: '2026-11-06 13:01:00', symbol_code: 'CLS005', symbol_name: '算力', float: 'down'},
]
const f = filterAnchors(raw, '2026-11-06', SLOTS)
eq(f.length, 2, '只留半导体与 13:01 算力')
eq(f[0], {time: '09:35', name: '半导体', code: 'cls001', dir: 'up'}, '第一条')
eq(f[1], {time: '13:01', name: '算力', code: 'CLS005', dir: 'down'}, 'CLS 大写也认，down 方向')
eq(filterAnchors(raw, null, SLOTS), [], '日期未知不标')
eq(filterAnchors(raw, '2026-11-07', SLOTS), [], '日期对不上不标')
eq(filterAnchors(raw, '2026-11-06', SLOTS.slice(0, 3)), [], '槽位外不标')
eq(filterAnchors([], '2026-11-06', SLOTS), [], '空列表')

// 7. 按分钟分组给 tooltip：同一分钟多条都保留
const grouped = anchorsAt(f)
eq(grouped['09:35'].length, 1, '分组 09:35')
eq(grouped['13:01'][0].name, '算力', '分组 13:01')

// 8. 标注间距按图宽算，一个标注至少 34px，同侧隔两个
eq(labelGapSlots(420, 241), 26, '420px 图宽 26 格')
eq(labelGapSlots(800, 241), 12, '800px 图宽 12 格')
eq(labelGapSlots(300, 241), 42, '300px 图宽 42 格')
eq(labelGapSlots(0, 241), 26, '宽度未知按 420')
eq(labelGapSlots(100000, 241), 4, '极宽也至少 4 格')

// 9. 选标注：一天一个板块只第一次；被间距略过的不算标过；最多 14；无价格不标
const events = [
  {time: '09:35', name: '半导体', code: 'cls001', dir: 'up'},
  {time: '09:40', name: '半导体', code: 'cls001', dir: 'down'},
  {time: '09:50', name: '算力', code: 'cls002', dir: 'down'},
  {time: '10:50', name: '算力', code: 'cls002', dir: 'up'},
  {time: '13:10', name: '银行', code: 'cls003', dir: 'up'},
  {time: '14:05', name: '光伏', code: 'cls004', dir: 'down'},
]
const prices = Array.from({length: 241}, (_, i) => 100 + (i % 3))
const picked = selectAnchors(events, prices, SLOTS, 800)
eq(picked.top.length + picked.bottom.length, 4, '半导体重复只留第一次，算力第二次补上，共 4 条')
eq([...picked.top, ...picked.bottom].filter(x => x.event.name === '半导体').length, 1, '半导体只一条')
const pickedSorted = [...picked.top, ...picked.bottom].sort((a, b) => a.k - b.k)
eq(pickedSorted.every((x, i) => x.pos === (i % 2 === 0 ? 'top' : 'bottom')), true, '按时间上下交替')
// 窄图间距 42 格：09:50 的算力被略过，但不算「已标」——10:50 再出现仍能标
const narrow = selectAnchors(events, prices, SLOTS, 300)
const narrowNaili = [...narrow.top, ...narrow.bottom].filter(x => x.event.name === '算力')
eq(narrowNaili.length, 1, '算力窄图仍有一条')
eq(narrowNaili[0].k, SLOTS.indexOf('10:50'), '窄图标的是 10:50，不是被略过的 09:50')
eq(narrow.top.length + narrow.bottom.length, 4, '窄图共 4 条')
// 无价格不标：09:35 被跳过，09:40 的第二次异动仍未标过，可以补上
const holes = prices.slice()
holes[SLOTS.indexOf('09:35')] = null
const noPrice = selectAnchors(events, holes, SLOTS, 800)
eq([...noPrice.top, ...noPrice.bottom].some(x => x.k === SLOTS.indexOf('09:35')), false, '无价格不标')
eq([...noPrice.top, ...noPrice.bottom].some(x => x.event.time === '09:40' && x.event.name === '半导体'), true, '09:35 无价格，09:40 补标')
// 上限 14
const many = Array.from({length: 20}, (_, i) => ({
  time: SLOTS[5 + i * 10],
  name: '板块' + i,
  code: 'cls' + i,
  dir: 'up',
}))
const capped = selectAnchors(many, prices, SLOTS, 100000, 14)
eq(capped.top.length + capped.bottom.length, 14, '上限 14')

// 10. 迷你走势：64×20、首尾铺满；少于两点为空
eq(sparkPoints([{price: 1}, {price: 2}, {price: 3}]), 'M0.0,18.0L32.0,10.0L64.0,2.0', '三点铺满')
eq(sparkPoints([{price: 1}, {price: null}, {price: 3}]), 'M0.0,18.0M64.0,2.0', '空点断线')
eq(sparkPoints([{price: 1}]), '', '少于两点')
eq(sparkPoints([{price: null}, {price: null}]), '', '全空')
eq(sparkPoints([{price: 0}, {price: 1}]), '', '0 价不画')

// 11. 时间串
eq(timeOf('2026-11-06 09:35:00'), '09:35', '日期时间')
eq(timeOf('09:35'), '09:35', '纯时间')
eq(timeOf(''), '', '空')
eq(timeOf(null), '', 'null')

// 12. 成交额格式：万亿两位、亿两位、万整数；曲线轴万亿一位
eq(fmtMoneySummary(2.31e8), '2.31亿', '亿')
eq(fmtMoneySummary(12345), '1万', '万取整')
eq(fmtMoneySummary(1234), '1234', '整数')
eq(fmtMoneySummary(null), '—', '未知')
eq(turnoverText(2.31e12), '2.31万亿', '万亿')
eq(turnoverText(2.31e8), '2.31亿', '不足万亿')
eq(turnoverText(null), '—', '万亿未知')
eq(yiCurveText(23100), '2.31万亿', '曲线万亿')
eq(yiCurveText(5000), '5000亿', '曲线亿')
eq(yiAxisText(23100), '2.3万亿', '轴万亿一位')
eq(yiAxisText(500), '500', '轴亿整数')

console.log(`markettemp: ${n} assertions PASS`)
