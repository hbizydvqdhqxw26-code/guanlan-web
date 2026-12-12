import {useEffect, useRef} from 'react'
import {createPortal} from 'react-dom'
import {X} from 'lucide-react'
import {app} from '../../core/appState'
import {execute} from '../../core/commands'
import {useStore} from '../../core/store'
import {cn} from '../../lib/cn'
import type {DrawingVisibility, MagnetMode} from './drawings'

// 观潮 TideView 风格单页三段式图表设置弹窗：
// 1. 画布与显示（涨跌语义色 / 网格线 / 水印 / 鼠标跟随 OHLCV 浮窗 / 可见区最高最低价标价 / 未回补跳空缺口）
// 2. 画线与磁吸（三档磁吸 / 新建绘图周期可见性 / 全局连续画图）
// 3. 多图联动（同步标的 / 同步周期 / 十字线联动）

export interface ChartShowroomSettings {
  showGrid: boolean
  showWatermark: boolean
  showFloatingOhlc: boolean
  showHighLowCallouts: boolean
  showGaps: boolean
  showPriceLine: boolean
  showCountdown: boolean
  stayInDrawingMode: boolean
  magnetMode: MagnetMode
  defaultDrawingVisibility: DrawingVisibility
  syncMultiSymbol: boolean
  syncMultiPeriod: boolean
  syncMultiCrosshair: boolean
}

export const DEFAULT_CHART_SETTINGS: ChartShowroomSettings = {
  showGrid: true,
  showWatermark: true,
  showFloatingOhlc: false,
  showHighLowCallouts: true,
  showGaps: false,
  showPriceLine: true,
  showCountdown: true,
  stayInDrawingMode: false,
  magnetMode: 'weak',
  defaultDrawingVisibility: 'all',
  syncMultiSymbol: true,
  syncMultiPeriod: false,
  syncMultiCrosshair: true,
}

