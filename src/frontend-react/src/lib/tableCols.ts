/** 表格列预算（前端视图层规范 §4.1，WB-TABLE-MAIN-COL / R-WB-196）：面板只声明列的语义，阈值由这里算，不再手写 @min-[Npx] 累计和。
 *
 *  恒等式：某列出现的阈值 = 主列底线 + 常驻列最小宽 + Σ(keep ≤ 该列 keep 的列的最小可读宽)。
 *  声明了 min（最小可读宽）的列是可压缩列：空间不足时先按优先级压窄到 min，压到底仍不够才整列收起；
 *  没声明 min 的列不可压缩（min = width），阈值与显隐行为和加压缩之前逐字一致。
 *
 *  为什么阈值用最小可读宽算：要保证「压到底才让位」——只要各列的最小可读宽还放得下，这一列就还在，
 *  只是变窄；整列消失只发生在连最小宽都放不下时，右边的列不会因为某一列突然消失而整体跳位（R-WB-196）。
 *
 *  为什么算而不是手写：断点写死后再加一列（例如基金排行的「操作」104px），预算就静默对不上——
 *  龙虎榜 376 宽时名称只剩 70（扣内距 52）、基金排行 196 宽时名称只剩 14，都是这么来的。
 */

/** `.tbl td` 的左右内距合计（14 + 4）：列宽是 border-box，主列的 64 是内容宽，所以预算按 82 计。 */
export const CELL_PAD_X = 18
/** 主列内容最小宽（规范 §4 第 1 条）。 */
export const MAIN_MIN_CONTENT = 64
/** 主列在列预算里的宽度（border-box）。 */
export const MAIN_MIN_BOX = MAIN_MIN_CONTENT + CELL_PAD_X
/** 纯证券名称主列底线（border-box）：4 个汉字（~56px）+ 内距 18px + 留白余量 = 96px，保证 4 字股票名完整显示。 */
export const STOCK_NAME_MIN_BOX = 96
/** 带跨源徽章（★ 自选 + 榜/板标）的证券名称主列底线（border-box）：4 个汉字 + 徽章与间距 + 内距 18px = 124px。 */
export const STOCK_NAME_BADGED_MIN_BOX = 124

export interface TableColSpec {
  key: string
  /** 固定列宽（px，border-box，与 Tailwind w-[Npx] 同义），也是这一列的期望宽；主列不填 */
  width?: number
  /** 最小可读宽（px，border-box）：声明了它就是可压缩列，空间不足先压到它、压到底才收列；
   *  省略 = 不可压缩（min = width）。主列不填（主列的底线是 mainMin）。 */
  min?: number
  /** 主列：恰好一列，吃剩余宽度，内容宽不小于 MAIN_MIN_CONTENT */
  main?: boolean
  /** 常驻列：不参与收列，从最窄一档起就在（操作列这类）；声明 min 时同样可压窄 */
  always?: boolean
  /** 收列优先级：数值**小的先保**（keep 1 最晚被收，数字越大越先让位）；不填 = 常驻或主列 */
  keep?: number
}

export interface TableColPlan {
  /** 最窄可用宽度：主列底线 + 常驻列最小宽；比这再窄就只能横滑 */
  minWidth: number
  /** 主列底线（border-box，px）：这一档表格最少要留这么多给主列 */
  mainMin: number
  /** 该列能出现的最小容器宽（按最小可读宽算）；主列/常驻列返回 null（永不收起） */
  threshold(key: string): number | null
  /** 该列的期望宽（声明 width）；主列返回 null（吃剩余宽度） */
  widthOf(key: string): number | null
  /** 该列在这一档容器宽下的实际宽：可见列按优先级压过、不低于 min；主列返回 null。
   *  不传 width 时返回期望宽（等同 widthOf，供不做压缩的视图沿用）。 */
  widthAt(key: string, width?: number): number | null
  /** 当前宽度下留哪些列。视图按它整列增删，不靠 Tailwind 的 @container 变体：
   *  阈值是运行时算的，扫描器看不到拼出来的类名，CSS 不会生成（实测断点会静默失效）。 */
  visibleAt(width: number): Set<string>
  /** 主列在这一档实际分到的宽（border-box，px）：容器宽 − 可见固定列实际宽合计，不小于 mainMin。
   *  表格按 table-layout:fixed 自己分配剩余宽度时可以不传；要给主列写行内宽度的视图用它。 */
  mainWidthAt(width: number): number
  /** 一次算完这一档：可见列、每列实际宽、主列宽。逐列调 widthAt 结果相同，只是多算几遍。 */
  widthsAt(width: number): TableColWidths
}

export interface TableColWidths {
  visible: Set<string>
  /** 可见固定列这一档的实际宽（border-box，px），已按优先级压过 */
  width: Map<string, number>
  /** 主列这一档分到的宽 */
  mainWidth: number
}

export interface PlanOptions {
  /** 主列底线（border-box，px）；默认 MAIN_MIN_BOX（内容 64 + 内距 18）。
   *  窄面板另有可读尺寸的（4 个汉字 + 内距）在声明处给这个值，不把 64 写死回面板里。 */
  mainMin?: number
}

