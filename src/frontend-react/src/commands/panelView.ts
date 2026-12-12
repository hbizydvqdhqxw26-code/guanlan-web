import {z} from 'zod'
import {activeLayout, app} from '../core/appState'
import {defineCommand} from '../core/commands'
import {maximize, openMaximized, requestCloseMaximized} from '../core/maximize'
import {findPanel} from '../core/stage'
import {enqueuePoint, pointQueue} from '../core/uiState'
import {getPanelDef} from '../core/panels'

// 放大 / 返回（WB-AGENT-COMMAND-CEILING-FE，R-WB-144/145 补缺第 1 条）：
// 按钮原先直接写 core/maximize.ts 的 store，命令表里没有这两条——模型做不到用户点得到的动作。
// 只改这一次的看法：不进布局存档、不进撤销栈（与 panel.select、canvas.setLibrary 同一档）。
//
// 按钮点的时候能量到格子的入场矩形，命令调用没有它：放大直接出现、不做放大动画（缩回照常）。
// 返回走与按钮同一个 requestCloseMaximized()，动画与焦点归还都还是原来那一份。

defineCommand({
  id: 'panel.point',
  title: '指一下某个容器（《AI展台》FR-01「指而不挪」）：目标闪一圈并显示注文约 2 秒，不滚动、不重排、不进撤销；'
    + '连续指多处时逐个点亮。目标不在视野里时只在画布边缘放一个可点的小标，用户点了才滚过去。'
    + '画布与 AI 展台里的容器都能指',
  params: z.object({
    panelId: z.string().min(1).describe('要指出的容器 id（ui.getState 的 panels[].id，或展台里的 st_ 容器）'),
    note: z.string().max(120).optional().describe('注文，显示在容器底部约 2 秒'),
  }),
  risk: 'read',
  view: true,
  log: false,
  describe({panelId, note}: {panelId: string; note?: string}) {
    const p = findPanel(panelId)
    const label = getPanelDef(p?.type)?.title ?? p?.type ?? panelId
    return `指向「${label}」` + (note ? `：${note}` : '')
  },
  changed: () => true,
  run({panelId, note}) {
    if (!findPanel(panelId)) throw new Error(`没有容器 ${panelId}`)
    enqueuePoint(panelId, note)
    return {panelId, note: note ?? null, queued: pointQueue.get().length}
  },
})

defineCommand({
  id: 'panel.maximize',
  title: '把一个容器放大到整窗（Esc 或 panel.restore 返回；只改这一次的看法，不进存档、不占撤销栈）',
  params: z.object({
    panelId: z.string().min(1).describe('要放大的容器 id；必须在当前布局里'),
  }),
  risk: 'read',
  view: true,
  log: false,
  notice: true,
  describe({panelId}: {panelId: string}) {
    const p = app.get().panels[panelId]
    const type = p?.type ?? ''
    return `把容器「${type || panelId}」放大到整窗`
  },
  changed(_p: unknown, r: {prev: string | null; panelId: string}) { return r.prev !== r.panelId },
  run({panelId}) {
    const s = app.get()
    const p = s.panels[panelId]
    if (!p) throw new Error(`没有容器 ${panelId}`)
    const layout = activeLayout(s)
    if (!layout.items.some(it => it.i === panelId)) {
      throw new Error(`容器 ${panelId} 不在当前布局「${layout.title}」里，先切到它所在的布局`)
    }
    const prev = maximize.get().panelId
    openMaximized(panelId, null, null)
    return {prev, panelId}
  },
})

defineCommand({
  id: 'panel.restore',
  title: '把放大的容器缩回画布（本来没有放大时什么也不做）',
  params: z.object({}),
  risk: 'read',
  view: true,
  log: false,
  describe: () => '把放大的容器缩回画布',
  changed(_p: unknown, r: {prev: string | null}) { return r.prev != null },
  run() {
    const prev = maximize.get().panelId
    if (prev) requestCloseMaximized()
    return {prev}
  },
})
