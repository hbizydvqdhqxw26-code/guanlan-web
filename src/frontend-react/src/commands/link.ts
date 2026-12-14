import {z} from 'zod'
import {panelSymbol, app, type LayoutDef, type LinkGroups, type SymbolRef} from '../core/appState'
import {defineCommand} from '../core/commands'
import {persistStageTemplateIfContext} from '../core/contextTemplates'
import {findPanel, isStagePanel, stage, updatePanel, updateStageLinks} from '../core/stage'
import {cleanSymbolName, knownSymbolName, rememberSymbolName} from '../core/symbolName'
import {normalizeCode} from '../lib/format'
import {bindRank, groupAfterSymbol, symbolChangeIsNoop} from './linkRules'

// 联动组（同花顺式）：同一组里的容器看同一只票/同一个板块；「无」= 该容器自己固定。
// 组和标的按布局保存，换布局就换一组标的；展台内容器走展台自己的独立联动组，绝不串扰主画布。

const linkId = z.enum(['1', '2', '3', '4', 'none'])

function patchLinks(layoutId: string, fn: (links: LinkGroups) => LinkGroups) {
  app.set(s => ({
    ...s,
    layouts: s.layouts.map(l => (l.id === layoutId ? {...l, links: fn(l.links)} : l)),
  }))
}

const layoutOf = (id: string): LayoutDef | undefined => app.get().layouts.find(l => l.id === id)

defineCommand({
  id: 'link.setSymbol',
  title: '让联动组（1–4）跟到某只证券；link 为 none 时改该容器自己的固定标的（须给 panelId）',
  params: z.object({
    link: linkId,
    rank: z.string().optional(),
    head: z.string().optional(),
    code: z.string().min(1),
    name: z.string().optional(),
    type: z.enum(['stock', 'sector']).optional(),
    panelId: z.string().optional().describe('发起容器 id；link 为 none 时必填，展台内调用用于路由到展台独立联动组'),
  }),
  risk: 'edit',
  describe({link, code, name}: {link: '1' | '2' | '3' | '4' | 'none'; code: string; name?: string}) {
    const who = name ?? normalizeCode(code)
    return link === 'none' ? `把容器固定到 ${who}` : `联动组 ${link} 切到 ${who}`
  },
  // 点同一只（自选/榜单行反复点）不记：组标的、板块、全局选中都没变才算没变（R-WB-023）
  changed(
    {link, code, name, type}: {link: '1' | '2' | '3' | '4' | 'none'; code: string; name?: string; type?: 'stock' | 'sector'},
    r: any,
  ) {
    const c = normalizeCode(code)
    const resolvedName = cleanSymbolName(name, c) ?? knownSymbolName(c)
    if (r.kind === 'stage') {
      const prev = r.prevLinks?.[link]?.symbol
      return !(prev?.code === c && prev?.name === resolvedName && (prev?.type ?? 'stock') === (type ?? 'stock'))
    }
    if (r.kind === 'stage-panel') {
      const p = r.prevPanel
      return !(p.link === 'none' && p.symbol?.code === c && p.symbol?.name === resolvedName && (p.symbol?.type ?? 'stock') === (type ?? 'stock'))
    }
    if (r.kind === 'panel') {
      const sel = r.prevSelection
      const selSame = sel?.code === c && sel?.name === resolvedName
      const p = r.prevPanel
      return !(p.link === 'none' && p.symbol?.code === c && p.symbol?.name === resolvedName && (p.symbol?.type ?? 'stock') === (type ?? 'stock') && selSame)
    }
    // 板块总是保留（见 linkRules），标的/板块/选中三者都没变才算没变
    return !symbolChangeIsNoop(r.prevLinks?.[link], {code: c, name: resolvedName, type}, r.prevSelection)
  },
  run({link, code, name, type, panelId, rank, head}) {
    const norm = normalizeCode(code)
    const explicit = cleanSymbolName(name, norm)
    if (explicit) rememberSymbolName(norm, explicit)
    const resolvedName = explicit ?? knownSymbolName(norm)
    const sym: SymbolRef = {code: norm, name: resolvedName, type: type ?? 'stock'}
    bindRank(sym, rank, head)
    // 展台容器走展台自己的独立联动组：不写 app.layouts、不改全局 selection
    if (panelId && isStagePanel(panelId)) {
      const st = stage.get()
      if (!st) throw new Error('没有打开的展台')
      if (link === 'none') {
        const p = st.panels[panelId]
        if (!p) throw new Error(`没有容器 ${panelId}`)
        updatePanel({...p, link: 'none', symbol: sym})
        persistStageTemplateIfContext(stage.get())
        return {kind: 'stage-panel' as const, panelId: p.id, prevPanel: p}
      }
      const prevLinks = updateStageLinks(links => ({...links, [link]: groupAfterSymbol(links[link], sym)}))
      if (!prevLinks) throw new Error('没有打开的展台')
      return {kind: 'stage' as const, prevLinks}
    }

    const s = app.get()
    const layout = layoutOf(s.activeLayout)
    if (!layout) throw new Error('没有当前布局')
    if (link === 'none') {
      const p = panelId ? s.panels[panelId] : undefined
      if (!p) throw new Error('link 为 none 时须给 panelId（要固定哪只容器）')
      const prevPanel = p
      const prevSelection = s.selection
      app.set(x => ({
        ...x,
        panels: {...x.panels, [p.id]: {...p, link: 'none', symbol: sym}},
        selection: sym,
      }))
      return {kind: 'panel' as const, panelId: p.id, prevPanel, prevSelection}
    }
    const prevLinks = layout.links
    const prevSelection = s.selection
    // 换标的只换标的：组板块原样保留（R-WB-124/125）——「什么动作改变板块」只有 link.setSector 一处，
    // 所以点自选/榜单/大盘温度/成分股行都不会再把成分股表清空。
    const next = groupAfterSymbol(layout.links[link], sym)
    patchLinks(layout.id, links => ({...links, [link]: next}))
    app.set(x => ({...x, selection: sym}))
    return {kind: 'group' as const, layoutId: layout.id, prevLinks, prevSelection}
  },
  undo(r) {
    if (r.kind === 'stage-panel') {
      updatePanel(r.prevPanel)
    } else if (r.kind === 'stage') {
      updateStageLinks(() => r.prevLinks)
    } else if (r.kind === 'panel') {
      app.set(s => ({...s, panels: {...s.panels, [r.panelId]: r.prevPanel}, selection: r.prevSelection}))
    } else {
      app.set(s => ({
        ...s,
        layouts: s.layouts.map(l => (l.id === r.layoutId ? {...l, links: r.prevLinks} : l)),
        selection: r.prevSelection,
      }))
    }
  },
})

