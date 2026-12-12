import assert from 'node:assert/strict'
import {blockMinH, fitBlocks} from '../../core/tier.ts'
import {shortDate, shortStamp} from '../../lib/format.ts'
import {
  binMax,
  BINS_BLOCK,
  BLOCKS,
  COLHEAD_H,
  columns,
  countsOf,
  dayMax,
  FOOT_BLOCK,
  HISTORY_BLOCK,
  HISTORY_WIDE_MIN_W,
  historyCount,
  historyRows,
  historySourceName,
  mergeDays,
  METRICS_BLOCK,
  META_BLOCK,
  PAD_B,
  pctOf,
  RATIO_BLOCK,
  ROW_H,
  sampleOf,
  SEP_H,
  segBefore,
  TITLE_H,
  totalOf,
} from './model.ts'

// 运行：node --experimental-strip-types src/panels/breadth/breadth.test.mjs
let n = 0
const ok = (cond, msg) => { assert.ok(cond, msg); n += 1 }
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n += 1 }

const ov = (patch = {}) => ({
  up: 10, down: 6, flat: 2, sample: 18, limitUp: 1, limitDown: 0, median: 0.5,
  bins: [], date: '2026-11-06', asOf: '15:00:00', stale: false, error: null,
  quoted: 100, universe: 100, ...patch,
})

// 3. 未知与 0：缺任一计数就整组未知，不拿部分和冒充
const c1 = countsOf(ov())
eq(c1, {up: 10, down: 6, flat: 2, known: true})
const c2 = countsOf(ov({up: null}))
eq(c2.known, false)
eq(c2.up, null)
eq(countsOf(ov({down: undefined})).known, false)

// 4. 样本：后端 >0 用后端的；为 0 才用三者之和；三者不全就是 null
eq(sampleOf(ov({sample: 100}), c1), 100)
eq(sampleOf(ov({sample: 0}), c1), 18)
eq(sampleOf(ov({sample: null, up: null}), countsOf(ov({sample: null, up: null}))), null)
eq(totalOf(c1), 18)
eq(totalOf(c2), null)

// 5. 占比与条宽：total=0 不除零；再小的真实量也留 1.5%
eq(pctOf(10, 18), 10 / 18 * 100)
eq(pctOf(10, 0), 0)
eq(pctOf(null, 18), 0)
eq(binMax([{key: 'a', label: 'a', direction: 'up', count: null}]), 1)
eq(binMax([{key: 'a', label: 'a', direction: 'up', count: 4}]), 4)
eq(dayMax([{date: 'd', up: 1, down: 1, flat: 0, sample: null, source: 's', status: 'ok'}]), 1)

// 6. 时点与短日期
eq(shortStamp('2026-11-06', '15:00:00'), '11-06 15:00')
eq(shortStamp(null, '2026-11-06 15:00:00'), '11-06 15:00')
eq(shortStamp('2026-11-06', '11-06 15:00:00'), '11-06 15:00')
eq(shortStamp('2026-11-06', ''), '11-06')
eq(shortDate('2026-11-06'), '11-06')

// 7. 近十日：追加/替换/排序/只留 10；实时来源与跨零点标签
const hist = Array.from({length: 11}, (_, i) => ({
  date: `2026-10-${String(i + 1).padStart(2, '0')}`,
  up: 1, down: 1, flat: 0, sample: 2, source: '统一数据批次', status: 'ok',
}))
const now = new Date('2026-11-06T02:00:00Z') // 上海 11 月 6 日 10:00
const days = mergeDays(hist, ov({date: '2026-11-06'}), c1, 18, now)
eq(days.length, 10)
eq(days[9].date, '2026-11-06')
eq(days[9].live, true)
eq(days[9].source, '实时快照')
eq(days[9].label, '今日')
eq(days[0].date, '2026-10-03') // 前两行被 10 行上限裁掉
ok(days.slice(0, 9).every(d => !d.live), '历史行不带 live')

// 同一天已在历史里：替换而不是追加
const repl = mergeDays(
  [...hist.slice(0, 9), {date: '2026-11-06', up: 9, down: 9, flat: 0, sample: 18, source: '统一数据批次', status: 'ok'}],
  ov({date: '2026-11-06'}), c1, 18, now,
)
eq(repl.length, 10)
eq(repl[9].live, true)
eq(repl[9].up, 10)

