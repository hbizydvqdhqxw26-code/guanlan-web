import {z} from 'zod'
import {abortEdit, abortLatestEdit, beginEdit, commitEdit, hasOpenEdit} from './edit'
import {isStagePanel, pushStageUndoOf, stage, type Stage} from './stage'
import {createStore} from './store'
import {showToast} from './toast'
import {pickUndo} from './undoGroup'
import {clock} from '../lib/format'

// 命令注册表（规范 v3 §2）。按钮与模型调用走同一个 execute()：同样校验、同样记录、同样撤销。
// 没注册成命令的动作，不允许直接写在按钮的点击处理里。

export type Risk = 'read' | 'edit' | 'confirm'
export type Source = 'user' | 'ai'

export interface Command<P = unknown, R = unknown> {
  id: string
  /** 人和模型都看的说明 */
  title: string
  /** 参数校验；同时生成模型的工具描述 */
  params: z.ZodType<P>
  /** ctx.source 是这次调用来自用户还是模型：要按来源标注结果的命令（如 panel.setNote）用它，
   *  不让调用方在参数里自报来源。 */
  run(p: P, ctx: {source: Source}): Promise<R> | R
  /** 没有 undo 的命令，模型调用前须用户确认 */
  undo?(r: R): Promise<void> | void
  /** confirm 类不允许模型静默执行 */
  risk: Risk
  /** 读记录本身的命令（history.list）置 false：看记录不该改变记录，否则每看一次就把真操作挤走一条 */
  log?: boolean
  /** 只改界面看法的命令（换页签、开合侧栏、翻页导航、切布局）：默认**不进操作记录**——
   *  点右键、悬停、开合菜单、切 AI 页签这类纯界面动作不该把真操作挤走（R-WB-023）。
   *  个别命令确实值得留一条中文记录（如切布局会换整个看板）时另写 log: true，仍不占撤销栈。 */
  view?: boolean
  /** 操作页主文案：中文说清「做了什么、对象是什么」，如「把容器填入「盘口」」。
   *  不给就用 title 兜底；命令 id 与参数只进诊断（悬停/记录详情），不当主文案（R-WB-023）。
   *  参数用宽类型：这两个钩子只写文案/判断变化，不该反过来决定命令本身的参数与返回类型推断。 */
  describe?(p: any, r?: any): string
  /** 这次调用有没有实际改变：返回 false 时不记进操作页（如又切到当前布局、开合已是该状态的侧栏）。
   *  只在 run 成功后判断；失败照样记（失败要留痕）。 */
  changed?(p: any, r: any): boolean
  /** 改布局结构（增删容器、拖缩后提交，以后的四向插入/套模板）——不是改「看什么」。
   *  开发期全程可编辑，这里只打标记；MVP 收尾分看盘态/编辑态时，按这一个标记在 execute() 里
   *  统一加一道判断即可，不必回头逐个找。新增这类命令时必须带上。 */
  layoutEdit?: boolean
  /** 失败时自己在界面上出提示条（卡 1 第三层）：不看是谁调的——人点按钮、模型调命令、
   *  脚本直调，失败都在屏幕上报同一句原因和下一步，不只有返回值里才有。 */
  notice?: boolean
}

export interface OpEntry {
  seq: number
  time: string
  source: Source
  id: string
  title: string
  /** 操作页主文案（中文）：命令自己给的 describe，没给就退回 title（R-WB-023） */
  text?: string
  params: unknown
  undoable: boolean
  ok: boolean
  error?: string
  undone?: boolean
  /** 被一次编辑事务的回滚整份作废（与逐条撤销不同：回滚是整份回到快照，这条的 undo 没执行） */
  rolledBack?: boolean
  /** 同一批批量命令共用一个组名（契约 T06 第 5 条）：撤销时整组一起撤，不逐条撤 */
  group?: string
}

/** 成功时带上这次记录在操作记录里的序号（seq），界面用它精确撤销这一条；-1 表示这条不入记录。 */
export type ExecResult<R = unknown> = {ok: true; result: R; seq: number} | {ok: false; error: string}

/** 执行前的确认；默认 window.confirm，界面可换成自己的对话框。 */
export type Confirmer = (cmd: Command<any, any>, params: unknown, source: Source) => Promise<boolean> | boolean

const registry = new Map<string, Command<any, any>>()
const results = new Map<number, {cmd: Command<any, any>; result: unknown}>()
export const opsLog = createStore<OpEntry[]>([])

let opSeq = 0
let confirmer: Confirmer = (cmd, params) =>
  window.confirm(`AI 请求执行「${cmd.title}」\n参数：${JSON.stringify(params)}\n\n此操作不能撤销，是否继续？`)

