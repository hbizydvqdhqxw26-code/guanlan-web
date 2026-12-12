// ECharts 画在 canvas 上，读不到 CSS 变量字符串——这里把计算后的色值取出来交给图。
// 色值全部来自 theme.css（浅/深）+ 设置的涨跌对调，图与表格同一套语义色。

export interface ChartPalette {
  dark: boolean
  up: string
  down: string
  fg: string
  text: string
  faint: string
  grid: string
  line: string
  accent: string
  /** 分时/指数价格线：浅底蓝、深底近白（v2.1 §4.5/§9） */
  price: string
  /** 分时均价：琥珀 */
  avg: string
  /** 昨日对比线：冷灰 */
  prev: string
  ma5: string
  ma10: string
  ma20: string
  ma30: string
  ma60: string
  float: string
  /** 容器面色：异动标注的底色、面积渐变收口用，避免再写死十六进制 */
  panel: string
}

// ECharts 的 'dashed'/'dotted' 只有固定 4-2 / 1-1；规范要 5-3 / 4-3 / 2-3 的精确节奏，
// 用数字数组交给 canvas 画。抽成常量，图例与线本身共用同一份。
// MA5/10/20/30/60 自 2026-11-08 起全部实线，虚线常量已删。
export const DASH_AVG: number[] = [5, 3]
export const DASH_PREV: number[] = [4, 3]
export const DASH_PRECLOSE: number[] = [2, 3]

/** 给 token 色加透明度：ECharts 的面积渐变和标注底色需要 rgba，不能直接拿 CSS 变量字符串。 */
export function withAlpha(color: string, alpha: number): string {
  const c = color.trim()
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c)
  if (m) {
    const hex = m[1].length === 3 ? m[1].split('').map(x => x + x).join('') : m[1]
    const n = parseInt(hex, 16)
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
  }
  if (c.startsWith('rgb(')) return c.replace('rgb(', 'rgba(').replace(')', `, ${alpha})`)
  if (c.startsWith('rgba(')) return c.replace(/,\s*[\d.]+\)$/, `, ${alpha})`)
  return c
}

export function chartPalette(): ChartPalette {
  const root = typeof document !== 'undefined' ? document.documentElement : null
  const css = root ? getComputedStyle(root) : null
  const read = (name: string, fallback: string) => css?.getPropertyValue(name).trim() || fallback
  const dark = root?.getAttribute('data-theme') === 'dark'
  // 浮层/容器底色都有 token；缺 token 时容器色沿用浮层兜底，避免再写一组十六进制。
  const float = read('--float', dark ? '#1e1e22' : '#ffffff')
  const fg = read('--fg', dark ? '#ececee' : '#18181b')
  return {
    dark,
    up: read('--up', dark ? '#f05d63' : '#c92a32'),
    down: read('--down', dark ? '#1ea884' : '#0d7a4a'),
    fg,
    text: read('--muted', dark ? '#a1a1a8' : '#5f5f66'),
    faint: read('--faint', dark ? '#92929a' : '#6a6a71'),
    grid: read('--inner-line', dark ? '#232327' : '#efeeea'),
    line: read('--line', dark ? '#2d2d30' : '#e7e6e2'),
    accent: read('--accent', dark ? '#5b9cf6' : '#1e53e5'),
    price: read('--chart-price', dark ? '#dfe4ea' : '#1f6fc5'),
    avg: read('--chart-avg', dark ? '#f5a524' : '#a8600a'),
    prev: read('--chart-prev', dark ? '#828d9c' : '#73726c'),
    ma5: read('--chart-ma5', fg),
    ma10: read('--chart-ma10', dark ? '#ffff0b' : '#a16207'),
    ma20: read('--chart-ma20', dark ? '#ff80ff' : '#a21caf'),
    ma30: read('--chart-ma30', dark ? '#00e600' : '#008000'),
    ma60: read('--chart-ma60', dark ? '#02e2f4' : '#0e7490'),
    float,
    panel: read('--panel', float),
  }
}
