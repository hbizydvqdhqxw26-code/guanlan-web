// 容器的解读槽（《可视化组件规划》第五节、第七节）：每个容器都能挂一两句话的解读，
// 由容器框统一渲染在标题下方，所有组件都有，不是哪个组件专属。
// 谁写的由命令的调用来源决定（用户 / 模型），不让调用方自报；写下时依据的数据时点一并记下。
// 纯函数、无依赖：node --experimental-strip-types 可直接单测。

export type NoteAuthor = 'user' | 'ai'

export interface PanelNote {
  text: string
  by: NoteAuthor
  /** 写下时依据的数据时点（如模型读的那份数据包的 as_of）；不知道为 null */
  asOf: string | null
  /** 写下的时刻 YYYY-MM-DD HH:MM:SS */
  at: string
}

/** 解读的长度上限：解读是一两句话，长文进对话，不塞进容器头。 */
export const NOTE_MAX = 300

/** 规整一段解读：空白压成单个空格、去首尾；空串返回 null（= 清除）；超长截断并加省略号。 */
export function noteText(raw: string | null | undefined): string | null {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (!s) return null
  return s.length > NOTE_MAX ? s.slice(0, NOTE_MAX - 1) + '…' : s
}

export function makeNote(raw: string | null | undefined, by: NoteAuthor, asOf: string | null | undefined, at: string): PanelNote | null {
  const text = noteText(raw)
  if (!text) return null
  const a = String(asOf ?? '').trim()
  return {text, by, asOf: a || null, at}
}

/** 读档：形状不对就当没有解读（不让坏档把整个容器读坏）。 */
export function readNote(raw: unknown): PanelNote | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const o = raw as Record<string, unknown>
  const text = noteText(typeof o.text === 'string' ? o.text : null)
  if (!text) return undefined
  const by: NoteAuthor = o.by === 'ai' ? 'ai' : 'user'
  const asOf = typeof o.asOf === 'string' && o.asOf.trim() ? o.asOf.trim() : null
  const at = typeof o.at === 'string' ? o.at : ''
  return {text, by, asOf, at}
}

export function noteLabel(n: PanelNote): string {
  return n.by === 'ai' ? '模型解读' : '我的解读'
}

/** 悬停说明：全文 + 谁写的 + 依据时点 + 写下时刻。 */
export function noteTitle(n: PanelNote): string {
  const meta = [noteLabel(n), n.asOf ? `依据 ${n.asOf} 的数据` : '未记依据时点', n.at ? `写于 ${n.at}` : null].filter(Boolean).join(' · ')
  return `${n.text}\n${meta}`
}
