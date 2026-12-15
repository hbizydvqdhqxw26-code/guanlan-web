import { useDesk, tsCode } from '../../core/desk'
import type { BKConstituentsPacket } from '../../core/backend'
import type { MinuteSparksWire } from '../../core/minuteSparksWire'
import { pageFromPacket } from './packet'
export * from './packet'
export function useConstituents(bk: string | null) {
  const feed = useDesk<{
    packet: BKConstituentsPacket
    distribution: import('../../views/distribution').DistributionStats
    sectorPct?: number
  }>('members', { board: bk + '.DC' }, !!bk)
  return {
    ...feed,
    data: feed.data ? pageFromPacket(feed.data.packet) : null,
    sectorPct: feed.data?.sectorPct ?? null,
    anchor: feed.data?.anchor,
    quoteVersion: feed.data?.quoteVersion,
    distribution: feed.data?.distribution,
  }
}
export function useSparks(codes: readonly string[]) {
  const feed = useDesk<{ series: MinuteSparksWire }>(
    'sparks',
    { codes: codes.map(tsCode).sort().join(',') },
    codes.length > 0,
  )
  const data = feed.data?.series ?? null
  const missing = Object.keys(data?.errors ?? {}).length
  return {
    ...feed,
    data,
    ...(missing ? { quality: 'partial' as const, error: missing + ' 只分钟缺失或不完整' } : {}),
  }
}
export function fixedSector(params: Record<string, unknown> | undefined | null): { bk: string; name: string } | null {
  const bk = typeof params?.bk === 'string' ? params.bk.trim().toUpperCase() : ''
  if (!/^BK\d+$/.test(bk)) return null
  return { bk, name: typeof params?.name === 'string' && params.name.trim() ? params.name.trim() : bk }
}
