import {z} from 'zod'
import {app} from '../core/appState'
import {defineCommand} from '../core/commands'


defineCommand({
  id: 'layout.switch',
  title: '切换画布布局（顶栏页签），并回到看盘画布',
  params: z.object({layout: z.string().describe('布局 id：live 盘中、review 复盘、short 短线')}),
  view: true,
  // 纯界面动作默认不进操作页（R-WB-023）；切布局会换整个看板，留一条中文记录，但不占撤销栈
  log: true,
  risk: 'edit',
  run({layout}) {
    const s = app.get()
    if (!s.layouts.some(l => l.id === layout)) throw new Error(`没有布局 ${layout}`)
    const prev = {layout: s.activeLayout, page: s.page}
    app.set(x => ({...x, activeLayout: layout, page: 'board'}))
    return prev
  },
  describe({layout}) {
    const l = app.get().layouts.find(x => x.id === layout)
    return `切换到布局「${l?.title ?? layout}」`
  },
  // 已经在看这套布局、又在看盘页：什么都没变，不记（run 返回的是改之前的 {layout, page}）
  changed({layout}, r: {layout: string; page: string}) {
    return !(r.layout === layout && r.page === 'board')
  },
  undo(prev) { app.set(s => ({...s, activeLayout: prev.layout, page: prev.page})) },
})
