import { Slider as RadixSlider } from 'radix-ui'
import { cn } from '../lib/cn'

export interface RangeSliderProps {
  min: number
  max: number
  step?: number
  value: number[]
  onValueChange: (next: number[]) => void
  onValueCommit?: (next: number[]) => void
  className?: string
  ariaLabel?: string
}

/** 薄封装 radix-ui Slider，支持单滑块与双滑块区间筛选。 */
export function RangeSlider({
  min,
  max,
  step = 0.1,
  value,
  onValueChange,
  onValueCommit,
  className,
  ariaLabel = '数值范围',
}: RangeSliderProps) {
  const safeMax = max > min ? max : min + 1
  return (
    <RadixSlider.Root
      min={min}
      max={safeMax}
      step={step}
      minStepsBetweenThumbs={1}
      value={value}
      onValueChange={onValueChange}
      onValueCommit={onValueCommit}
      className={cn('relative flex h-5 w-full touch-none select-none items-center', className)}
    >
      <RadixSlider.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-seg">
        <RadixSlider.Range className="absolute h-full bg-accent" />
      </RadixSlider.Track>
      {value.map((_, i) => (
        <RadixSlider.Thumb
          key={i}
          aria-label={value.length > 1 ? `${ariaLabel}${i === 0 ? '下限' : '上限'}` : ariaLabel}
          className="block size-3.5 rounded-full border-2 border-accent bg-panel shadow-sm transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
      ))}
    </RadixSlider.Root>
  )
}
