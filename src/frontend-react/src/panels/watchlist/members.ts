import type { Point } from '../../core/backend.ts'
import type { WatchGroup, WatchSpec } from '../../core/desk.ts'
import { queryClient } from '../../core/queryClient.ts'
import { pageArgs, type Scope } from '../screener/model.ts'
import { completeRows, requestPage } from '../screener/query.ts'

export function scopeCodes(scope: Scope, groups: WatchGroup[], all?: string[]) {
  return scope.kind === 'group' ? groups.find((g) => g.id === scope.groupId)?.codes : all
}

export function boardQuery(board: WatchSpec, groups: WatchGroup[]) {
  const s = board.screen
  const codes = scopeCodes(s.scope, groups)
  if (s.scope.kind === 'group' && !codes) throw new Error('来源分组不存在，请编辑条件')
  // A display-only column is not an input to a membership test.
  const params = pageArgs({ ...s, visible: [], page: 0 }, codes)
  if (!params && s.scope.kind !== 'group') throw new Error('动态板块范围不完整')
  return params && { ...params, fields: 'code,name', limit: '6000' }
}

export type MemberList = {
  codes: string[]
  unknown: number
  date: string
  cutoff: string
  asof?: string
  calculated: string
  partial?: string
  sampleOnly?: boolean
}

// Only active board readers enter this queue. Identical observations join the
// query before queuing, including a simultaneous manual and automatic refresh.
let tail = Promise.resolve()
export function members(params: ReturnType<typeof boardQuery>, point: Point) {
  return queryClient.fetchQuery<MemberList>({
    queryKey: ['board-members', params, point],
    retry: false,
    // A partial close or replay can acquire more quotes. A formula with
    // unknowns on a complete market does not warrant a second read.
    staleTime: (query) => (!point.asof && query.state.data?.sampleOnly ? 0 : Infinity),
    gcTime: 300000,
    queryFn: () => {
      const run = tail.then(async (): Promise<MemberList> => {
        const info = {
          date: point.date,
          cutoff: point.until ?? '',
          asof: point.asof,
          calculated: new Date().toISOString(),
        }
        if (!params) return { ...info, codes: [], unknown: 0 }
        const args = { ...params, ...point }
        const first = await requestPage(args)
        const err = first.error || first.historyError || first.poolError || first.priorPoolError || first.fundError
        if (err) throw new Error(err)
        const rows = await completeRows(args, first, first)
        return {
          date: first.date,
          cutoff: first.asOf ?? first.cutoff,
          asof: first.asof,
          calculated: new Date().toISOString(),
          codes: rows.map((r) => r.code),
          unknown: first.unknown,
          sampleOnly: first.sampleOnly,
          partial: first.directoryIncomplete
            ? '目录未核全'
            : first.supplemented
              ? '收盘过渡 · 含实时补充报价'
              : first.sampleOnly
                ? '行情仅覆盖部分证券'
                : undefined,
        }
      })
      tail = run.then(
        () => {},
        () => {},
      )
      return run
    },
  })
}
