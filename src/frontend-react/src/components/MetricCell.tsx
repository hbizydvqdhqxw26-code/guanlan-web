import {cn} from '../lib/cn'
import {
  type MetricRow,
  metricDeltaText,
  metricDeltaTone,
  metricNote,
  metricPositionNote,
  metricPrevDate,
  metricPrevTag,
  metricPrevText,
  metricValueNote,
  metricValueText,
} from '../core/indicators'
import {MetricPosition} from './MetricPosition'
import {metricAlert} from '../core/metricAlert'

// 统一指标格（规格《指标带前一交易日》）：大字今日、小字「昨 值 · MM-DD」。
// 三个面板共用这一个组件，数字与 panel.getSnapshot 读同一份 `metricRows` 投影。
//
// 三态严格分开：
//  - 有对比：小字「昨收 93 · 11-05」或「昨同期 10:30 7985.00亿 · 11-05」，变化量按 higher_is 染色；
//  - 昨值不可用：小字只写「昨 —」，原因进 title（绝不写「昨 0」，也不显示 +∞%）；
//  - 今日值未知：大字「—」，原因（如盘前尚未产生）进 title。
// 颜色只表达「相对 higher_is 的好坏方向」（见 core/indicators.metricDeltaTone），不是价格涨跌；
// 今日值的语义色由调用方给（如涨停用 up 色），组件不猜。
//
// 位置（《可视化组件规划》第一步）：有本机历史时多一行「分位小条 + 92分位」，回答「这个数高不高」；
// 样本不足只写「样本 N 天」不画条；完全没有历史时不占这一行。比较区间与盘中提示进 title。
// 单行形态（line，最窄）不显示位置：再加一段会折行撑高，违反「不出半行」；悬停说明里仍有。

const TONE_CLASS = {up: 'text-up', down: 'text-down', flat: 'text-flat'}

function hoverNote(row: MetricRow, extra?: string | null): string {
  return [extra, metricValueNote(row), metricNote(row), metricPositionNote(row)].filter(Boolean).join('；')
}

export function MetricCell({row, size = 'lg', layout = 'tile', tone, title, className, showPosition = true}: {
  row: MetricRow
  /** lg = 20px 大字（面板主指标）；sm = 16px（窄格/次要指标） */
  size?: 'lg' | 'sm'
  /** tile = 标签/大字/小字三行；line = 一行内标签+大字+昨值（最窄形态） */
  layout?: 'tile' | 'line'
  /** 今日值的语义色（非涨跌方向时要由调用方注明），未给用正文色 */
  tone?: string
  /** 额外的悬停说明（如最高板名单） */
  title?: string | null
  className?: string
  /** 是否画分位行；面板高度紧时由缩容变体关掉（说明仍进 title） */
  showPosition?: boolean
}) {
  const value = metricValueText(row)
  const delta = metricDeltaText(row)
  const prev = metricPrevText(row)
  const tag = metricPrevTag(row)
  const date = metricPrevDate(row)
  // 越过分位门槛：用柔和警示淡底替代伪焦点 outline 描边（对齐 DESIGN Do/Don't）
  const alert = metricAlert(row)
  const note = hoverNote(row, [alert?.text, title].filter(Boolean).join('；') || null)
  const alertClass = alert ? (alert.level === 'hot' ? 'rounded-[6px] bg-warn-bg/55 px-1.5 py-0.5 -mx-1.5 -my-0.5' : 'rounded-[6px] bg-link-bg/55 px-1.5 py-0.5 -mx-1.5 -my-0.5') : undefined
  const deltaClass = cn('num text-[10.5px] leading-none', TONE_CLASS[metricDeltaTone(row)])
  const valueClass = cn('num leading-none font-semibold', size === 'lg' ? 'text-[20px]' : 'text-[16px]', tone ?? 'text-fg')

  if (layout === 'line') {
    return (
      <span className={cn('flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-[11px] text-muted', alertClass, className)} title={note} data-alert={alert?.level}>
        <span>{row.label}</span>
        <b className={valueClass}>{value}</b>
        {delta && <span className={deltaClass}>{delta}</span>}
        <span className="num text-[10.5px] text-faint">{tag} {prev}{date ? ` · ${date}` : ''}</span>
      </span>
    )
  }

  return (
    <span className={cn('flex min-w-0 flex-col gap-0.5', alertClass, className)} title={note} data-alert={alert?.level}>
      <span className="text-[11px] leading-none text-muted">{row.label}</span>
      {/* 变化量放不下时折到下一行，不在窄格里横向溢出（封板率 90px 格 +0.3pp 的实测宽度） */}
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
        <b className={valueClass}>{value}</b>
        {delta && <span className={deltaClass}>{delta}</span>}
      </span>
      <span className="num flex min-w-0 flex-wrap items-baseline gap-x-1 text-[10.5px] leading-tight text-faint">
        <span>{tag}</span>
        <span>{prev}</span>
        {date && <span>· {date}</span>}
      </span>
      {showPosition && <MetricPosition row={row} />}
    </span>
  )
}
