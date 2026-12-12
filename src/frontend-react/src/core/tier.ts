import {useLayoutEffect, useState, type RefObject} from 'react'

// 容器缩容的统一口径（规范 v2.1 §7.2，R-WB-070）：
// 组件按优先级声明「内容块清单」，这里按当前内容盒逐块判定这次用哪种形态。
// 每个块可以声明若干**变体**（缩小 / 换排版），顺序即优先；变体和首选一样都要给出
// 可算的最小尺寸。全都不行才退摘要或整块不画——没有「裁一半」这一档，也不用滚动条兜。
// 判定是纯函数（Node 可直接单测），由调用方提供当前内容盒尺寸。
// 三个档名（宽/中/窄）只是给人读的标签与截图命名，实现不按写死的档阈值分支。

/** 行式块：高度 = headH + 行数 × rowH，行数只在 [minRows, maxRows] 内增减。 */
export interface BlockRows {
  /** 块头固定开销：标题、列头、内边距，以及数据里必然出现的一条分隔行等 */
  headH: number
  rowH: number
  /** 少于这个行数就整块不画（不显示半行、不只剩表头） */
  minRows: number
  maxRows: number
}

/** 退让形态：缩小（同一排法、字号/间距/行高降一档，如核心数 20→16、分布行 18→16）
 *  或换排版（换一种排法，如一行拆两行、四列改三列）。行式块可只换行高不换行数。 */
export interface BlockVariant {
  /** 形态名，组件按它决定怎么画（'compact' / 'wrapped' / 'narrow' …），不自造档名 */
  id: string
  minW: number
  /** 非行式形态的最小高度 */
  minH?: number
  /** 这个形态自己的行参数；不写就沿用块的首选行参数 */
  rows?: BlockRows
}

/** 一个内容块。最小可用尺寸要能算出来：行式块由 headH + minRows × rowH 得出，
 *  其它块直接给 minH（行高 + 内边距、条高 + 间距这类），不写拍的魔数。 */
export interface BlockSpec {
  id: string
  /** 首选形态的最小可用宽度（px）：窄于它这块放不下首选 */
  minW: number
  /** 非行式块的最小高度；行式块不用填，由 rows 算出 */
  minH?: number
  rows?: BlockRows
  /** 首选放不下时依次尝试的退让形态：先「缩小」再「换排版」，放不下的跳过 */
  variants?: readonly BlockVariant[]
  /** 变体也放不下时退成的摘要（如「近十日 · 共 9 日」一行）；不给 = 整块省略 */
  summary?: {minW: number; minH: number}
}

export type BlockMode = 'full' | 'summary' | 'omit'

export interface BlockFit {
  id: string
  mode: BlockMode
  /** full 时用的形态：null = 首选形态；否则是 BlockSpec.variants 里的 id */
  variant: string | null
  /** 分到的高度（px）：omit 为 0；行式块含分到的行 */
  h: number
  /** 行式块 full 模式下的行数；其它为 0 */
  rows: number
}

export interface FitResult {
  /** 按声明顺序逐块判定 */
  blocks: BlockFit[]
  /** 所有纳入块占用的高度 */
  usedH: number
  /** 余高（内容靠上，余高留底部） */
  spareH: number
  mode(id: string): BlockMode
  /** 这次用的形态：null = 首选；摘要 / 省略也返回 null */
  variant(id: string): string | null
  height(id: string): number
  rows(id: string): number
}

function rowsMinH(rows: BlockRows): number {
  return rows.headH + rows.minRows * rows.rowH
}

/** 块首选形态的最小可用高度。 */
export function blockMinH(b: BlockSpec): number {
  return b.rows ? rowsMinH(b.rows) : Math.max(0, b.minH ?? 0)
}

/** 某个变体的最小可用高度；变体没写行参数时沿用块的首选行参数。 */
export function variantMinH(v: BlockVariant, baseRows?: BlockRows): number {
  const rows = v.rows ?? baseRows
  return rows ? rowsMinH(rows) : Math.max(0, v.minH ?? 0)
}

/** 在给定宽度下，这个块**还能不能出现**、最矮能到多少：宽度不够的形态不计。
 *  一种形态都放不下就返回 0（这块在这个宽度下不存在）。 */
export function minHAtWidth(b: BlockSpec, w: number): number {
  const hs = [
    ...(w >= b.minW ? [blockMinH(b)] : []),
    ...(b.variants ?? []).filter(v => w >= v.minW).map(v => variantMinH(v, b.rows)),
  ]
  return hs.length ? Math.min(...hs) : 0
}

