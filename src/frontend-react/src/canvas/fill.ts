import {activeLayout, app} from '../core/appState'
import {execute} from '../core/commands'
import {firstBlank} from '../core/library'
import {canEditLayout} from '../core/mode'
import {showToast} from '../core/toast'

// 往画布上放东西的公共入口（卡 1，照复盘版 Workbench.vue:71-155）。
// 加容器只调 canvas.addPanel（只建空白容器）；放组件只调 panel.fill。
// 失败提示由命令自己出（两条命令都声明了 notice），这里不重复弹。

/** 建一个空白容器；成功返回新容器 id，失败返回 null（屏幕上已有提示条）。
 *  带了 type 就按组件缺省尺寸建（canvas.addPanel 的 type 档，同一事务里填好）。 */
export async function addBlank(type?: string): Promise<string | null> {
  const r = await execute<{panelId: string}>('canvas.addPanel', type ? {type} : {})
  return r.ok ? r.result.panelId : null
}

/** 把一个已有容器填成某类组件（拖到非空白容器上就是替换）。 */
export async function fillInto(panelId: string, type: string): Promise<boolean> {
  const r = await execute('panel.fill', {panelId, type})
  return r.ok
}

/** 组件库点选（复盘版 clickAdd）：先填数组里第一个空白容器；没有空白就新建一个（按该组件的
 *  缺省尺寸，接在内容最低处、由库的纵向压紧落位）再填进去。
 *  新建只在编辑态允许（开发期 canEditLayout() 恒真）；看盘态没有空白容器就提示先编辑。 */
export async function fillFromLibrary(type: string): Promise<boolean> {
  const s = app.get()
  const blank = firstBlank(activeLayout(s), s.panels)
  if (blank) return fillInto(blank.i, type)
  if (!canEditLayout()) {
    showToast('先点「编辑布局」添加容器，再把组件放进去', {tone: 'warn'})
    return false
  }
  return (await addBlank(type)) !== null
}

/** 拖到画布空处（复盘版 onCanvasDrop）：按组件缺省尺寸新建一个容器并填进去。
 *  落点不按光标算（R-WB-212）：接在内容最低处，由库的纵向压紧落位。 */
export async function dropOnCanvas(type: string): Promise<boolean> {
  return (await addBlank(type)) !== null
}