// 跨零点后快照仍是上一交易日：不能写「今日」
const cross = mergeDays([], ov({date: '2026-11-05'}), c1, 18, now)
eq(cross[0].label, '11-05')

// 计数未知时不合并当日，宁可少一行也不写 0
const unknown = countsOf(ov({up: null, sample: null}))
eq(mergeDays([], ov({up: null, sample: null}), unknown, null, now).length, 0)

// 没有有效样本时不生成当日 0/0/0；stale 但有真实样本仍保留并标 partial
const zeroCounts = countsOf(ov({sample: 0}))
eq(mergeDays([], ov({sample: 0}), zeroCounts, 0, now).length, 0)
eq(mergeDays([], ov({stale: true}), c1, 18, now)[0].status, 'partial')

// 缺年份、缺交易日不能并入历史。
const mmdd = mergeDays([], ov({date: null, asOf: '11-05 15:00:00'}), c1, 18, now)
eq(mmdd.length, 0)
const frozen = {date: '2026-11-06', up: 3, down: 4, flat: 1, sample: 8, source: '收盘归档', status: 'ok', phase: 'close'}
eq(mergeDays([frozen], ov({date: frozen.date}), c1, 18, now)[0], frozen, '收盘记录不被同日盘中/旧快照覆盖')

// 8. 历史计数与来源分隔
const mixed = [
  {date: '2026-11-01', up: 1, down: 1, flat: 0, sample: 2, source: '统一数据批次', status: 'ok'},
  {date: '2026-11-03', up: 1, down: 1, flat: 0, sample: 2, source: '统一数据批次', status: 'ok'},
  {date: '2026-11-04', up: 1, down: 1, flat: 0, sample: 2, source: '腾讯全市场', status: 'ok'},
  {date: '2026-11-06', up: 1, down: 1, flat: 0, sample: 2, source: '实时快照', status: 'ok', live: true},
]
eq(historyCount(mixed), 3)
ok(segBefore(mixed, 0), '第一条历史前插来源标签')
ok(!segBefore(mixed, 1), '同来源不插')
ok(segBefore(mixed, 2), '来源变化插一条')
ok(!segBefore(mixed, 3), '实时行前不插来源标签')
eq(historySourceName('tickflow_daily_history'), 'TickFlow 历史日线')
eq(historySourceName('tickflow_daily_reconstruction'), 'TickFlow 日线重建')
eq(historySourceName('腾讯全市场'), '腾讯全市场')

// 9. 内容块（规范 v2.1 §7.2 / R-WB-070）：最小尺寸由标题高/行高算出，顺序即优先级
eq(BLOCKS.map(b => b.id), ['metrics', 'ratio', 'meta', 'bins', 'history', 'foot'], '块顺序 = 优先级')
eq(blockMinH(BINS_BLOCK), TITLE_H + PAD_B + 11 * ROW_H, '11 档 = 标题 21 + 段底 4 + 11×18')
eq(blockMinH(BINS_BLOCK), 223)
eq(blockMinH(HISTORY_BLOCK), TITLE_H + COLHEAD_H + PAD_B + SEP_H + 1 + 3 * ROW_H, '近十日 = 标题+列头+段底+一条来源分隔+1px 分隔线+3 行')
eq(blockMinH(HISTORY_BLOCK), 114)

