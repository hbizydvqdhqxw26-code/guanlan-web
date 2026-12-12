import type {GridItem, LayoutDef, PanelInstance} from './appState'
import {listPanelDefs, type PanelDef, type PanelGroup} from './panels'

// 组件库与「往哪儿放」（卡 1，对齐复盘版 registry.js / Workbench.vue:121-155）：
// 纯函数，不碰 store、不调命令，UI 与读取侧共用。
// 复盘版：点选有空白容器就填**第一个**（数组顺序），没有就新建一格；拖到画布空处也是新建。

export const GROUP_ORDER: PanelGroup[] = ['大盘与资金', '板块与连板', '行情', '图表', '资讯', '研究与复盘', '其他']

/** 布局中心缩略图按组件大类着色（与组件库分组一一对应）。 */
export const GROUP_COLORS: Record<PanelGroup, string> = {
  大盘与资金: '#0e9aa7',
  板块与连板: '#e5484d',
  行情: '#3d74ff',
  图表: '#16a37a',
  资讯: '#c47f1c',
  研究与复盘: '#5b9cf6',
  其他: '#6b7684',
}

/** 按分组列出组件，空组不出现；组内按注册顺序（panels/index.ts 的 import 顺序）。 */
export function groupedDefs(): {group: PanelGroup; defs: PanelDef[]}[] {
  const all = listPanelDefs()
  return GROUP_ORDER.map(group => ({group, defs: all.filter(d => d.group === group)})).filter(g => g.defs.length > 0)
}

/** 库条目悬停那一行：取组件定义里现成的说明（卡 1：先用文字，不做预览图，也不用截图）。 */
export function defHint(d: PanelDef): string {
  return d.description
}

/** 组件库是否收起：只按存档里的开关（复盘版 libOpen，随存档）；没存过就是展开。 */
export function libraryCollapsed(layout: LayoutDef): boolean {
  return layout.library === 'closed'
}

/** 点选组件时填进哪一格（复盘版 clickAdd）：**数组里第一个**空白容器，不是光标所在或选中的那个。
 *  没有返回 null——调用方按复盘版新建一格。 */
export function firstBlank(layout: LayoutDef, panels: Record<string, PanelInstance>): GridItem | null {
  return layout.items.find(it => panels[it.i] && !panels[it.i].type) ?? null
}
