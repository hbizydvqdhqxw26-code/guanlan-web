// 布局页签右缘删除 X 的「可点条件」（R-WB-120 / 卡 WB-TABS-X-DBLCLICK-FE）：
// 双击页签改成重命名，但 X 只在**选中**页签上出现——第一击把页签选中的同时 X 冒出来，
// 第二击落在同一处就会打中 X、弹删除确认，页签的 dblclick 永远收不到第二下。
//
// 办法：X 的可点与否只看**指针位置怎么变**，不看时间（不用 setTimeout 猜「是不是双击」）：
//   · 指针从 X 带外面**移进**来 → 允许点 X（用户是奔着 X 去的）；
//   · 在带里按下 → 立刻收起，并把「已在带内」记成当时的真实位置 →
//     按下之后在带内的小抖动不算「进入」，第二击仍落到页签上，dblclick 照常触发；
//   · 离开页签范围或移出带外 → 收起。
// 纯函数、不 import React/DOM，`node --experimental-strip-types` 可直接单测（tabX.test.mjs）。

/** X 的命中带宽度：X 实测 bbox 宽 18px + 右距 3px（`right-[3px]`），选中页签右侧预留 22px。 */
export const X_BAND_PX = 21

/** 状态机的「接近余量」：命中带左侧再多留 8px。只用于 pointermove 的「还在带里吗」判定，
 *  不改变 X 自己的命中。原因：选中页签会让带子整体右移，真实鼠标从 105 移到 107 必然经过 106，
 *  按命中带算 106 已经「离开」、107 又「移进来」——中间那一个像素不该算一次离开。 */
export const X_APPROACH_PX = 8

export interface ArmState {
  /** 当前 X 是否可点（可点 = 鼠标真从带外移进来过，且之后没按下过） */
  armed: boolean
  /** 上一次判定时指针是否已在 X 带内；用来区分「移进来」和「本来就在里面」 */
  inBand: boolean
}

export const IDLE_ARM: ArmState = {armed: false, inBand: false}

/** 指针横坐标是否落在页签右缘的 X 带里（左闭右闭）。 */
export function inXBand(clientX: number, right: number, band = X_BAND_PX): boolean {
  return clientX >= right - band && clientX <= right
}

/** pointermove 用的「接近带」：命中带再往左留 `slack` 像素（见 X_APPROACH_PX）。
 *  按下仍按命中带判——否则在页签靠右的位置按下会被记成「已在带内」，
 *  之后想点 X 得先离开整条页签。 */
export function inApproachBand(clientX: number, right: number, band = X_BAND_PX, slack = X_APPROACH_PX): boolean {
  return clientX >= right - band - slack && clientX <= right
}

export type ArmEvent = 'move' | 'down' | 'leave'

/** 状态推进：只依赖「这次事件指针在不在带里」，不依赖时间间隔。
 *  - move：带外 → 带内 = 允许点；带内 → 带内（双击之间的手抖）状态不变；出带 = 收起。
 *  - down：一律收起，并把 inBand 记成**当前真实位置**（按下之后在带内的抖动不算「进入」，
 *    必须真的移出去再移进来才重新允许）。**落在 X 自己的按下不喂这个事件**——收了会让
 *    pointer-events 在 mouseup 前变掉，click 落到别处，判据 2 的「单点 X 删除」就断了。
 *  - leave：离开页签范围，回到初始态。 */
export function nextArm(state: ArmState, event: ArmEvent, inBand: boolean): ArmState {
  if (event === 'leave') return IDLE_ARM
  if (event === 'down') return {armed: false, inBand}
  // move
  if (!inBand) return {armed: false, inBand: false}
  return {armed: state.inBand ? state.armed : true, inBand: true}
}

/** 这一击会不会打在 X 上（不可点时事件穿透到页签，由页签接双击）。 */
export function xHittable(state: ArmState): boolean {
  return state.armed
}

/** X 上的一次 click 该做什么。**双击的第二击（detail>1）不删**——按浏览器自己的双击语义，
 *  这一击属于双击手势，交给页签的 dblclick 走重命名；单击（detail===1）且此刻 X 可点才弹删除。
 *  这一条与指针带判定互为兜底：带子几何怎么变都不会让一次双击变成删除。 */
export function xClickAction(detail: number, state: ArmState): 'delete' | 'pass' {
  return detail > 1 || !xHittable(state) ? 'pass' : 'delete'
}

/** 换页签（active 变化）后的状态。X 是新出现的那一个，先一律不可点；但**不能忘掉
 *  「指针本来就在带内」**：选中页签的那一下按下已经把 X 收起了，真实双击两击之间常有
 *  1~4px 手抖，若把 inBand 重置成 false，这次手抖会被当成「从带外移进来」重新武装 X，
 *  第二击就弹删除确认（WB-TABS-X 第 2 轮复现）。
 *
 *  inBand 有两条来源，任一成立就算「在带内」：
 *    · 换页签前就已经是 true（按下时指针在带内）——**必须保留**。首个页签被选中后右缘外扩，
 *      带子整体右移；若按新几何重算，旧落点会落到新带左侧变成 false，随后的 2~3px 抖动
 *      一跨进新带就被判成「从外移进来」——这正是第 2 轮的窄边界缺陷。
 *    · 按新选中页签的右缘与当前指针横坐标重算（几何变了、带子挪到指针底下时也要算在带内）。
 *  指针不在页签范围里（拿不到位置、量不到右缘）时只能看前一条。
 *  之后要真的移出带外（pointermove 判 not inXBand）再移回来才重新放行——那是另一次点击意图。
 *  @param prev     换页签之前的状态（按下时记下的 armed/inBand）
 *  @param pointerX 指针最后所在的横坐标（clientX），未知/已离开传 null
 *  @param right    新选中页签的右缘（getBoundingClientRect().right），量不到传 null */
export function rearmOnSwitch(prev: ArmState, pointerX: number | null, right: number | null): ArmState {
  const computed = pointerX != null && right != null && inXBand(pointerX, right)
  return {armed: false, inBand: prev.inBand || computed}
}
