// 图表悬浮框的小工具：大数缩写（金额/比率走 lib/format）、固定右下定位、轴指针标签格式化、离开复位、只读诊断。

import {fmtMoney, fmtMoneySummary} from './format.ts'

// 口径照抄旧 Vue 复盘版的 `chartTip.js`（该前端已移除）（fmtBig / fmtAmount 一组）。
//
// R-WB-130（2026-11-09）改了三件事，分时 / 日K / 大盘温度共用同一份：
// - 出框延迟统一 1 秒、离开 0ms 收框（移动即消失）；以前日K 1.5s、另两个 300ms，各写各的；
// - 悬浮框固定绘图区右下角，不再跟光标——跟光标会压住正在看的那段趋势；
// - 十字光标的轴标签（那个紫色小框）**每个方向只留一条轴**，并按轴格式化；
//   以前每条轴各画一个，价格浮点还被原样贴出来。

/** 三个图表共用的出框延迟（用户 2026-11-09 R-WB-130：「悬停改 1s」）。改这里一处即可。 */
export const CHART_TIP_SHOW_DELAY_MS = 1000

/** 收框延迟：0 = 指针一离开数据区就收（用户原话「鼠标挪动就消失」）。 */
export const CHART_TIP_HIDE_DELAY_MS = 0

/** 固定右下时与绘图区边缘的间距（px）。 */
export const CHART_TIP_EDGE_PAD = 10

/** 两市成交额：≥1 万亿两位「万亿」，其余沿用成交额摘要口径（fmtMoneySummary）。复盘版同一函数。 */
export function turnoverText(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return Math.abs(v) >= 1e12 ? (v / 1e12).toFixed(2) + '万亿' : fmtMoneySummary(v)
}

/** 成交额曲线的值已是「亿」：≥1 万亿两位「万亿」，否则整数「亿」。 */
export function yiCurveText(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return Math.abs(v) >= 1e4 ? (v / 1e4).toFixed(2) + '万亿' : v.toFixed(0) + '亿'
}

/** 成交额曲线 Y 轴（值单位为亿）：≥1 万亿一位「万亿」，否则整数。 */
export function yiAxisText(v: number): string {
  return Math.abs(v) >= 1e4 ? (v / 1e4).toFixed(1) + '万亿' : String(Math.round(v))
}

/** 成交量：值已是手；未知「—」。与复盘版 `joinVol = 金额(v) + '手'` 同口径。 */
export function joinVol(v: number | null | undefined): string {
  return v == null ? '—' : fmtMoney(v) + '手'
}

/** 悬浮框固定右下：只看绘图区尺寸，不看光标（R-WB-130）。
 *  echarts 的 position 回调给 `contentSize`（框）与 `viewSize`（绘图区），
 *  右下角 = viewSize − contentSize − 间距，再兜底不越过左上边缘（极窄格时框比绘图区还大）。 */
export function tipPositionFixed(size: {contentSize: number[]; viewSize: number[]}): number[] {
  const [w, h] = size.contentSize
  const [vw, vh] = size.viewSize
  return [
    Math.max(6, vw - w - CHART_TIP_EDGE_PAD),
    Math.max(6, vh - h - CHART_TIP_EDGE_PAD),
  ]
}

/** 直接挂给 `tooltip.position` 的那个函数。
 *  echarts 调 position 传的是 `(point, params, dom, rect, size)`——尺寸在第 5 个参数，
 *  不是第 1 个（第 1 个是光标坐标）。把 `tipPositionFixed` 直接挂上去会解构到数组上、
 *  抛错后 echarts 退回默认位置（框糊在图上正中），所以这里只负责把 size 取出来。 */
export function tipPosition(
  _point: unknown,
  _params: unknown,
  _dom: unknown,
  _rect: unknown,
  size?: {contentSize: number[]; viewSize: number[]},
): number[] {
  return size ? tipPositionFixed(size) : [6, 6]
}

/** 轴标签 formatter 的参数：`axisLabel` 传原始值，`axisPointer.label` 传 `{value}`。
 *  两种都吃，三种图的指针标签才不用为签名写两套。 */
function pointerValue(p: unknown): number | null {
  const raw = typeof p === 'number' ? p : (p as {value?: unknown} | null | undefined)?.value
  if (raw == null || raw === '') return null
  const n = typeof raw === 'number' ? raw : Number(raw)
  return Number.isFinite(n) ? n : null
}

/** 价格 / 点位轴的指针标签：与同面板 tooltip 同精度（分时/日K 按 digits，指数两位）。 */
export const fmtPricePointer = (digits: number) => (p: unknown): string => {
  const v = pointerValue(p)
  return v == null ? '—' : v.toFixed(digits)
}

