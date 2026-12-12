export type SuperchartStarDecision = {action: 'remove' | 'add'; code: string}

/** 超级图表星标切换：移出时优先匹配自选表里实际存着的原始键（如 legacy hk700），不先改写再查导致误删并存别名或误发 watchlist.add。 */
export function resolveSuperchartStarToggle(
  code: string,
  storedRows: readonly {code: string}[],
  normalize: (raw: string) => string | null,
): SuperchartStarDecision {
  const raw = code.trim()
  const rawLower = raw.toLowerCase()
  const exact = storedRows.find(r => r.code === raw) ?? storedRows.find(r => r.code.toLowerCase() === rawLower)
  if (exact) return {action: 'remove', code: exact.code}

  const norm = normalize(raw) || rawLower
  const normLower = norm.toLowerCase()
  const byNorm = storedRows.find(r => r.code.toLowerCase() === normLower)
  if (byNorm) return {action: 'remove', code: byNorm.code}

  const byAlias = storedRows.find(r => (normalize(r.code) || r.code.toLowerCase()).toLowerCase() === normLower)
  if (byAlias) return {action: 'remove', code: byAlias.code}

  return {action: 'add', code: norm}
}