export function setConfirmer(fn: Confirmer): void {
  confirmer = fn
}

/** 批量命令的确认（契约 T06 第 5 条）：批内任一条要确认，就整批先问一次，
 *  问的是「这批一起做吗」，不是逐条弹窗。文案与单条确认同一套（标题 + 参数）。 */
export function confirmBatch(commands: {id: string; title: string; params: unknown}[], source: Source): Promise<boolean> | boolean {
  const fake: Command<any, any> = {
    id: 'batch',
    title: `批量执行 ${commands.length} 条命令：${commands.map(c => c.id).join('、')}`,
    params: z.any(),
    run: () => null,
    risk: 'confirm',
  }
  return confirmer(fake, commands.map(c => ({id: c.id, params: c.params})), source)
}

export function defineCommand<P, R>(cmd: Command<P, R>): Command<P, R> {
  if (registry.has(cmd.id)) throw new Error(`命令重复注册：${cmd.id}`)
  registry.set(cmd.id, cmd)
  return cmd
}

export function getCommand(id: string): Command<any, any> | undefined {
  return registry.get(id)
}

/** 模型调用时需要用户确认：confirm 类，或没有 undo 的非只读命令。 */
export function needsConfirm(cmd: Command<any, any>, source: Source): boolean {
  if (source !== 'ai') return false
  return cmd.risk === 'confirm' || (cmd.risk !== 'read' && !cmd.undo)
}

/** 这条命令会不会写进用户操作记录（与 record() 同一判断，提前用）。 */
function wouldRecord(cmd: Command<any, any>): boolean {
  return cmd.log !== false && !(cmd.view && cmd.log !== true)
}

/** 命令参数里的 panelId / target / a 落在展台上：改的是展台容器，不进用户画布的记录与撤销栈（《AI展台》FR-06）。
 *  只读调用（view、log:false）不算写，走普通路径。 */
function writesStagePanel(cmd: Command<any, any>, params: unknown): boolean {
  if (!wouldRecord(cmd) || !params || typeof params !== 'object') return false
  const p = params as {panelId?: unknown; target?: unknown; a?: unknown}
  const id = p.panelId ?? p.target ?? p.a
  return typeof id === 'string' && isStagePanel(id)
}

/** 改动前的展台整份快照（只给展台写命令用；JSON 克隆，与 stage.panels 不共享引用）。 */
function cloneStageForUndo(): Stage | null {
  const st = stage.get()
  return st ? (JSON.parse(JSON.stringify(st)) as Stage) : null
}

function stamp(): string {
  return clock()
}

function log(entry: Omit<OpEntry, 'seq' | 'time'>): number {
  opSeq += 1
  const e: OpEntry = {seq: opSeq, time: stamp(), ...entry}
  opsLog.set(prev => [...prev, e].slice(-200))
  return e.seq
}

/** 记一笔，除非这条命令自己声明不进记录（返回 -1 表示没记）。
 *  纯界面命令（view）默认不记：R-WB-023 用户口径——不改变画面的动作不该占操作页；
 *  确实要留中文记录的（切布局换看板）在命令上写 log: true。
 *  group 由批量命令入口给（core/batch.ts）：同组的记录撤销时整组一起撤。 */
function record(cmd: Command<any, any> | undefined, entry: Omit<OpEntry, 'seq' | 'time'>, group?: string): number {
  if (cmd?.log === false) return -1
  if (cmd?.view && cmd.log !== true) return -1
  return log(group ? {...entry, group} : entry)
}

/** 写一条不是命令触发的记录（如编辑事务超时/轮次结束时被自动取消）：与普通记录同一份日志、同一个序号。 */
export function noteOp(entry: Omit<OpEntry, 'seq' | 'time'>): number {
  return log(entry)
}

/** 当前记录水位：下一条记录的 seq 从它 +1 起。编辑事务据此记住「事务开始前最后的序号」。 */
export function opsMark(): number {
  const all = opsLog.get()
  return all.length ? all[all.length - 1].seq : 0
}

/** 取消编辑事务时的撤销栈收尾：把水位之后**还能撤销**的记录整批作废——
 *  它们存的是事务中途的「前一份」，留着的话，之后逐条撤销会拿中途状态盖掉刚恢复好的快照。
 *  记录本身保留（发生了什么不能抹），只是标为已回滚、不能再撤。返回作废的 seq。 */
