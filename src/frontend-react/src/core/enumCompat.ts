// 枚举的常见误写（契约 T02）：模型把 `bottom` 当 `down`、把联动组写成数字 1–4。
// 同一份兼容表放在这里，各命令引用；不在每条命令里各写一遍。
//
// 兼容放在 zod 层（preprocess）：校验前先归一，`execute()` 拿到的一律是规范值，
// run() 里不再判别名。对模型可见的 JSON Schema 仍是规范枚举（zod 4 的 toJSONSchema 取的是
// preprocess 内层的 enum），别名只出现在字段说明里——所以别名的说明要写在 describe 里。

import {z} from 'zod'

export const ENUM_COMPAT = {
  /** 插入方向：口语里的上下 = up/down */
  direction: {top: 'up', bottom: 'down'},
  /** 联动组：数字 1–4 → 字符串组名 */
  link: {'1': '1', '2': '2', '3': '3', '4': '4'},
} as const

/** 规范枚举 + 别名归一。数字参数一律先转成字符串再查表（联动组 `1` → `'1'`）。 */
export function compatEnum<T extends string>(values: readonly [T, ...T[]], aliases: Record<string, string>) {
  return z.preprocess(v => {
    if (typeof v === 'number') return String(v)
    if (typeof v === 'string') return aliases[v] ?? v
    return v
  }, z.enum(values))
}
