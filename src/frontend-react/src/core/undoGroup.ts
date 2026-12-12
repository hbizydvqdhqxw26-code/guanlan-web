// 撤销栈的分组（契约 T06 第 5 条）：一次批量命令要能被一次 Ctrl+Z 整批撤回。
// 纯函数、无依赖，便于 node --experimental-strip-types 直接单测；命令层（core/commands.undo）
// 只按这里给出的序号从后往前调各自的 undo，不另写一套判断。
//
// 口径：
//   · 没分组的记录与以前一样，一条一条撤；
//   · 分了组的（批量命令）按组撤：目标那条在哪个组，就撤这个组里**所有还能撤的**记录（后进先出）；
//   · 「撤销要按顺序」照旧：目标之后还有可撤销的记录就不许跳着撤——组也一样，
//     所以撤一个旧批次时，后开的批次要先撤掉。
//   · 组里已经撤过/已回滚的记录（undone、批次中途失败留下的）不进撤销清单，也不会被第二次撤。

export interface UndoEntryView {
  seq: number
  /** 同一批次的记录共用一个组名；没分组为 undefined */
  group?: string
  undoable: boolean
  undone: boolean
}

export type UndoPick = {ok: true; seqs: number[]} | {ok: false; error: string}

/** 这次撤销要动哪几条记录：返回**升序**序号，调用方从后往前调 undo（后进先出）。 */
export function pickUndo(entries: readonly UndoEntryView[], seq?: number): UndoPick {
  const open = entries.filter(e => e.undoable && !e.undone)
  if (!open.length) return {ok: false, error: '没有可撤销的操作'}
  const target = seq != null ? entries.find(e => e.seq === seq) : open[open.length - 1]
  if (!target) return {ok: false, error: `没有第 ${seq} 条记录`}
  if (!target.undoable || target.undone) return {ok: false, error: '这条操作不能撤销'}
  // 同一批次的成员算这一次撤销的一部分，不算「后面的操作」；别的操作（含后开的批次）挡在前面就要先撤它们
  const later = open.filter(e => e.seq > target.seq && (!target.group || e.group !== target.group)).length
  if (later > 0) return {ok: false, error: `撤销要按顺序：这条之后还有 ${later} 条可撤销的操作，先撤后面的`}
  if (!target.group) return {ok: true, seqs: [target.seq]}
  const seqs = open.filter(e => e.group === target.group).map(e => e.seq).sort((a, b) => a - b)
  return {ok: true, seqs}
}