/** 百分比轴的指针标签（如量能比副图）：解包 ECharts {value} 对象，避免返回空串画空黑块。 */
export const fmtPctPointer = (digits = 1) => (p: unknown): string => {
  const v = pointerValue(p)
  return v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`
}

/** 成交额轴的指针标签（值单位为亿）：沿用成交额曲线口径（yiCurveText）。 */
export const fmtYiPointer = (p: unknown): string => yiCurveText(pointerValue(p))

/** 轴指针标签的逐轴配置：**只有 keep 那条轴开**，其余一条都不画（R-WB-130）。
 *  分时 x 2 条 / y 3 条、日K x 2 / y 2、大盘温度第一张 x 1 / y 2、第二张 x 1 / y 1 都走这里，
 *  「每方向只留一个紫框」这件事因此只有一份实现，单测也能直接验。 */
export interface PointerLabelCfg {
  label: {show: boolean; formatter?: (p: unknown) => string}
}

export function axisPointers(count: number, keep: number, formatter?: (p: unknown) => string): PointerLabelCfg[] {
  return Array.from({length: Math.max(0, count)}, (_, i) => (
    i === keep
      ? {label: formatter ? {show: true, formatter} : {show: true}}
      : {label: {show: false}}
  ))
}

interface TipChart {
  getZr(): {on(name: string, cb: () => void): void; off?(name: string, cb: () => void): void}
  dispatchAction(a: {type: string}): void
  /** echarts 私有字段：showDelay 的计时器挂在组件视图上（旧版 installTipReset 同做法） */
  _componentsViews?: {_showTimout?: ReturnType<typeof setTimeout> | null}[]
}

/** ECharts 6 的延迟显示可能在重绘或卸载之后触发，换数据之前先取消旧提示。 */
export function cancelPendingChartTip(chart: unknown): void {
  const c = chart as TipChart
  for (const v of c._componentsViews ?? []) {
    if (v?._showTimout != null) {
      clearTimeout(v._showTimout)
      v._showTimout = null
    }
  }
}

/** 鼠标离开画布时收框，返回的清理函数在销毁图表前调用。 */
export function installTipReset(chart: unknown): () => void {
  const c = chart as TipChart
  const renderer = c.getZr()
  let timer: ReturnType<typeof setTimeout> | undefined
  const hide = () => {
    cancelPendingChartTip(c)
    c.dispatchAction({type: 'hideTip'})
  }
  const onOut = () => {
    hide()
    clearTimeout(timer)
    timer = setTimeout(hide, 60)
  }
  renderer.on('globalout', onOut)
  return () => {
    renderer.off?.('globalout', onOut)
    clearTimeout(timer)
    cancelPendingChartTip(c)
  }
}

/** 鼠标移动就收框（R-WB-130「鼠标挪动就消失」）。
 *  echarts 自己的 `showDelay` 只延迟「内容更新」：指针在图上移动时框一直挂着，只是晚 1 秒换内容。
 *  所以每次 mousemove 先收框（本监听在 echarts 的全局监听之后注册，收框落在它出框之后）；
 *  停住以后由 echarts 的 `showDelay` 重新出框——隐式地，`hideTip` 会清掉上一次的内容缓存，
 *  1 秒后走的是完整出框而不是「只挪位置」，框因此能重新出现。 */
export function installTipCalm(chart: unknown): void {
  const c = chart as TipChart
  c.getZr().on('mousemove', () => {
    c.dispatchAction({type: 'hideTip'})
  })
}

// —— 只读诊断（验收用，不挂 window、不进 UI、不参与渲染）——
// 「每方向只剩一条轴在画指针标签」这件事要能机读，就像 feed.ts 的 feedStats()：
// 各面板 init 时登记图表实例，验收脚本读回 getOption() 里各轴的 axisPointer.label.show。

interface AxisLike {
  axisPointer?: {label?: {show?: boolean}}
}

interface ChartLike {
  getOption(): unknown
}

const chartRegistry: {el: HTMLElement; chart: ChartLike}[] = []

/** 各面板图表 init 时登记（同一容器重复登记只留最新一个）。 */
export function rememberChart(el: HTMLElement, chart: ChartLike): void {
  const i = chartRegistry.findIndex(x => x.el === el)
  if (i >= 0) chartRegistry[i] = {el, chart}
  else chartRegistry.push({el, chart})
}

const labelShown = (axes: AxisLike | AxisLike[] | undefined): boolean[] => {
  const list = Array.isArray(axes) ? axes : axes ? [axes] : []
  return list.map(a => a.axisPointer?.label?.show === true)
}

/** 每张图各方向的指针标签开关：x / y 里 true 的个数就是「会画几个紫框」。 */
export function tipAxisAudit(): {size: string; x: boolean[]; y: boolean[]}[] {
  return chartRegistry
    .filter(x => x.el.isConnected)
    .map(({el, chart}) => {
      // getOption 的类型在 echarts 里是宽泛的联合体，这里只需要 xAxis/yAxis 两段
      const opt = chart.getOption() as {xAxis?: AxisLike | AxisLike[]; yAxis?: AxisLike | AxisLike[]}
      return {
        size: `${el.clientWidth}×${el.clientHeight}`,
        x: labelShown(opt.xAxis),
        y: labelShown(opt.yAxis),
      }
    })
}
