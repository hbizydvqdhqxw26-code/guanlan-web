// 联动组里「换标的」之后的组内容——纯函数、无依赖，便于 node --experimental-strip-types 直接单测。
//
// R-WB-124 / R-WB-125（用户原话 2026-11-09）：「假如用户点了一次板块，显示了板块成分股，再点自选，
// 板块成分股反而消失了」——根因是 link.setSymbol 不带 keepSector 时把组的 sector 清成 null，
// 于是 panelSector() 返回 null、成分股投影走「未选板块」。当时是为了「点个股就不挂着上一个板块名」，
// 与用户现在的期望冲突。
//
// 现在的口径（R-WB-127「同一件事只写一份」）：**「什么动作改变板块」只有一处判定——link.setSector**。
// 换标的（点自选 / 榜单 / 大盘温度 / 成分股行）一律不动板块；点另一只属于别的板块的股票也一样不换
// （2026-11-09 02:20 主 Worker 裁定，语义「不换」：板块只由用户显式点板块行或「看板块走势」来换）。

export interface LinkSymbolRef {
  code: string
  name?: string
  type?: 'stock' | 'sector'
}

export interface LinkSectorRef {
  bk: string
  name: string
}

export interface LinkGroupView {
  symbol?: LinkSymbolRef | null
  sector?: LinkSectorRef | null
}

/** 换标的后联动组的新内容（不修改入参）。
 *  - 个股：标的换成这只，**板块原样保留**（没有板块时仍为 null）；
 *  - 板块本身当标的（type='sector'）：板块跟着这只板块走，免得标的是一块、成分股还挂着上一块。 */
export function groupAfterSymbol(
  prev: LinkGroupView | undefined,
  sym: LinkSymbolRef,
): {symbol: LinkSymbolRef; sector: LinkSectorRef | null} {
  const sector = sym.type === 'sector' && sym.name
    ? {bk: sym.code, name: sym.name}
    : prev?.sector ?? null
  return {symbol: sym, sector}
}

/** 同一组里再点同一只：标的、板块、全局选中都没变才算没变（R-WB-023 不记操作）。 */
export function symbolChangeIsNoop(
  prev: LinkGroupView | undefined,
  sym: LinkSymbolRef,
  selection: LinkSymbolRef | null | undefined,
): boolean {
  const next = groupAfterSymbol(prev, sym)
  const sameSymbol = prev?.symbol?.code === next.symbol.code
    && (prev?.symbol?.name ?? undefined) === (next.symbol.name ?? undefined)
    && (prev?.symbol?.type ?? 'stock') === (next.symbol.type ?? 'stock')
  const sameSector = (prev?.sector?.bk ?? null) === (next.sector?.bk ?? null)
    && (prev?.sector?.name ?? null) === (next.sector?.name ?? null)
  const sameSelection = selection?.code === sym.code && (selection?.name ?? undefined) === (sym.name ?? undefined)
  return sameSymbol && sameSector && sameSelection
}

// A rank click refers to the version rendered in that table. Scope it to
// this selection only, never persist it with the layout or pin future ticks.
const selections = new WeakMap<LinkSymbolRef, {rank: string; head: string}>()

export function bindRank(sym: LinkSymbolRef, rank?: string, head?: string) {
  if (rank && head && rank !== head) selections.set(sym, {rank, head})
}

export function rankVersion(sym: LinkSymbolRef | null, head?: string) {
  const selected = sym && selections.get(sym)
  return selected && selected.head === head ? selected.rank : undefined
}
