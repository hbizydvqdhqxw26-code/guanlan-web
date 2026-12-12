import assert from 'node:assert/strict'
import {panelHeading} from './panelHeading.ts'

// 运行：node --experimental-strip-types src/core/panelHeading.test.mjs
// R-WB-116 / R-WB-188：标题挂不挂标的由组件自己的 headerSymbol 决定；画布头与引用侧同一判据。

let n = 0
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n += 1 }

const sym = {code: 'sz002439', name: '燃气Ⅲ'}
const symNoName = {code: 'sz300750'}

// 1. 声明 headerSymbol:false 的组件：只显示组件名（用户截图里那六个 + 自选）
for (const title of ['大盘温度', '涨跌分布', '短线情绪', '连板天梯', '板块', '涨停池', '自选']) {
  const h = panelHeading({title, headerSymbol: false}, sym)
  eq(h, {title, symbol: null, text: title}, `${title}：不挂标的`)
}

// 2. 缺省声明的组件（日K / 分时 / 盘口）：仍挂组内标的
for (const title of ['日K', '分时', '盘口']) {
  eq(panelHeading({title}, sym), {title, symbol: sym, text: `${title} · 燃气Ⅲ`}, `${title}：挂标的`)
}
eq(panelHeading({title: '日K'}, symNoName).text, '日K · sz300750', '只有代码时用代码')

// 3. 没有标的、名字为空：退回组件名，不留一个空的后缀
eq(panelHeading({title: '日K'}, null), {title: '日K', symbol: null, text: '日K'}, '没有标的')
eq(panelHeading({title: '日K'}, {code: '', name: ''}), {title: '日K', symbol: null, text: '日K'}, '标的全空')

// 4. 空白容器：即使 headerSymbol 缺省，也不挂标的（画布头这一格不画组件名）
eq(panelHeading({title: '空白容器'}, sym, true), {title: '空白容器', symbol: null, text: '空白容器'}, '空白容器不挂标的')

// 5. 未注册类型：返回 null，由调用方保留自己的原文案
eq(panelHeading(null, sym), null, '未注册类型返回 null')
eq(panelHeading(null, sym, true), null, '未注册类型（空白判据不影响）')

// 6. 画布与引用同一份结果：text 就是「组件名[ · 标的]」，与画布头的三段（名 + 名字 + 代码）同源
{
  const h = panelHeading({title: '分时'}, sym)
  eq(h.text, `${h.title} · ${h.symbol.name}`, '一行标题 = 组件名 · 标的名字')
  eq(panelHeading({title: '大盘温度', headerSymbol: false}, sym).symbol, null, '不挂标的时画布头也不画名字/代码')
}

console.log(`panelHeading: ${n} 项通过`)