/** 这次形态下的行参数：变体没写就沿用块的首选行参数。 */
export function rowsOf(b: BlockSpec, variantId: string | null): BlockRows | undefined {
  if (!variantId) return b.rows
  return b.variants?.find(v => v.id === variantId)?.rows ?? b.rows
}

/**
 * 按内容盒（w × h）逐块判定。顺序即优先级：
 * 首选 → 变体（缩小 / 换排版，按声明顺序）→ 摘要 → 整块省略，后面的块继续用剩下的高度。
 * 全部判定完以后，余高按优先级补给可增行的块（只在 maxRows 以内）。
 */
export function fitBlocks(blocks: readonly BlockSpec[], box: {w: number; h: number}): FitResult {
  const w = Number.isFinite(box.w) ? Math.max(0, Math.floor(box.w)) : 0
  const h = Number.isFinite(box.h) ? Math.max(0, Math.floor(box.h)) : 0
  const out: BlockFit[] = []
  let avail = h

  for (const b of blocks) {
    const baseH = blockMinH(b)
    if (w >= b.minW && avail >= baseH) {
      out.push({id: b.id, mode: 'full', variant: null, h: baseH, rows: b.rows?.minRows ?? 0})
      avail -= baseH
      continue
    }
    const hit = (b.variants ?? []).find(v => w >= v.minW && avail >= variantMinH(v, b.rows))
    if (hit) {
      const vh = variantMinH(hit, b.rows)
      out.push({id: b.id, mode: 'full', variant: hit.id, h: vh, rows: rowsOf(b, hit.id)?.minRows ?? 0})
      avail -= vh
    } else if (b.summary && w >= b.summary.minW && avail >= b.summary.minH) {
      out.push({id: b.id, mode: 'summary', variant: null, h: b.summary.minH, rows: 0})
      avail -= b.summary.minH
    } else {
      out.push({id: b.id, mode: 'omit', variant: null, h: 0, rows: 0})
    }
  }

  for (const b of blocks) {
    const f = out.find(x => x.id === b.id)
    if (!f || f.mode !== 'full') continue
    const rows = rowsOf(b, f.variant)
    if (!rows) continue
    const extra = Math.min(rows.maxRows - f.rows, Math.floor(avail / rows.rowH))
    if (extra > 0) {
      f.rows += extra
      f.h += extra * rows.rowH
      avail -= extra * rows.rowH
    }
  }

  const usedH = out.reduce((s, x) => s + x.h, 0)
  const find = (id: string) => out.find(x => x.id === id)
  return {
    blocks: out,
    usedH,
    spareH: Math.max(0, h - usedH),
    mode: id => find(id)?.mode ?? 'omit',
    variant: id => find(id)?.variant ?? null,
    height: id => find(id)?.h ?? 0,
    rows: id => find(id)?.rows ?? 0,
  }
}

/** 量元素的内容盒（首帧同步量一次，之后由 ResizeObserver 实时更新）。 */
export function usePanelBox<T extends HTMLElement>(ref: RefObject<T | null>): {w: number; h: number} {
  const [box, setBox] = useState({w: 0, h: 0})
  // 被量元素可能是条件渲染才挂上的（表格要等数据：首帧是 loading、ref 还是 null）。
  // 把 ref 里的元素记进 state，观察器只依赖「元素换了没有」这一个值：
  //   · 每次提交后看一眼 ref，元素变了才 setEl（同一个元素不触发任何状态更新，也不会重建观察器）；
  //   · 元素晚一帧挂上时 setEl 会再来一次提交，观察器这时才建起来——只依赖 [ref] 的话它永远建不起来，
  //     宽高停在 0，按宽度做的降级会一直停在最窄档。
  const [el, setEl] = useState<T | null>(null)
  useLayoutEffect(() => {
    if (ref.current !== el) setEl(ref.current)
  })
  useLayoutEffect(() => {
    if (!el) return
    const update = (w: number, h: number) => {
      // 取整用 floor：宽/高差半像素时按「放不下」算，宁可早一块降级，也不让最后一行被切
      const next = {w: Math.max(0, Math.floor(w)), h: Math.max(0, Math.floor(h))}
      setBox(s => (s.w === next.w && s.h === next.h ? s : next))
    }
    update(el.clientWidth, el.clientHeight)
    const ro = new ResizeObserver(([e]) => update(e.contentRect.width, e.contentRect.height))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return box
}
