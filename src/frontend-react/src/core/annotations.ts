// 图上标注的结构与读取（《盘面指向与图上表达》FR-01～FR-04、§5）。
//
// 下沉到 core/ 的原因（WB-STAGE3 卡面第 1 条）：标注原本定义在 commands/chart.ts，
// 而 panels/dayk|minute 的快照与视图要读它，commands/chart.ts 又要读这两个面板的投影，
// 形成模块环（queue.txt:147）。这里只放「结构与读取」——命令、校验与写回仍在 commands/chart.ts，
// 依赖方向变成 commands → core ← panels，不再互指。
//
// 标注是面板状态：存 PanelInstance.params.annotations，随布局存档（画布上的容器）；
// 展台里的标注同理存展台面板实例的参数里（core/stage.ts 的独立一份）。

import type {PanelInstance} from './appState'

export type AnnotationBy = 'ai' | 'user'

interface AnnotationBase {
  id: string
  note?: string
  by: AnnotationBy
  /** 落笔时刻，YYYY-MM-DD HH:MM:SS（契约 C01） */
  at: string
  /** 落笔时的标的（契约 C02 归一）；换标的后不显示，换回来再显示 */
  code: string
  /** 落笔时的周期；分时用 'min'（分时没有 klt），日K 用 101/102/103 */
  klt: string
}

export type Annotation =
  | (AnnotationBase & {kind: 'range'; from: string; to: string})
  | (AnnotationBase & {kind: 'level'; price: number})
  | (AnnotationBase & {kind: 'segment'; from: {t: string; price: number}; to: {t: string; price: number}})

/** 同一容器最多留 20 条（规格 §6，自定）；超出时最早的先移除，结果里说明。 */
export const MAX_ANNOTATIONS = 20

/** 结构完整的标注：坏条目当没有（旧档、手改过的存档都不能把图弄崩）。 */
export function isAnnotation(v: unknown): v is Annotation {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  if (typeof o.id !== 'string' || typeof o.code !== 'string' || typeof o.klt !== 'string') return false
  if (o.kind === 'range') return typeof o.from === 'string' && typeof o.to === 'string'
  if (o.kind === 'level') return typeof o.price === 'number' && Number.isFinite(o.price)
  if (o.kind === 'segment') {
    const f = o.from as Record<string, unknown> | undefined
    const t = o.to as Record<string, unknown> | undefined
    return !!f && !!t && typeof f.t === 'string' && typeof t.t === 'string'
      && typeof f.price === 'number' && typeof t.price === 'number'
  }
  return false
}

/** 从容器参数里读标注：只认结构完整的条目，坏条目当没有。 */
export function annotationsOf(panel: PanelInstance | undefined | null): Annotation[] {
  const raw = panel?.params?.annotations
  if (!Array.isArray(raw)) return []
  return raw.filter(isAnnotation)
}

/** 这张图该画的标注：只留同标的、同周期的（规格 §5；换标的后旧标注仍在存档里，换回来再显示）。 */
export function annotationsFor(panel: PanelInstance, code: string | null | undefined, klt: string): Annotation[] {
  if (!code) return []
  return annotationsOf(panel).filter(a => a.code === code && a.klt === klt)
}

let seq = 0
/** 新标注 id（进程内唯一即可；落笔命令与展台共用这一处，别各出一套规则）。 */
export function newAnnotationId(): string {
  seq += 1
  return `an${Date.now().toString(36)}${seq.toString(36)}`
}
