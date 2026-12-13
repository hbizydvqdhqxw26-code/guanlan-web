import { useCycle } from '../../core/projection'
import { ladderDataFrom } from './model'
export function useLadder() {
  const cycle = useCycle()
  return { ...cycle, data: cycle.data ? ladderDataFrom(cycle.data.ladder) : null }
}