// 9b. 缩小：指标格高度不够就整块让位（40 高放不下标签+今日+昨值三行），占比条与涨停/跌停仍出
eq(fitBlocks([METRICS_BLOCK], {w: 463, h: 71}).variant('metrics'), null, '高 71 用四格（含分位行）')
eq(blockMinH(METRICS_BLOCK), 71)
eq(fitBlocks([METRICS_BLOCK], {w: 463, h: 70}).variant('metrics'), 'lean', '70 高放不下分位行：四格照旧，不画分位')
eq(fitBlocks([METRICS_BLOCK], {w: 463, h: 58}).variant('metrics'), 'lean', '58 高仍是四格（旧版高度）')
eq(fitBlocks([METRICS_BLOCK], {w: 463, h: 57}).mode('metrics'), 'omit', '57 高四格放不下，整块不画')
eq(fitBlocks([METRICS_BLOCK], {w: 343, h: 130}).variant('metrics'), 'compact-lean', '两列两行放不下分位行时不画分位')
eq(fitBlocks([RATIO_BLOCK], {w: 463, h: 9}).variant('ratio'), 'compact', '条 6px 放不下就缩成 4px')
eq(fitBlocks([RATIO_BLOCK], {w: 463, h: 7}).mode('ratio'), 'omit')
eq(fitBlocks([BINS_BLOCK], {w: 463, h: 222}).variant('bins'), 'compact', '11 档行高 18→16（223→201）')
eq(fitBlocks([BINS_BLOCK], {w: 463, h: 222}).rows('bins'), 11, '缩小不改行数，11 档仍完整')
eq(fitBlocks([BINS_BLOCK], {w: 463, h: 200}).mode('bins'), 'omit', '201 也不到才整块不画')

// 9c. 换排版：宽不够时换更窄的排法，宽度门槛都来自声明
eq(fitBlocks([METRICS_BLOCK], {w: 344, h: 200}).variant('metrics'), null, '344 起一行四格')
eq(fitBlocks([METRICS_BLOCK], {w: 343, h: 200}).variant('metrics'), 'compact', '343 起两列两行')
eq(fitBlocks([METRICS_BLOCK], {w: 343, h: 200}).height('metrics'), 148)
eq(fitBlocks([METRICS_BLOCK], {w: 175, h: 200}).variant('metrics'), 'stack', '175 起一项一行')
eq(fitBlocks([METRICS_BLOCK], {w: 175, h: 119}).mode('metrics'), 'omit', '一项一行也要 120 高')
eq(fitBlocks([METRICS_BLOCK], {w: 91, h: 200}).mode('metrics'), 'omit', '窄于 92 不画')
eq(fitBlocks([META_BLOCK], {w: 200, h: 200}).variant('meta'), null, '170 起带样本一行')
eq(fitBlocks([META_BLOCK], {w: 169, h: 200}).variant('meta'), 'lean', '169 以下先去掉样本')
eq(fitBlocks([META_BLOCK], {w: 107, h: 200}).variant('meta'), 'wrapped', '107 以下一项一行')
eq(fitBlocks([META_BLOCK], {w: 107, h: 200}).height('meta'), 40)
eq(fitBlocks([HISTORY_BLOCK], {w: 279, h: 400}).variant('history'), 'narrow', '四列要 280，窄一点换三列')
eq(fitBlocks([HISTORY_BLOCK], {w: 169, h: 400}).mode('history'), 'omit', '三列也要 170')

// 中档（用户截图 463×412 的面板，内容盒 463×374）：正文只剩 270 高时，11 档完整、近十日退摘要
const mid = fitBlocks([BINS_BLOCK, HISTORY_BLOCK], {w: 463, h: 270})
eq(mid.mode('bins'), 'full')
eq(mid.height('bins'), 223)
eq(mid.mode('history'), 'summary', '高度只够半块时整块退摘要「近十日 · 共 N 日」，不画半行')
eq(mid.height('history'), TITLE_H + 1)
eq(mid.spareH, 270 - 223 - TITLE_H - 1)

// 中档再矮一点：11 档缩小行高留在页面上（不是整块消失）
const midTight = fitBlocks([BINS_BLOCK, HISTORY_BLOCK], {w: 463, h: 222})
eq(midTight.variant('bins'), 'compact', '223 放不下时用 16px 行高的 11 档，不整块消失')
eq(midTight.height('bins'), 201)
eq(midTight.mode('history'), 'omit', '只剩 21：连摘要（22）都放不下就整块不画')
const midBase = fitBlocks([BINS_BLOCK, HISTORY_BLOCK], {w: 463, h: 223})
eq(midBase.variant('bins'), null, '刚好 223 仍用 18px 行高')
eq(midBase.mode('history'), 'omit')