export function rollbackOpsAfter(mark: number): number[] {
  const dead = opsLog.get().filter(e => e.seq > mark && results.has(e.seq)).map(e => e.seq)
  if (!dead.length) return dead
  const gone = new Set(dead)
  for (const seq of dead) results.delete(seq)
  opsLog.set(prev => prev.map(e => (gone.has(e.seq) ? {...e, undone: true, rolledBack: true} : e)))
  return dead
}

export interface ExecuteOptions {
  /** 同一批批量命令共用的组名；撤销时整组一起撤（core/batch.ts 给） */
  group?: string
  /** 批量入口已经替这批命令问过用户一次；置信于此，不再逐条弹确认 */
  confirmed?: boolean
}

export async function execute<R = unknown>(
  id: string,
  params: unknown = {},
  source: Source = 'user',
  opts: ExecuteOptions = {},
): Promise<ExecResult<R>> {
  const group = opts.group
  const cmd = registry.get(id)
  if (!cmd) {
    record(undefined, {source, id, title: id, params, undoable: false, ok: false, error: '未注册的命令'}, group)
    return {ok: false, error: `未注册的命令：${id}`}
  }
  const parsed = cmd.params.safeParse(params ?? {})
  if (!parsed.success) {
    const error = z.prettifyError(parsed.error)
    if (cmd.notice) showToast(error, {tone: 'error'})
    record(cmd, {source, id, title: cmd.title, text: textOf(cmd, params), params, undoable: false, ok: false, error}, group)
    return {ok: false, error}
  }
  if (!opts.confirmed && needsConfirm(cmd, source) && !(await confirmer(cmd, parsed.data, source))) {
    record(cmd, {source, id, title: cmd.title, text: textOf(cmd, parsed.data), params: parsed.data, undoable: false, ok: false, error: '用户拒绝'}, group)
    return {ok: false, error: '用户拒绝执行'}
  }
  // 展台容器上的写命令（FR-06）：改动前留一份展台快照，成功后压进 stageUndo，用户画布历史一条不记
  const stagePrev = writesStagePanel(cmd, parsed.data) ? cloneStageForUndo() : null
  // 结构性命令（layoutEdit）没有外层事务且作用于用户画布时，自己开一次隐式事务（WB-030）：跑到一半抛错，
  // 已经写进去的改动整份回到执行前，不留半截画布。展台写命令不碰用户画布，不开画布事务。
  const implicit = !stagePrev && !!cmd.layoutEdit && !hasOpenEdit() ? beginEdit(`自动事务：${cmd.id}`, opsMark()) : null
  try {
    const result = await cmd.run(parsed.data, {source})
    if (implicit) {
      try {
        commitEdit(implicit.token)
      } catch (e) {
        // 收尾都失败说明这个 token 已被别处关掉；不影响本次结果，留一行痕迹
        console.warn('[edit] 提交隐式事务失败：', e)
      }
    }
    // 没有实际变化的调用不记（R-WB-023）：又切到当前布局、开合已是该状态的开关
    const changed = cmd.changed ? cmd.changed(parsed.data, result) : true
    if (stagePrev) {
      if (changed) pushStageUndoOf(stagePrev)
      return {ok: true, result: result as R, seq: -1}
    }
    const seq = changed
      ? record(cmd, {source, id, title: cmd.title, text: textOf(cmd, parsed.data, result), params: parsed.data, undoable: !!cmd.undo && !cmd.view, ok: true}, group)
      : -1
    if (cmd.undo && seq > 0) results.set(seq, {cmd, result})
    return {ok: true, result: result as R, seq}
  } catch (e) {
    if (implicit) {
      try {
        rollbackOpsAfter(abortEdit(implicit.token).opsMark)
      } catch (err) {
        // 回滚本身失败（如布局已被删掉）：原错误照常上报，回滚的失败另留一行
        console.warn('[edit] 回滚隐式事务失败：', err)
      }
    } else if (cmd.layoutEdit) {
      // 显式事务里这一步失败：整份回到事务开始前的快照（不留给调用方自己记得 abort）
      try {
        const t = abortLatestEdit()
        if (t) rollbackOpsAfter(t.opsMark)
      } catch (err) {
        console.warn('[edit] 回滚事务失败：', err)
      }
    }
    const error = String((e as Error)?.message ?? e)
    // 声明了 notice 的命令：失败在屏幕上报同一句（人点、模型调、脚本直调都一样）
    if (cmd.notice) showToast(error, {tone: 'error', ms: 5000})
    record(cmd, {source, id, title: cmd.title, text: textOf(cmd, parsed.data), params: parsed.data, undoable: false, ok: false, error}, group)
    return {ok: false, error}
  }
}

