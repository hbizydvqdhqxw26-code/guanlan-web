// panel.setSymbol 重建容器时保留 params 等原有字段。
// 旧实现用 `{id, type, link, symbol}` 重建整个容器对象：模型对自选容器执行 panel.setSymbol，
// 容器里的 `params.groupId` 会一起被清掉，用户看到分组跳回默认——与 panel.setParams 是同一类
// 数据丢失（WB-PORT-03 卡外）。纯函数、无依赖，便于用 node --experimental-strip-types 直接跑单测。

export interface PanelSymbolRef {
  code: string
  name?: string
}

/** 与 core/appState.PanelInstance 结构相容的最小形状；不 import 核心模块，保持可单测。 */
export interface PanelLike {
  id: string
  type: string | null
  params?: Record<string, unknown>
  link?: string
  symbol?: PanelSymbolRef
}

/** 返回新对象，不修改 p。
 *  - code 非空：固定到该标的并退出联动组（link='none'），params 与其余字段原样保留；
 *  - code 为 null：恢复跟随联动组 1，同时清掉残留的固定标的（原实现也不保留 symbol；
 *    panelSymbol 虽在联动时忽略它，但留在存档里会在切回「不联动」时冒出来）。 */
export function panelWithSymbol<T extends PanelLike>(p: T, code: string | null, name?: string): T {
  if (code) return {...p, link: 'none', symbol: {code, name}} as T
  const {symbol: _dropped, ...rest} = p
  return {...rest, link: '1'} as T
}
