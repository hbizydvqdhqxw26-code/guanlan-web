import {
  ChevronFirst,
  ChevronLast,
  Dice5,
  Pause,
  Play,
  Scissors,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react'
import {cn} from '../../lib/cn'
import {SelectMenu} from '../../ui/SelectMenu'
import {MIN_REPLAY_BARS, REPLAY_SPEEDS, type ReplaySpeed, type ReplayState} from './replay'

// 观潮 TideView 风格全宽贴底回放控制条（停靠在主图下方、底栏上方，永不遮挡 K 线实体）：
// 支持：裁剪重选起点 / 跳首 / 后退一根 / 播放暂停 / 前进一根 / 跳尾 / 6 档倍速 / 拖拽进度条 / 日期跳转 / 随机起点 / 退出回放。

interface ReplayBarProps {
  replay: ReplayState
  totalBars: number
  currentDay: string | null
  minDay: string | undefined
  maxDay: string | undefined
  onStartPick: () => void
  onJumpStart: () => void
  onJumpEnd: () => void
  onStep: (delta: number) => void
  onTogglePlay: () => void
  onChangeSpeed: (speed: ReplaySpeed) => void
  onSeekIndex: (idx: number) => void
  onJumpDate: (date: string) => void
  onRandomStart: () => void
  onExit: () => void
}

export function ReplayBar({
  replay,
  totalBars,
  currentDay,
  minDay,
  maxDay,
  onStartPick,
  onJumpStart,
  onJumpEnd,
  onStep,
  onTogglePlay,
  onChangeSpeed,
  onSeekIndex,
  onJumpDate,
  onRandomStart,
  onExit,
}: ReplayBarProps) {
  const minIdx = Math.min(Math.max(0, totalBars - 1), MIN_REPLAY_BARS - 1)
  const maxIdx = Math.max(minIdx, totalBars - 1)
  const curIdx = replay.cursorIdx ?? maxIdx
  const shownCount = Math.min(totalBars, curIdx + 1)

  return (
    <div
      role="region"
      aria-label="K 线历史回放控制条"
      className="flex min-h-[38px] flex-none flex-wrap items-center gap-2 border-t border-accent/35 bg-float/95 px-2.5 py-1 text-[11.5px]"
    >
      {/* 左：裁剪重选 + 播放步进组 */}
      <div className="flex flex-none items-center gap-1">
        <button
          type="button"
          onClick={onStartPick}
          title="在主图上点击一根 K 线重新裁剪回放起点"
          className={cn(
            'inline-flex h-6 items-center gap-1 rounded-[6px] border px-2 text-[11px] font-medium transition-colors',
            replay.picking
              ? 'border-accent bg-btn text-btn-fg'
              : 'border-field-line bg-tile text-fg hover:bg-hover',
          )}
        >
          <Scissors size={11} />
          <span>裁剪</span>
        </button>

        <span className="h-3.5 w-px bg-line-soft" aria-hidden />

        <button
          type="button"
          onClick={onJumpStart}
          disabled={curIdx <= minIdx}
          className="ib h-6 w-6 disabled:opacity-35"
          title="跳到回放起点"
          aria-label="跳到回放起点"
        >
          <ChevronFirst size={13} />
        </button>
        <button
          type="button"
          onClick={() => onStep(-1)}
          disabled={curIdx <= minIdx}
          className="ib h-6 w-6 disabled:opacity-35"
          title="后退一根 K 线"
          aria-label="后退一根"
        >
          <SkipBack size={12} />
        </button>
        <button
          type="button"
          onClick={onTogglePlay}
          disabled={maxIdx <= minIdx}
          className="ib h-6 w-7 bg-row-on text-accent hover:bg-accent/15 disabled:opacity-35"
          title={maxIdx <= minIdx ? '样本根数不足，无法自动播放' : replay.playing ? '暂停播放' : '自动播放'}
          aria-label={replay.playing ? '暂停播放' : '自动播放'}
        >
          {replay.playing ? <Pause size={13} /> : <Play size={13} />}
        </button>
        <button
          type="button"
          onClick={() => onStep(1)}
          disabled={curIdx >= maxIdx}
          className="ib h-6 w-6 disabled:opacity-35"
          title="前进一根 K 线"
          aria-label="前进一根"
        >
          <SkipForward size={12} />
        </button>
        <button
          type="button"
          onClick={onJumpEnd}
          disabled={curIdx >= maxIdx}
          className="ib h-6 w-6 disabled:opacity-35"
          title="跳到最新一根"
          aria-label="跳到最新"
        >
          <ChevronLast size={13} />
        </button>

        {/* 6 档倍速 */}
        <SelectMenu
          ariaLabel="回放倍速"
          value={String(replay.speed)}
          menuMinWidth={84}
          options={REPLAY_SPEEDS.map(sp => ({value: String(sp), label: `${sp}x`}))}
          onChange={v => onChangeSpeed(Number(v) as ReplaySpeed)}
        />
      </div>

      {/* 中：可拖拽进度条 */}
      <div className="flex min-w-[120px] flex-1 items-center gap-2">
        <input
          type="range"
          aria-label="回放进度条"
          min={minIdx}
          max={maxIdx}
          value={curIdx}
          onChange={e => onSeekIndex(Number(e.target.value))}
          className="h-1.5 flex-1 cursor-pointer accent-[var(--accent)]"
        />
      </div>

      {/* 右：日期选择 + 计数 + 随机起点 + 退出 */}
      <div className="flex flex-none items-center gap-1.5">
        <input
          type="date"
          aria-label="按日期跳到回放位"
          value={currentDay ? currentDay.slice(0, 10) : ''}
          min={minDay?.slice(0, 10)}
          max={maxDay?.slice(0, 10)}
          onChange={e => { if (e.target.value) onJumpDate(e.target.value) }}
          className="field num h-6 px-1.5 text-[11px]"
        />
        {currentDay && currentDay.length > 10 && (
          <span className="num rounded bg-tile px-1.5 py-0.5 text-[10.5px] font-medium text-accent">
            {currentDay.slice(11, 16)}
          </span>
        )}
        <span className="num text-[11px] text-muted">
          {shownCount} / {totalBars}
        </span>
        <button
          type="button"
          onClick={onRandomStart}
          title="随机跳转历史盲训起点"
          className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-field-line bg-tile px-2 text-[11px] text-fg transition-colors hover:bg-hover"
        >
          <Dice5 size={12} className="text-accent" />
          <span className="hidden sm:inline">随机</span>
        </button>
        <button
          type="button"
          onClick={onExit}
          title="退出回放，回到实时 K 线"
          className="inline-flex h-6 items-center gap-1 rounded-[6px] px-2 text-[11px] text-muted transition-colors hover:bg-hover hover:text-fg"
        >
          <X size={12} />
          <span>退出回放</span>
        </button>
      </div>
    </div>
  )
}
