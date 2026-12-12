// panel.setParams 的参数合并：按浅合并落盘，显式传 null 删这个键。
// 动机（WB-PORT-02 卡外）：命令调用方只传 {groupId:3} 时，
// 不能把同一容器里的 symbol 等别的键一起抹掉——用户会看到面板莫名跳回默认标的。
// 纯函数、无依赖，便于用 node --experimental-strip-types 直接跑单测（命令模块自己用的是无扩展名
// 相对导入，Node 解析不到 core/appState，所以单测落在纯函数上）。

export type PanelParams = Record<string, unknown>

/** 返回合并后的新对象；不修改 prev。值为 null 的键被删除。
 *  zod 的 record 已经会丢掉 `__proto__` 键，但本函数是导出的：直接调用时赋值 `__proto__`
 *  会改掉返回对象的原型，这里显式跳过（只有这一个键有这个问题）。 */
export function mergePanelParams(prev: PanelParams | undefined | null, patch: PanelParams): PanelParams {
  const next: PanelParams = {...(prev ?? {})}
  for (const [key, value] of Object.entries(patch)) {
    if (key === '__proto__') continue
    if (value === null) delete next[key]
    else next[key] = value
  }
  return next
}
