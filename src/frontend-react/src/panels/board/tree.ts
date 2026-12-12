// 板块树的纯逻辑（R-WB-128）：目录 → 层级/子级，排行行 → 加层级、按档筛选、按展开折叠成视图行。
// 不碰 store、不碰后端，命令（board.children）与面板、单测共用这一份（卡面第 7 条：一处实现）。

export interface TaxNode {
  code: string
  name: string
  /** 1/2/3；目录没覆盖的板块不进这里（调用方按「未知」处理，不默认成某一级） */
  rank: number
  parent: string | null
  /** 成分股家数；null = 不知道（不是 0） */
  stockCount: number | null
}

export interface TaxTree {
  byCode: Map<string, TaxNode>
  /** 父 code → 子 code（按 code 升序，与 Go 的 sortNodes 同序）；'' = 一级 */
  children: Map<string, string[]>
}

/** 目录节点数组 → 索引。父指针指向的节点不在目录里时，这个节点不挂到任何父下面
 *  （仍留在 byCode 里，按「父未知」处理），也不冒充一级。 */
export function buildTree(nodes: TaxNode[]): TaxTree {
  const byCode = new Map<string, TaxNode>()
  for (const n of nodes) byCode.set(n.code, n)
  const children = new Map<string, string[]>()
  for (const n of nodes) {
    const parent = n.parent && byCode.has(n.parent) ? n.parent : n.rank === 1 ? '' : null
    if (parent == null) continue
    const list = children.get(parent) ?? []
    list.push(n.code)
    children.set(parent, list)
  }
  for (const list of children.values()) list.sort()
  return {byCode, children}
}

/** 某板块的直接子级；code 为空串给一级。未知 code 给空数组（调用方用 known 区分「没有子级」）。 */
export function childrenOf(tree: TaxTree, code: string): TaxNode[] {
  const list = tree.children.get(code) ?? []
  return list.map(c => tree.byCode.get(c)).filter((n): n is TaxNode => !!n)
}

/** 层级徽标：一/二/三；不在目录里给空串（不猜层级）。 */
export function levelBadge(rank: number | null | undefined): string {
  return rank === 1 ? '一' : rank === 2 ? '二' : rank === 3 ? '三' : ''
}

/** 成分股家数：数字 + 「只」；未知给「—」，不写 0。 */
export function stockCountText(n: number | null | undefined): string {
  return typeof n === 'number' && Number.isFinite(n) ? `${n} 只` : '—'
}

export type LevelFilter = 0 | 1 | 2 | 3

export function levelOf(v: unknown): LevelFilter {
  return v === 1 || v === '1' ? 1 : v === 2 || v === '2' ? 2 : v === 3 || v === '3' ? 3 : 0
}

/** 展开集合（存容器 params）：字符串数组，去空去重。 */
export function expandedOf(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const x of v) {
    const k = typeof x === 'string' ? x.trim() : ''
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push(k)
  }
  return out
}

/** 视图行：行情部分可能没有（目录里补出来的子级还没出现在榜单上），此时 quote=null，数值列显示「—」。 */
export interface ViewRow<Q> {
  code: string
  name: string
  rank: number | null
  stockCount: number | null
  quote: Q | null
  /** 缩进层级：0 顶层，1 二级，2 三级 */
  depth: number
  /** 有下一级可展开（该层级视图里才成立：全部/三级不展开） */
  expandable: boolean
  expanded: boolean
}

export interface ViewResult<Q> {
  rows: ViewRow<Q>[]
  /** 榜单里目录没覆盖、因此在按层级筛选时被排除的行数（「全部」档不受影响） */
  unknown: number
}

const MAX_DEPTH = 3

/**
 * 榜单行 → 视图行。
 * - level=0（全部）：**原样保留行序**（卡面：不拿层级改动现有看盘习惯），不展开。
 * - level=1/2：只留该层级的行（榜单里目录没覆盖的行排除并计数），行序仍按榜单；
 *   展开的行就地插入它的直接子级（来自目录，行情缺失也显示，数值列「—」），子级还能继续展开到三级。
 * - level=3：只留三级，不展开。
 */
export function viewRows<Q extends {code: string}>(
  feed: Q[],
  tree: TaxTree,
  level: LevelFilter,
  expanded: string[],
): ViewResult<Q> {
  const open = new Set(expanded)
  let unknown = 0
  const out: ViewRow<Q>[] = []

  const push = (node: TaxNode | null, code: string, name: string, quote: Q | null, depth: number): void => {
    const canExpand = level === 1 || level === 2
      ? (node ? node.rank < MAX_DEPTH && childrenOf(tree, node.code).length > 0 : false)
      : false
    const isOpen = canExpand && open.has(code)
    out.push({
      code,
      name,
      rank: node?.rank ?? null,
      stockCount: node?.stockCount ?? null,
      quote,
      depth,
      expandable: canExpand,
      expanded: isOpen,
    })
    if (!isOpen || !node) return
    for (const child of childrenOf(tree, node.code)) {
      // 子级可能同时出现在榜单里（同一行数据还给一份行情），按 code 找回来
      const hit = feed.find(r => r.code === child.code) ?? null
      push(tree.byCode.get(child.code) ?? null, child.code, child.name, hit, depth + 1)
    }
  }

  for (const r of feed) {
    const node = tree.byCode.get(r.code) ?? null
    if (!node) unknown += 1
    if (level !== 0 && node?.rank !== level) continue
    push(node, r.code, node?.name ?? (r as unknown as {name?: string}).name ?? r.code, r, 0)
  }
  return {rows: out, unknown}
}

/** board.children 的返回：与 Go `GetBoardTaxonomy` 同语义——'' 给一级；未知 code 回 known=false。 */
export type ChildrenResult =
  | {known: true; code: string; node: PackedNode | null; children: PackedNode[]}
  | {known: false; code: string; error: 'not_found'}

export interface PackedNode {
  code: string
  name: string
  rank: number
  stock_count: number | null
}

export function childrenResult(tree: TaxTree, code: string): ChildrenResult {
  const c = String(code ?? '').trim().toUpperCase()
  const pack = (n: TaxNode): PackedNode => ({code: n.code, name: n.name, rank: n.rank, stock_count: n.stockCount})
  if (!c) {
    return {known: true, code: '', node: null, children: childrenOf(tree, '').map(pack)}
  }
  const node = tree.byCode.get(c)
  if (!node) return {known: false, code: c, error: 'not_found'}
  return {known: true, code: c, node: pack(node), children: childrenOf(tree, c).map(pack)}
}