function check(specs: readonly TableColSpec[]): void {
  const mains = specs.filter(s => s.main)
  if (mains.length !== 1) throw new Error(`列预算：主列必须恰好一列，现在是 ${mains.length} 列`)
  const seen = new Set<string>()
  for (const s of specs) {
    if (seen.has(s.key)) throw new Error(`列预算：列键重复 ${s.key}`)
    seen.add(s.key)
    if (s.main && (s.width != null || s.min != null || s.always || s.keep != null)) throw new Error(`列预算：主列 ${s.key} 不该再声明宽度/最小宽/常驻/优先级`)
    if (!s.main && !(typeof s.width === 'number' && s.width > 0)) throw new Error(`列预算：列 ${s.key} 必须给固定宽度`)
    if (s.min != null) {
      if (!(typeof s.min === 'number' && Number.isFinite(s.min) && s.min > 0)) throw new Error(`列预算：列 ${s.key} 的最小可读宽必须是正数，现在是 ${s.min}`)
      if (s.min > s.width!) throw new Error(`列预算：列 ${s.key} 的最小可读宽 ${s.min} 不能大于声明宽 ${s.width}`)
    }
    if (s.always && s.keep != null) throw new Error(`列预算：列 ${s.key} 不能既是常驻又带收起优先级`)
    if (!s.main && !s.always && !(typeof s.keep === 'number' && s.keep > 0)) throw new Error(`列预算：列 ${s.key} 要么常驻、要么给正整数的 keep`)
  }
}

/** 按声明算阈值；同一个表只算一次（导出常量），视图按 key 取类。 */
export function planColumns(specs: readonly TableColSpec[], opts: PlanOptions = {}): TableColPlan {
  check(specs)
  const mainMin = opts.mainMin ?? MAIN_MIN_BOX
  if (!(typeof mainMin === 'number' && Number.isFinite(mainMin) && mainMin > 0)) throw new Error(`列预算：mainMin 必须是正数，现在是 ${mainMin}`)
  const fixed = specs.filter(s => !s.main)
  const order = new Map(specs.map((s, i) => [s.key, i]))
  /** 这一列的最小可读宽：没声明 min 就是声明宽（不可压缩）。 */
  const minOf = (s: TableColSpec): number => s.min ?? s.width!
  const alwaysCols = fixed.filter(s => s.always)
  const floor = mainMin + alwaysCols.reduce((sum, s) => sum + minOf(s), 0)
  const byKey = new Map(specs.map(s => [s.key, s]))

  const thresholdOf = (s: TableColSpec): number | null => {
    if (s.main || s.always) return null
    let sum = floor
    for (const o of fixed) {
      if (o.always || o.keep == null) continue
      if (o.keep! <= s.keep!) sum += minOf(o)
    }
    return sum
  }

  const visibleOf = (width: number): Set<string> => {
    const out = new Set<string>()
    const w = Number.isFinite(width) ? width : 0
    for (const s of specs) {
      const t = thresholdOf(s)
      if (t == null || w >= t) out.add(s.key)
    }
    return out
  }

  const layoutAt = (width: number): TableColWidths => {
    const w = Number.isFinite(width) ? width : 0
    const visible = visibleOf(w)
    // 先让每个可见列拿最小可读宽；剩余空间再按优先级发回去（keep 小的先拿满，越重要的列越早恢复期望宽），
    // 发不完的都留给主列。相邻两档之间每列只会连续变宽/变窄；只有某列出现或消失的那一档，
    // 其余列会因为「多/少了一列」而按不超过该列最小可读宽的幅度移动一次——显隐本身是离散的，这一下无法消除，
    // 但到达该档时它们已经都压到最小可读宽，换列时的落差最小、且只发生在最边缘的那一列。
    const widths = new Map<string, number>()
    let used = 0
    for (const s of fixed) {
      if (!visible.has(s.key)) continue
      const m = minOf(s)
      widths.set(s.key, m)
      used += m
    }
    let extra = Math.max(0, w - mainMin - used)
    const expand = [
      ...alwaysCols,
      ...fixed.filter(s => !s.always).sort((a, b) => (a.keep! - b.keep!) || (order.get(a.key)! - order.get(b.key)!)),
    ]
    for (const s of expand) {
      if (extra <= 0) break
      if (!visible.has(s.key)) continue
      const room = s.width! - minOf(s)
      if (room <= 0) continue
      const give = Math.min(room, extra)
      widths.set(s.key, widths.get(s.key)! + give)
      used += give
      extra -= give
    }
    return {visible, width: widths, mainWidth: Math.max(mainMin, Math.floor(w - used))}
  }

  return {
    minWidth: floor,
    mainMin,
    threshold(key: string): number | null {
      const s = byKey.get(key)
      if (!s) throw new Error(`列预算：没有这一列 ${key}`)
      return thresholdOf(s)
    },
    widthOf(key: string): number | null {
      const s = byKey.get(key)
      if (!s) throw new Error(`列预算：没有这一列 ${key}`)
      return s.main ? null : s.width!
    },
    widthAt(key: string, width?: number): number | null {
      const s = byKey.get(key)
      if (!s) throw new Error(`列预算：没有这一列 ${key}`)
      if (s.main) return null
      if (width == null) return s.width!
      return layoutAt(width).width.get(key) ?? minOf(s)
    },
    visibleAt(width: number): Set<string> {
      return visibleOf(width)
    },
    mainWidthAt(width: number): number {
      return layoutAt(width).mainWidth
    },
    widthsAt(width: number): TableColWidths {
      return layoutAt(width)
    },
  }
}
