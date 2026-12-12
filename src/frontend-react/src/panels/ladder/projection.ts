import { useScene } from '../../core/projection'
import { ladderDataFrom } from './model'
export function useLadder() {
  const { cycle } = useScene()
  return { ...cycle, data: cycle.data ? ladderDataFrom(cycle.data.ladder) : null }
}
