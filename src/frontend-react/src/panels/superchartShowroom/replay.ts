// K 线回放状态机（纯逻辑，零 React/DOM 依赖）：
// 融合观潮 TideView 完整回放工作流 + 修补 TradingVane 无后退步进与 AI 未来泄漏的硬伤：
//   1. 支持「点图选起点 / 指定日期 / 随机起点」三种进入方式；
//   2. 支持 6 档倍速（0.5x / 1x / 2x / 3x / 5x / 10x）、双向步进、跳首/跳尾与进度条拖拽；
//   3. 严格切片保证画布、指标、详情卡与绘图完全零未来泄漏。

export type ReplaySpeed = 0.5 | 1 | 2 | 3 | 5 | 10

export const REPLAY_SPEEDS: readonly ReplaySpeed[] = [0.5, 1, 2, 3, 5, 10]

export interface ReplayState {
  active: boolean
  /** true 时处于「在图上点击 K 线裁剪起点」的待选态 */
  picking: boolean
  /** 截断到的 K 线索引（含该根，0-based）；null 表示实时全量 */
  cursorIdx: number | null
  playing: boolean
  speed: ReplaySpeed
}

export const INITIAL_REPLAY: ReplayState = {
  active: false,
  picking: false,
  cursorIdx: null,
  playing: false,
  speed: 2,
}

export const MIN_REPLAY_BARS = 20

export function clampReplayIdx(idx: number, totalBars: number): number {
  if (totalBars <= 0) return 0
  const minIdx = Math.min(totalBars - 1, MIN_REPLAY_BARS - 1)
  return Math.max(minIdx, Math.min(totalBars - 1, Math.round(idx)))
}

export function startReplayPicking(prev: ReplayState): ReplayState {
  return {
    ...prev,
    picking: true,
    playing: false,
  }
}

export function cancelReplayPicking(prev: ReplayState): ReplayState {
  return {
    ...prev,
    picking: false,
  }
}

export function enterReplay(totalBars: number, startIdx?: number, speed: ReplaySpeed = 2): ReplayState {
  if (totalBars <= 1) return INITIAL_REPLAY
  const fallback = Math.max(MIN_REPLAY_BARS - 1, Math.floor(totalBars * 0.72))
  return {
    active: true,
    picking: false,
    cursorIdx: clampReplayIdx(startIdx ?? fallback, totalBars),
    playing: false,
    speed,
  }
}

export function enterReplayAtDate(days: readonly string[], targetDate: string, speed: ReplaySpeed = 2): ReplayState {
  if (days.length <= 1) return INITIAL_REPLAY
  const clean = targetDate.trim()
  const hasTime = clean.length > 10
  let found = -1
  for (let i = 0; i < days.length; i++) {
    const cur = hasTime ? days[i]! : days[i]!.slice(0, 10)
    const target = hasTime ? clean : clean.slice(0, 10)
    if (cur <= target) found = i
    else break
  }
  const idx = found >= 0 ? found : MIN_REPLAY_BARS - 1
  return enterReplay(days.length, idx, speed)
}

/** 随机盲训起点：落在历史 25% ~ 78% 区间，既留足前期形态背景又留足后续推演空间。 */
export function enterRandomReplay(
  totalBars: number,
  rng: () => number = Math.random,
  speed: ReplaySpeed = 2,
): ReplayState {
  if (totalBars <= 1) return INITIAL_REPLAY
  const minIdx = Math.min(totalBars - 1, Math.max(MIN_REPLAY_BARS - 1, Math.floor(totalBars * 0.25)))
  const maxIdx = Math.max(minIdx, Math.min(totalBars - 2, Math.floor(totalBars * 0.78)))
  const span = Math.max(1, maxIdx - minIdx + 1)
  const r = Math.max(0, Math.min(0.999999, rng()))
  const idx = minIdx + Math.floor(r * span)
  return enterReplay(totalBars, idx, speed)
}

export function seekReplay(state: ReplayState, idx: number, totalBars: number): ReplayState {
  if (totalBars <= 1) return INITIAL_REPLAY
  const nextIdx = clampReplayIdx(idx, totalBars)
  return {
    ...state,
    active: true,
    picking: false,
    cursorIdx: nextIdx,
    playing: nextIdx >= totalBars - 1 ? false : state.playing,
  }
}

export function stepReplay(state: ReplayState, delta: number, totalBars: number): ReplayState {
  if (!state.active || state.cursorIdx == null || totalBars <= 0) return state
  const nextIdx = clampReplayIdx(state.cursorIdx + delta, totalBars)
  const reachedEnd = nextIdx >= totalBars - 1 && delta > 0
  return {
    ...state,
    cursorIdx: nextIdx,
    playing: reachedEnd ? false : state.playing,
  }
}

export function setReplaySpeed(state: ReplayState, speed: ReplaySpeed): ReplayState {
  return {...state, speed}
}

export function toggleReplayPlay(state: ReplayState, totalBars: number): ReplayState {
  if (!state.active || state.cursorIdx == null) return state
  if (state.playing) return {...state, playing: false}
  const minIdx = Math.min(Math.max(0, totalBars - 1), MIN_REPLAY_BARS - 1)
  if (totalBars - 1 <= minIdx) return {...state, playing: false}
  // 已经在最后一根时点播放，自动回到前 60 根重新推演
  const cursorIdx = state.cursorIdx >= totalBars - 1
    ? clampReplayIdx(totalBars - 60, totalBars)
    : state.cursorIdx
  return {...state, cursorIdx, playing: true}
}

export function exitReplay(): ReplayState {
  return INITIAL_REPLAY
}

export function replayIntervalMs(speed: ReplaySpeed): number {
  if (speed === 10) return 140
  if (speed === 5) return 260
  if (speed === 3) return 400
  if (speed === 2) return 580
  if (speed === 1) return 1000
  return 1700
}

/** 严格按回放截断点切片，保证画布、指标与详情卡完全看不到未来 K 线。 */
export function sliceForReplay<T>(list: readonly T[], state: ReplayState): readonly T[] {
  if (!state.active || state.cursorIdx == null) return list
  const end = Math.min(list.length, state.cursorIdx + 1)
  return list.slice(0, end)
}