/** 操作页主文案：命令自己给的中文说明；没给就用 title 兜底，但截到第一句，避免把长说明原样铺上去。 */
function textOf(cmd: Command<any, any>, p: unknown, r?: unknown): string {
  if (cmd.describe) {
    try {
      const t = cmd.describe(p, r)
      if (t) return t
    } catch {
      // 描述失败不能影响命令本身
    }
  }
  return cmd.title.split(/[；;。]/)[0]
}

/** 撤销：按顺序（后进先出），撤销本身不是命令、不进操作记录。
 *  指定一条更早的记录时，若后面还有可撤销的操作就拒绝——那些 undo 存的是当时的「前一份」，
 *  跳着撤会把中间几步的改动一起盖掉。
 *  批量命令的记录带同一个 group（契约 T06 第 5 条）：撤其中一条就是撤整组，一次 Ctrl+Z 整批撤回。
 *  哪几条、能不能撤由 core/undoGroup.pickUndo 判（纯函数、有单测），这里只负责按序号调 undo。 */
export async function undo(seq?: number): Promise<ExecResult<{seq: number; id: string; seqs: number[]; count: number}>> {
  const entries = opsLog.get()
  // 指定了一条明确不能撤的记录（不可撤、已撤、或没存 undo）：照旧回「这条操作不能撤销」，
  // 不给「没有可撤销的操作」这种更含糊的说法
  const picked = seq != null ? entries.find(e => e.seq === seq) : undefined
  if (seq != null && (!picked || !picked.undoable || picked.undone || !results.has(picked.seq))) {
    return {ok: false, error: picked ? '这条操作不能撤销' : `没有第 ${seq} 条记录`}
  }
  const pick = pickUndo(
    entries.map(e => ({seq: e.seq, group: e.group, undoable: e.undoable && results.has(e.seq), undone: !!e.undone})),
    seq,
  )
  if (!pick.ok) return {ok: false, error: pick.error}
  const target = entries.find(e => e.seq === (seq ?? pick.seqs[pick.seqs.length - 1]))!
  const done: number[] = []
  try {
    // 后进先出：组里最后一条先撤，逐步退到组前
    for (const s of [...pick.seqs].reverse()) {
      const saved = results.get(s)
      if (!saved?.cmd.undo) continue
      await saved.cmd.undo(saved.result)
      results.delete(s)
      opsLog.set(prev => prev.map(e => (e.seq === s ? {...e, undone: true} : e)))
      done.push(s)
    }
  } catch (e) {
    // 中途失败：已经撤掉的照样记「已撤」，没撤到的留在栈里，照实报原因
    if (done.length) return {ok: false, error: `撤销到第 ${done[done.length - 1]} 条后失败：${String((e as Error)?.message ?? e)}`}
    return {ok: false, error: `撤销失败：${String((e as Error)?.message ?? e)}`}
  }
  // 撤销本身不进操作记录，所以 seq 用被撤那条的序号（-1 以外都表示「刚处理过一条」）
  return {ok: true, result: {seq: target.seq, id: target.id, seqs: pick.seqs, count: pick.seqs.length}, seq: target.seq}
}

export interface ToolDescription {
  /** 原命令 id，如 'watchlist.add' */
  id: string
  /** 多数模型接口的工具名只允许 [a-zA-Z0-9_-]，点号换成下划线 */
  name: string
  description: string
  risk: Risk
  undoable: boolean
  requiresConfirmation: boolean
  /** 改布局结构的命令（见 Command.layoutEdit）；模型据此知道它会动画布 */
  layoutEdit: boolean
  parameters: Record<string, unknown>
}

/** 改布局结构的全部命令（layoutEdit）。MVP 收尾分看盘态/编辑态时，按这一份统一拦。 */
export function layoutEditCommands(): Command<any, any>[] {
  return [...registry.values()].filter(c => c.layoutEdit)
}

/** 命令面板使用的命令描述，参数结构取自注册时的校验定义。 */
export function listCommands(): ToolDescription[] {
  return [...registry.values()].map(cmd => {
    const {$schema: _drop, ...parameters} = z.toJSONSchema(cmd.params, {unrepresentable: 'any'}) as Record<string, unknown>
    void _drop
    return {
      id: cmd.id,
      name: cmd.id.replace(/\./g, '_'),
      description: cmd.title,
      risk: cmd.risk,
      undoable: !!cmd.undo && !cmd.view,
      requiresConfirmation: needsConfirm(cmd, 'ai'),
      layoutEdit: !!cmd.layoutEdit,
      parameters,
    }
  })
}