export function ChartSettingsModal({
  settings,
  onChange,
  onReset,
  onClose,
}: {
  settings: ChartShowroomSettings
  onChange: (patch: Partial<ChartShowroomSettings>) => void
  onReset: () => void
  onClose: () => void
}) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const upDown = useStore(app, s => s.upDown)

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

  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/35 p-4"
      onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="超级图表设置"
        className="flex max-h-[86vh] w-full max-w-[500px] flex-col overflow-hidden rounded-panel border border-line bg-panel shadow-float anim-pop"
      >
        <div className="flex flex-none items-center justify-between border-b border-line px-4 py-3">
          <div>
            <h2 className="text-[13.5px] font-semibold text-fg">图表设置</h2>
            <p className="text-[11px] text-faint">画布显示、画线磁吸与多图联动偏好</p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className="ib h-7 w-7"
            aria-label="关闭图表设置"
          >
            <X size={14} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {/* Section 1: 画布与显示 */}
          <section className="pb-3">
            <h3 className="mb-2 text-[11px] font-medium text-faint">画布与显示</h3>
            <div className="flex flex-col divide-y divide-row-line rounded-[8px] border border-line-soft bg-tile/40 px-3">
              <div className="flex flex-col gap-2 py-2.5">
                <div>
                  <div className="text-[12px] font-medium text-fg">涨跌语义色（随主题全局生效）</div>
                  <div className="mt-0.5 text-[11px] text-faint">
                    K 线、成交量柱、涨跌幅、测距框与多/空盈亏尺同步切换
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {([
                    {id: 'red-up', label: '红涨绿跌（A 股习惯）'},
                    {id: 'green-up', label: '绿涨红跌（国际惯例）'},
                  ] as const).map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => void execute('settings.setUpDown', {value: opt.id})}
                      className={cn(
                        'rounded-[6px] border py-1 text-[11px] transition-colors',
                        upDown === opt.id
                          ? 'border-accent/40 bg-row-on font-medium text-accent'
                          : 'border-field-line bg-panel text-muted hover:text-fg',
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              {([
                {
                  key: 'showGrid',
                  title: '背景坐标网格线',
                  desc: '显示极淡辅助网格线，关闭后呈现纯白 / 纯暗净面裸图',
                },
                {
                  key: 'showWatermark',
                  title: '中央标的与周期水印',
                  desc: '在主图背景显示极轻透明度标的与周期水印',
                },
                {
                  key: 'showHighLowCallouts',
                  title: '可见区最高 / 最低价标价',
                  desc: '在当前视野最高与最低 K 线极值处直接标出价位指针（类似观潮 / TradingView）',
                },
                {
                  key: 'showGaps',
                  title: '未回补跳空缺口高亮',
                  desc: '自动识别并标注尚未被后续 K 线完全回补的向上/向下跳空缺口带',
                },
                {
                  key: 'showPriceLine',
                  title: '全宽现价水平虚线',
                  desc: '横向延伸最新收盘价虚线至价格轴，方便一眼比对前高/前低位置',
                },
                {
                  key: 'showCountdown',
                  title: '盘中 K 线收盘倒计时',
                  desc: '在 A 股交易时段显示当前周期距离本根 K 线收盘的剩余时间',
                },
                {
                  key: 'showFloatingOhlc',
                  title: '鼠标跟随 OHLCV 浮窗',
                  desc: '悬停 K 线时在鼠标右下方显示该根 K 线的开高低收、涨跌、振幅、换手与量额，移出即隐藏',
                },
              ] as const).map(item => (
                <label key={item.key} className="flex cursor-pointer items-start justify-between gap-4 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-fg">{item.title}</div>
                    <div className="mt-0.5 text-[11px] leading-snug text-faint">{item.desc}</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings[item.key]}
                    onChange={e => onChange({[item.key]: e.target.checked})}
                    className="mt-1 size-4 flex-none accent-[var(--accent)]"
                  />
                </label>
              ))}
            </div>
          </section>

          {/* Section 2: 画线与交互 */}
          <section className="pb-3">
            <h3 className="mb-2 text-[11px] font-medium text-faint">画线与磁吸</h3>
            <div className="flex flex-col divide-y divide-row-line rounded-[8px] border border-line-soft bg-tile/40 px-3">
              <div className="flex flex-col gap-2 py-2.5">
                <div>
                  <div className="text-[12px] font-medium text-fg">磁铁吸附强度</div>
                  <div className="mt-0.5 text-[11px] text-faint">
                    画线时按住 Ctrl 可临时强吸 OHLC，按住 Shift 可锁定趋势线 / 通道基线水平
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {([
                    {id: 'off', label: '关闭'},
                    {id: 'weak', label: '弱磁吸（推荐）'},
                    {id: 'strong', label: '强磁吸'},
                  ] as const).map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChange({magnetMode: opt.id})}
                      className={cn(
                        'rounded-[6px] border py-1 text-[11px] transition-colors',
                        settings.magnetMode === opt.id
                          ? 'border-accent/40 bg-row-on font-medium text-accent'
                          : 'border-field-line bg-panel text-muted hover:text-fg',
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2 py-2.5">
                <div>
                  <div className="text-[12px] font-medium text-fg">新建绘图默认周期可见性</div>
                  <div className="mt-0.5 text-[11px] text-faint">
                    单条绘图画完后也可在「绘图管理」或选中快捷条里独立改可见周期
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {([
                    {id: 'all', label: '全周期通用'},
                    {id: 'current', label: '仅当前周期'},
                    {id: 'gte', label: '当前及更大'},
                  ] as const).map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChange({defaultDrawingVisibility: opt.id})}
                      className={cn(
                        'rounded-[6px] border py-1 text-[11px] transition-colors',
                        settings.defaultDrawingVisibility === opt.id
                          ? 'border-accent/40 bg-row-on font-medium text-accent'
                          : 'border-field-line bg-panel text-muted hover:text-fg',
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex cursor-pointer items-start justify-between gap-4 py-2.5">
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-fg">全局连续画图模式</div>
                  <div className="mt-0.5 text-[11px] leading-snug text-faint">
                    也可在左侧工具分组弹层里为单个工具点「连续绘制钉」
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.stayInDrawingMode}
                  onChange={e => onChange({stayInDrawingMode: e.target.checked})}
                  className="mt-1 size-4 flex-none accent-[var(--accent)]"
                />
              </label>
            </div>
          </section>

          {/* Section 3: 多图联动 */}
          <section className="pb-2">
            <h3 className="mb-2 text-[11px] font-medium text-faint">多图联动</h3>
            <div className="flex flex-col divide-y divide-row-line rounded-[8px] border border-line-soft bg-tile/40 px-3">
              {([
                {key: 'syncMultiSymbol', title: '同步品种', desc: '多窗格跟随主图切换同一证券标的'},
                {key: 'syncMultiPeriod', title: '同步周期', desc: '多窗格跟随主图统一切换 K 线周期'},
                {key: 'syncMultiCrosshair', title: '十字线联动', desc: '多窗格按日期同步垂直定位线'},
              ] as const).map(item => (
                <label key={item.key} className="flex cursor-pointer items-start justify-between gap-4 py-2">
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-fg">{item.title}</div>
                    <div className="mt-0.5 text-[11px] leading-snug text-faint">{item.desc}</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings[item.key]}
                    onChange={e => onChange({[item.key]: e.target.checked})}
                    className="mt-1 size-4 flex-none accent-[var(--accent)]"
                  />
                </label>
              ))}
            </div>
          </section>
        </div>

        <div className="flex flex-none items-center justify-between border-t border-line bg-tile/50 px-4 py-2.5">
          <button type="button" onClick={onReset} className="btn h-7 px-2.5 text-[11.5px]">
            恢复默认
          </button>
          <button type="button" onClick={onClose} className="btn btn-pri h-7 px-3.5 text-[11.5px]">
            完成
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
