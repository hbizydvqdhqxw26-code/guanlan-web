import {useMemo, useState, type ReactNode} from 'react'
import {cn} from '../../lib/cn'
import {fmtPct} from '../../lib/format'
import {SelectMenu} from '../../ui/SelectMenu'
import {Quadrant, type QuadrantPoint} from '../../views/Quadrant'
import {boardRelationship, type RelationInput} from './relationship'

type PointDetail = Pick<QuadrantPoint, 'ztCount' | 'maxBoard' | 'pulseText'>

interface BoardRelationshipChartProps {
  aggregate?:boolean
  rows: readonly RelationInput[]
  /** 未提供时由图表自己管理高亮。传空串可显式表示无联动标的。 */
  selected?: string
  onSelect?: (code: string, name: string) => void
  onOpen?: (code: string, name: string) => void
  pointDetail?: (name: string) => PointDetail
  toolbar?: ReactNode
  /** 正式面板用可用高度，独立使用默认显示完整图面。 */
  fill?: boolean
}

export function BoardRelationshipChart({
  rows, aggregate, selected, onSelect, onOpen, pointDetail, toolbar, fill = false,
}: BoardRelationshipChartProps) {
  const [localSelected, setLocalSelected] = useState('')
  const current = selected ?? localSelected
  const relation = useMemo(() => boardRelationship(rows,aggregate), [rows,aggregate])
  const points = useMemo<readonly QuadrantPoint[]>(
    () => pointDetail ? relation.points.map(point => ({...point, ...pointDetail(point.name)})) : relation.points,
    [relation.points, pointDetail],
  )

  function pick(code: string, name: string) {
    if (selected === undefined) setLocalSelected(code)
    onSelect?.(code, name)
  }

  return (
    <section className={cn('@container flex min-h-0 min-w-0 flex-col px-3.5 pb-2 pt-0.5', fill ? 'flex-1' : 'h-72')} data-board-relationship>
      {points.length ? (
        <>
          <div className="min-h-0 flex-1">
            <Quadrant
              points={points} aggregate={aggregate}
              selected={current}
              omitted={relation.omitted}
              onSelect={pick}
              onOpen={onOpen}
              toolbarRight={
                <>
                  {toolbar}
                  <SelectMenu
                    ariaLabel={onSelect && onOpen ? '查看板块成分' : '定位板块'}
                    variant="quiet"
                    prefix="定位 · "
                    value={points.some(point => point.id === current) ? current : ''}
                    placeholder="定位板块"
                    menuMinWidth={228}
                    options={points.map(point => ({
                      value: point.id,
                      label: point.name,
                      badge: point.ztCount ? `停${point.ztCount}` : point.id,
                      hint: aggregate ? `中位 ${fmtPct(point.x)} · 上涨 ${point.y}%` : `涨幅 ${fmtPct(point.x)} · 主力占比 ${fmtPct(point.y)}${point.pulseText ? ` · 异动 ${point.pulseText}` : ''}`,
                    }))}
                    onChange={code => {
                      const point = points.find(item => item.id === code)
                      if (point) pick(point.id, point.name)
                    }}
                  />
                </>
              }
            />
          </div>
          <div className="mt-1 flex flex-none flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[10.5px] text-faint">
            <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>{aggregate?'大小为有效样本 · 颜色为上涨占比':'气泡大小为涨跌家数 · 颜色为上涨占比'}</span>
              <span className="inline-flex items-center gap-1">
                <i aria-hidden="true" className="inline-block size-2 rounded-full border-[1.6px] border-fg" />
                <span>当前选中</span>
              </span>
            </span>
            <span className="@max-[420px]:hidden">Ctrl+滚轮缩放 · {onSelect && onOpen ? '单击联动成分股' : '单击定位'}{onOpen && ' · 双击打开看板'}</span>
          </div>
        </>
      ) : (
        <p className="flex flex-1 items-center justify-center px-6 text-center text-[12.5px] leading-relaxed text-muted">
          {rows.length ? (aggregate ? '缺少成分中位数或上涨占比。' : '缺少指数涨幅或资金占比。') : '当前没有可显示的板块。'}
        </p>
      )}
    </section>
  )
}
