import { get, type Point } from '../../core/backend.ts'
import type { WatchGroup, WatchSpec } from '../../core/desk.ts'
import type { Scope } from '../screener/model.ts'

export function scopeCodes(scope: Scope, groups: WatchGroup[], all?: string[]) {
  return scope.kind === 'group' ? groups.find((g) => g.id === scope.groupId)?.codes : all
}

export type MemberList = {
  codes: string[]
  revision: string
  pending: string[]
  reconstructed?: boolean
  unknown: number
  date: string
  cutoff: string
  asof?: string
  calculated: string
  partial?: string
  sampleOnly?: boolean
}

// The service owns live membership. A replay request is a read-only
// reconstruction, never an observation or a browser-produced member list.
export function members(board: WatchSpec, point: Point) {
  return get<MemberList>('watch',{ members: board.id, date:point.date, until:point.until })
}
