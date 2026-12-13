import {useEffect, useMemo, useRef} from 'react'
import {createPortal} from 'react-dom'
import {Download, X} from 'lucide-react'
import {dirClass, fmtMoney, fmtPct, fmtPrice} from '../../lib/format'
import type {IndicatorPoint} from '../dayk/indicators'
import type {KlineTemplateBar} from '../klineTemplate/projection'

// 表格视图（借鉴 TradingVane「图 / 表 / 导出」三出口）：
// 直接消费当前已截断（含回放口径）的同一份 bars 与 std 指标序列，确保图、表、CSV 完全同源。

export interface TableViewModalProps {
  symbolName: string
  symbolCode: string
  periodLabel: string
  adjustLabel: string
  replayDay: string | null
  digits: number
  bars: readonly KlineTemplateBar[]
  std: readonly IndicatorPoint[]
  onClose: () => void
}

function fmtOpt(v: number | null | undefined, digits: number): string {
  return v == null || !Number.isFinite(v) ? '—' : v.toFixed(digits)
}

export function TableViewModal({
  symbolName,
  symbolCode,
  periodLabel,
  adjustLabel,
  replayDay,
  digits,
  bars,
  std,
  onClose,
}: TableViewModalProps) {
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [onClose])

  // 最新日期在最前，与 TradingVane 表格视图阅读习惯一致
  const rows = useMemo(() => {
    const out: Array<{bar: KlineTemplateBar; ind: IndicatorPoint | undefined}> = []
    for (let i = bars.length - 1; i >= 0; i--) {
      out.push({bar: bars[i]!, ind: std[i]})
    }
    return out
  }, [bars, std])

  function downloadCsv() {
    const header = [
      '日期', '开盘', '最高', '最低', '收盘', '涨跌幅(%)',
      '成交量(手)', '成交额(元)', 'MA5', 'MA10', 'MA20', 'BOLL中', 'BOLL上', 'BOLL下',
      'MACD_DIF', 'MACD_DEA', 'MACD柱',
    ]
    const lines = [header.join(',')]
    for (const {bar, ind} of rows) {
      const cells = [
        bar.time ? `${bar.day} ${bar.time}` : bar.day,
        Number.isFinite(bar.open) ? bar.open.toFixed(digits) : '',
        Number.isFinite(bar.high) ? bar.high.toFixed(digits) : '',
        Number.isFinite(bar.low) ? bar.low.toFixed(digits) : '',
        Number.isFinite(bar.close) ? bar.close.toFixed(digits) : '',
        bar.pct == null ? '' : bar.pct.toFixed(2),
        bar.volume == null ? '' : String(Math.round(bar.volume)),
        bar.amount == null ? '' : String(Math.round(bar.amount)),
        bar.ma5 == null ? '' : bar.ma5.toFixed(digits),
        bar.ma10 == null ? '' : bar.ma10.toFixed(digits),
        bar.ma20 == null ? '' : bar.ma20.toFixed(digits),
        ind?.boll_mid == null ? '' : ind.boll_mid.toFixed(digits),
        ind?.boll_upper == null ? '' : ind.boll_upper.toFixed(digits),
        ind?.boll_lower == null ? '' : ind.boll_lower.toFixed(digits),
        ind?.macd_dif == null ? '' : ind.macd_dif.toFixed(3),
        ind?.macd_dea == null ? '' : ind.macd_dea.toFixed(3),
        ind?.macd_hist == null ? '' : ind.macd_hist.toFixed(3),
      ]
      lines.push(cells.join(','))
    }
    const blob = new Blob(['\ufeff' + lines.join('\n')], {type: 'text/csv;charset=utf-8;'})
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${symbolCode}_${periodLabel}_${adjustLabel}${replayDay ? `_replay_${replayDay.replace(/[: ]/g, '_')}` : ''}.csv`
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/35 p-4"
      onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${symbolName} 表格视图`}
        className="flex h-[min(82vh,760px)] w-[min(94vw,1160px)] flex-col overflow-hidden rounded-panel border border-line bg-panel shadow-float anim-pop"
      >
        <div className="flex flex-none flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="text-[13px] font-semibold text-fg">
              表格视图 · {symbolName} <span className="num font-normal text-faint">{symbolCode}</span>
            </h2>
            <span className="rounded bg-tile px-1.5 py-0.5 text-[11px] text-muted">
              {periodLabel} · {adjustLabel} · {rows.length} 根
            </span>
            {replayDay && (
              <span className="rounded bg-link-bg px-1.5 py-0.5 text-[11px] font-medium text-link">
                回放截断至 {replayDay}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={downloadCsv}
              className="btn h-7 gap-1.5 px-2.5 text-[11.5px]"
              disabled={rows.length === 0}
            >
              <Download size={13} />
              <span>下载 CSV</span>
            </button>
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              className="btn h-7 gap-1 px-2.5 text-[11.5px]"
              aria-label="返回图表"
            >
              <X size={13} />
              <span>返回图表</span>
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          <table className="tbl w-full min-w-[980px] border-collapse text-[11.5px]">
            <thead className="sticky top-0 z-10 bg-tile text-[11px] text-faint">
              <tr>
                <th className="px-3 py-2 text-left font-medium">日期</th>
                <th className="px-2 py-2 text-right font-medium">开盘</th>
                <th className="px-2 py-2 text-right font-medium">最高</th>
                <th className="px-2 py-2 text-right font-medium">最低</th>
                <th className="px-2 py-2 text-right font-medium">收盘</th>
                <th className="px-2 py-2 text-right font-medium">涨跌幅</th>
                <th className="px-2 py-2 text-right font-medium">成交量</th>
                <th className="px-2 py-2 text-right font-medium">成交额</th>
                <th className="px-2 py-2 text-right font-medium">MA5</th>
                <th className="px-2 py-2 text-right font-medium">MA20</th>
                <th className="px-2 py-2 text-right font-medium">BOLL上/下</th>
                <th className="px-2 py-2 text-right font-medium">DIF / DEA</th>
                <th className="px-3 py-2 text-right font-medium">MACD柱</th>
              </tr>
            </thead>
            <tbody className="num divide-y divide-row-line">
              {rows.slice(0, 240).map(({bar, ind}) => (
                <tr key={bar.time ? `${bar.day}_${bar.time}` : bar.day} className="hover:bg-hover">
                  <td className="px-3 py-1.5 text-left text-fg">
                    {bar.time ? `${bar.day} ${bar.time}` : bar.day}
                  </td>
                  <td className="px-2 py-1.5 text-right">{fmtPrice(bar.open, digits)}</td>
                  <td className="px-2 py-1.5 text-right">{fmtPrice(bar.high, digits)}</td>
                  <td className="px-2 py-1.5 text-right">{fmtPrice(bar.low, digits)}</td>
                  <td className={`px-2 py-1.5 text-right font-medium ${dirClass(bar.pct)}`}>{fmtPrice(bar.close, digits)}</td>
                  <td className={`px-2 py-1.5 text-right ${dirClass(bar.pct)}`}>{fmtPct(bar.pct)}</td>
                  <td className="px-2 py-1.5 text-right text-muted">
                    {bar.volume == null ? '—' : Math.abs(bar.volume) >= 1e4 ? `${(bar.volume / 1e4).toFixed(2)}万手` : `${Math.round(bar.volume)}手`}
                  </td>
                  <td className="px-2 py-1.5 text-right text-muted">{fmtMoney(bar.amount)}</td>
                  <td className="px-2 py-1.5 text-right text-muted">{fmtOpt(bar.ma5, digits)}</td>
                  <td className="px-2 py-1.5 text-right text-muted">{fmtOpt(bar.ma20, digits)}</td>
                  <td className="px-2 py-1.5 text-right text-muted">
                    {fmtOpt(ind?.boll_upper, digits)} / {fmtOpt(ind?.boll_lower, digits)}
                  </td>
                  <td className="px-2 py-1.5 text-right text-muted">
                    {fmtOpt(ind?.macd_dif, 3)} / {fmtOpt(ind?.macd_dea, 3)}
                  </td>
                  <td className={`px-3 py-1.5 text-right ${dirClass(ind?.macd_hist ?? null)}`}>
                    {fmtOpt(ind?.macd_hist, 3)}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={13} className="px-4 py-8 text-center text-muted">
                    当前标的没有可展示的 K 线记录
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {rows.length > 240 && (
          <div className="flex-none border-t border-line-soft bg-tile px-4 py-1.5 text-[11px] text-faint">
            表格预览显示最近 240 根；点「下载 CSV」可导出全部 {rows.length} 根完整数据。
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