// 窄档 194：11 档宽度不够就整块省略（不是裁一半），近十日按行撑满
const narrow = fitBlocks([BINS_BLOCK, HISTORY_BLOCK], {w: 194, h: 270})
eq(narrow.mode('bins'), 'omit', '宽 194 < 210：11 档整块不画')
eq(narrow.mode('history'), 'full')
eq(narrow.variant('history'), 'narrow', '四列放不下，换三列')
eq(narrow.rows('history'), 10, '余高按行补到 10 日')
eq(narrow.height('history'), TITLE_H + COLHEAD_H + PAD_B + SEP_H + 1 + 10 * ROW_H)

// 页脚：宽 180 且余高够才出
eq(fitBlocks([FOOT_BLOCK], {w: 463, h: 374}).mode('foot'), 'full')
eq(fitBlocks([FOOT_BLOCK], {w: 120, h: 374}).mode('foot'), 'omit', '窄于 180 不占位置')

// 两列分界：右列要放得下四列近十日（280），左列要放得下 11 档（210）
const wide = columns(575)
ok(wide.two, '575 起两列并排（右列正好 280）')
ok(wide.leftW >= BINS_BLOCK.minW && wide.rightW >= HISTORY_WIDE_MIN_W, '两列都达到各自最小宽度')
ok(!columns(574).two, '574 右列只剩 279，竖向叠放')
ok(!columns(463).two, '用户截图 463 宽是叠放')
const narrowCols = columns(194)
ok(!narrowCols.two && narrowCols.leftW > 0, '窄档竖向叠放')

// 10. 近十日只显示完整行：任何高度下都不出现半行，少于 3 行就整块不画
const sweep = Array.from({length: 261}, (_, hh) => hh)
ok(sweep.every(hh => {
  const k = historyRows(hh, 10, days)
  if (!k) return true
  const slice = days.slice(days.length - k)
  const seps = slice.reduce((s, _, i) => s + (segBefore(slice, i) ? 1 : 0), 0)
  return k >= 3 && TITLE_H + COLHEAD_H + PAD_B + 1 + k * ROW_H + seps * SEP_H <= hh
}), '0–260 高：只显示完整行，且不少于 3 行')
eq(historyRows(258, 10, days), 10, '258 高放得下 10 日 + 1 条来源分隔')
eq(historyRows(240, 10, days), 9, '240 高减到 9 日')
eq(historyRows(132, 10, days), 3, '刚好 132：最小 3 行')
eq(historyRows(131, 10, days), 0, '131 连 3 行都放不下，整块不画')

console.log(`PASS breadthModel: ${n} 条断言全部通过`)

// —— 盘中对比（余量块）——
{
  const {prevAligned, upShare, bigMoves, prevBinCount} = await import('./model.ts')
  const today = [{time: '10:05', up: 1, down: 1, flat: 0}, {time: '10:10', up: 2, down: 1, flat: 0}]
  const prev = [{time: '10:00', up: 5}, {time: '10:05', up: 6}, {time: '10:10', up: 7}, {time: '10:15', up: 8}]
  eq(prevAligned(today, prev)?.up, 7, '与今天最新一格同钟点')
  eq(prevAligned(today, prev.slice(0, 2))?.up, 6, '缺那一格时取不晚于它的最后一格')
  eq(prevAligned([], prev), null, '今天没有留存时不比')
  eq(upShare(50, 0, 50), 50, '上涨占比')
  eq(upShare(null, 0, 1), null, '未知不算')
  eq(upShare(0, 0, 0), null, '合计为 0 不给占比')
  const bins = ['limit_up', 'gt7', '5_7', '2_5', '0_2', 'flat', '0_n2', 'n2_n5', 'n5_n7', 'lt_n7', 'limit_down'].map((key, i) => ({key, count: i + 1}))
  const m = bigMoves(bins, [10, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1])
  eq([m.up, m.down, m.prevUp, m.prevDown], [6, 30, 10, 3], '两端：涨超 5% = 涨停 + >7% + 5~7%')
  eq(bigMoves(bins, null).prevUp, null, '昨日没留存 11 档时为 null')
  eq(bigMoves([], null).up, null, '今天没有分档时为 null')
  eq(prevBinCount('flat', [0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 0]), 9, '按 key 对齐')
  eq(prevBinCount('flat', [1, 2]), null, '长度不对不认')
}
