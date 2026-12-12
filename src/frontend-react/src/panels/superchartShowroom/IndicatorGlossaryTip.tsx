import type {ReactNode} from 'react'
import {AlertTriangle, BookOpen} from 'lucide-react'
import {InlineCitation} from '../../ui/HoverCard'
import {
  CUSTOM_INDICATOR_COLOR_TOKENS,
  type IndicatorGlossaryEntryWire,
  type IndicatorGlossarySource,
} from './customIndicatorTypes'

export const INDICATOR_GLOSSARY_SOURCE_LABELS: Readonly<Record<IndicatorGlossarySource, string>> = {
  strict: '严格原式',
  enhanced: '显式增强',
  standard: '通用指标',
  custom: '自定义',
}

export interface IndicatorGlossaryTipProps {
  entry: IndicatorGlossaryEntryWire
  /** 触发胶囊文案，默认「指标释义」。 */
  triggerLabel?: ReactNode
  /** 紧凑图标模式：图例行与筛选胶囊上只显示小书签图标，悬停/点击弹出完整术语浮卡。 */
  compact?: boolean
  align?: 'start' | 'end'
  width?: number
  className?: string
}

/**
 * 三端共用的指标释义浮卡。Portal、键盘聚焦、悬浮延时和 z-[1000] 均由 InlineCitation 提供。
 * 彩色仅用于小色点，正文保持中性，避免术语说明抢占行情主读数。
 */
export function IndicatorGlossaryTip({
  entry,
  triggerLabel = '指标释义',
  compact = false,
  align = 'end',
  width = 348,
  className,
}: IndicatorGlossaryTipProps) {
  return (
    <InlineCitation
      label={(
        <span className="inline-flex items-center gap-1" title={typeof triggerLabel === 'string' ? triggerLabel : entry.term}>
          <BookOpen className="size-3" aria-hidden />
          {compact ? <span className="sr-only">{triggerLabel}</span> : triggerLabel}
        </span>
      )}
      heading={entry.term || '指标释义'}
      badge={INDICATOR_GLOSSARY_SOURCE_LABELS[entry.source]}
      align={align}
      width={width}
      tone="subtle"
      className={className}
    >
      <div className="flex flex-col gap-2.5">
        <p className="text-[12px] leading-relaxed text-fg">
          {entry.summary.trim() || '暂无一句话摘要。'}
        </p>

        {entry.legendGuide.length > 0 && (
          <section aria-label="颜色与档位速查" className="border-t border-inner pt-2">
            <h4 className="mb-1.5 text-[11px] font-medium text-muted">颜色 / 档位速查</h4>
            <ul className="flex flex-col gap-1.5">
              {entry.legendGuide.map((item, index) => (
                <li key={`${index}-${item.label}`} className="grid grid-cols-[10px_minmax(0,auto)_minmax(0,1fr)] items-start gap-1.5">
                  <span
                    aria-hidden
                    className="mt-[5px] size-2 rounded-full"
                    style={{backgroundColor: `var(${CUSTOM_INDICATOR_COLOR_TOKENS[item.color] ?? '--muted'})`}}
                  />
                  <span className="text-[11.5px] font-medium text-fg">{item.label}</span>
                  <span className="min-w-0 break-words text-right text-[11px] leading-relaxed text-muted">
                    {item.meaning}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {entry.colorHint?.trim() && (
          <p className="border-t border-inner pt-2 text-[11px] leading-relaxed text-muted">
            <span className="font-medium text-fg">颜色说明：</span>
            {entry.colorHint}
          </p>
        )}

        {entry.formulaHint?.trim() && (
          <section aria-label="公式与触发口径" className="border-t border-inner pt-2">
            <h4 className="mb-1 text-[11px] font-medium text-muted">公式 / 触发口径</h4>
            <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-muted">
              {entry.formulaHint}
            </pre>
          </section>
        )}

        {entry.caveat?.trim() && (
          <div className="flex items-start gap-1.5 rounded-ctl bg-warn-bg/45 px-2.5 py-2 text-[11px] leading-relaxed text-muted">
            <AlertTriangle className="mt-0.5 size-3.5 flex-none text-warn" aria-hidden />
            <p>
              <span className="font-medium text-fg">防误读：</span>
              {entry.caveat}
            </p>
          </div>
        )}
      </div>
    </InlineCitation>
  )
}