defineCommand({
  id: 'link.setSector',
  title: '让联动组看某个板块（成分股切到该板块，同组日K/分时切到板块走势）；会占住该组标的',
  params: z.object({
    link: z.enum(['1', '2', '3', '4']),
    bk: z.string().min(1),
    name: z.string(),
    panelId: z.string().optional().describe('发起容器 id；展台内调用用于路由到展台独立联动组'),
  }),
  risk: 'edit',
  describe({link, name}: {link: '1' | '2' | '3' | '4'; name: string}) { return `联动组 ${link} 看板块「${name}」` },
  // 同一组再看同一个板块：不记（R-WB-023）
  changed({link, bk, name}: {link: '1' | '2' | '3' | '4'; bk: string; name: string}, r: any) {
    const prev = r.prevLinks?.[link]
    if (r.kind === 'stage') {
      return !(prev?.sector?.bk === bk && prev?.sector?.name === name && prev?.symbol?.code === bk)
    }
    const sel = r.prevSelection
    return !(prev?.sector?.bk === bk && prev?.sector?.name === name && prev?.symbol?.code === bk && sel?.code === bk && sel?.name === name)
  },
  run({link, bk, name, panelId}) {
    const sym: SymbolRef = {code: bk, name, type: 'sector'}
    if (panelId && isStagePanel(panelId)) {
      const prevLinks = updateStageLinks(links => ({...links, [link]: {symbol: sym, sector: {bk, name}}}))
      if (!prevLinks) throw new Error('没有打开的展台')
      return {kind: 'stage' as const, prevLinks}
    }
    const layout = layoutOf(app.get().activeLayout)
    if (!layout) throw new Error('没有当前布局')
    const prevLinks = layout.links
    const prevSelection = app.get().selection
    patchLinks(layout.id, links => ({...links, [link]: {symbol: sym, sector: {bk, name}}}))
    app.set(s => ({...s, selection: sym}))
    return {kind: 'layout' as const, layoutId: layout.id, prevLinks, prevSelection}
  },
  undo(r) {
    if (r.kind === 'stage') {
      updateStageLinks(() => r.prevLinks)
    } else {
      app.set(s => ({...s, layouts: s.layouts.map(l => (l.id === r.layoutId ? {...l, links: r.prevLinks} : l)), selection: r.prevSelection}))
    }
  },
})

defineCommand({
  id: 'panel.setLink',
  title: '把容器换到某个联动组；换成 none 时把当前看到的证券固定下来（不会跳变）',
  params: z.object({panelId: z.string(), link: linkId}),
  risk: 'edit',
  describe({link}: {link: '1' | '2' | '3' | '4' | 'none'}) { return link === 'none' ? '把容器改为固定不联动' : `把容器加入联动组 ${link}` },
  // 已经是这一组：不记（R-WB-023）
  changed({link}: {link: '1' | '2' | '3' | '4' | 'none'}, r: {prev: {link?: string}}) { return r.prev.link !== link },
  run({panelId, link}) {
    const s = app.get()
    const p = findPanel(panelId)
    if (!p) throw new Error(`没有容器 ${panelId}`)
    const showing = panelSymbol(p, s)
    const next = link === 'none'
      ? {...p, link, symbol: showing ?? undefined}
      : {...p, link, symbol: undefined}
    updatePanel(next)
    if (isStagePanel(panelId)) persistStageTemplateIfContext(stage.get())
    return {prev: p}
  },
  undo({prev}) {
    updatePanel(prev)
    if (isStagePanel(prev.id)) persistStageTemplateIfContext(stage.get())
  },
})

/** 界面上那条彩色圆点用：把组 id 翻成颜色。 */
export const LINK_COLORS: Record<string, string> = {
  '1': '#2f6feb',
  '2': '#d98411',
  '3': '#12805f',
  '4': '#8b5cd6',
  none: '#8b96a5',
}

export const linkColor = (link: string | undefined) => LINK_COLORS[link ?? 'none'] ?? LINK_COLORS.none
