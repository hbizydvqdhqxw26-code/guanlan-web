import test from 'node:test'
import assert from 'node:assert/strict'
import {
  categories,
  moveRule,
  chartSignals,
  sampleArgs,
  scanActive,
  withoutRule,
  columns,
  defaults,
  filterable,
  newRule,
  pageArgs,
  parseCodes,
  predicates,
  presets,
  ruleError,
  scopeArgs,
} from './model.ts'
import { completeRows, resultPage, chartList, partialMessage, requestPage } from './query.ts'

test('股票筛选 · 普通字段与近期表现，列顺序独立于查询顺序，隐藏字段仍可筛选和排序', () => {
  const fields = Object.values(categories).flat()
  assert.equal(fields.length, 74)
  assert.deepEqual(fields, Object.keys(columns))
  assert.equal(fields.filter(filterable).length, 68)
  const settings = {
    ...defaults,
    sort: 'turnover',
    page: 1,
    rules: [{ ...newRule('amount'), value: '1' }],
    visible: presets.身份与估值,
  }
  const query = pageArgs(settings)
  assert.deepEqual(query, pageArgs({ ...settings, visible: [...settings.visible].reverse() }))
  assert.equal(query.offset, '80')
  assert.equal(query.limit, '80')
  assert.equal(query.minamount, '100000000')
  assert.equal(query.sort, 'turnover')
  assert.ok(!query.fields.includes('turnover') && !query.fields.includes('amount'))
  assert.deepEqual(query.fields.split(',').slice(0, 2), ['code', 'name'])
})

test('股票筛选 · 自选未就绪、空名单和空代码范围均不查询全市场', () => {
  assert.equal(scopeArgs({ kind: 'watch' }), null)
  assert.equal(scopeArgs({ kind: 'watch' }, []), null)
  assert.equal(pageArgs({ ...defaults, scope: { kind: 'codes', codes: parseCodes(' , ') } }), null)
  assert.deepEqual(parseCodes('300750,sz000001 300750.SZ，000001.SH'), ['300750.SZ', '000001.SZ', '000001.SH'])
  assert.throws(() => parseCodes('300750,abc'))
  assert.deepEqual(scopeArgs({ kind: 'industry', board: 'BK1033.DC' }), { board: 'BK1033.DC' })
})

test('股票筛选 · 金额单位只在请求边界换算，数值等于、区间和布尔否保留零值', () => {
  const rules = [
    { ...newRule('amount'), value: '1.1' },
    { ...newRule('float_mv'), op: 'max', value: '150' },
    { ...newRule('total_mv'), op: 'range', value: '0.0001', end: '45', unit: '万元' },
    { ...newRule('volume'), op: 'eq', value: '0' },
    { ...newRule('change_pct'), op: 'range', value: '-1.5', end: '3' },
    { ...newRule('is_st'), op: 'no' },
  ]
  assert.ok(rules.every((r) => !ruleError(r)))
  assert.deepEqual(predicates(rules), {
    minamount: '110000000',
    maxfloat_mv: '15000000000',
    mintotal_mv: '1',
    maxtotal_mv: '450000',
    minvolume: '0',
    maxvolume: '0',
    minchange_pct: '-1.5',
    maxchange_pct: '3',
    is_st: 'false',
  })
  for (const value of ['', 'NaN', 'Infinity', '1e1000', '1,000', '2.1.2'])
    assert.ok(ruleError({ ...newRule('price'), value }))
  assert.ok(ruleError({ ...newRule('price'), op: 'range', value: '20', end: '2' }))
})

const args = {
  date: '20261211',
  view: 'table',
  offset: '0',
  limit: '80',
  minamount: '100000000',
  sort: 'price',
  order: 'asc',
  q: '银行',
}
const stamp = '2026-12-11 11:00:01.000'
const shown = {
  date: args.date,
  cutoff: '11:00',
  anchor: '20261210',
  live: true,
  replay: false,
  asof: stamp,
  count: 3,
  scopeCount: 5,
  unknown: 1,
  offset: 2,
  rows: [{ code: '600000.SH' }],
}
function respond(body, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

test('股票筛选 · 依照返回分页大小取完同一快照名单，保留原条件、排序和当前页位置', async (t) => {
  const offsets = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    const query = Object.fromEntries(new URL(url, 'http://localhost').searchParams)
    assert.deepEqual(query, {
      ...args,
      fields: 'code,name',
      limit: '6000',
      offset: String(offsets.length * 2),
      asof: stamp,
    })
    const offset = Number(query.offset)
    offsets.push(offset)
    const rows = offset ? shown.rows : [{ code: '000001.SZ' }, { code: '601988.SH' }]
    return respond({ ...shown, offset, limit: 2, rows })
  })
  const list = await completeRows({ ...args, fields: 'code,name' }, shown)
  assert.deepEqual(offsets, [0, 2])
  assert.deepEqual(
    list.map((r) => r.code),
    ['000001.SZ', '601988.SH', '600000.SH'],
  )
})

test('股票筛选 · 拒绝过期、换版、重复、漏行或页内顺序变化的图表来源', async (t) => {
  const response = {
    ...shown,
    offset: 0,
    limit: 6000,
    rows: [{ code: '000001.SZ' }, { code: '601988.SH' }, ...shown.rows],
  }
  let packet
  t.mock.method(globalThis, 'fetch', async () => packet)
  for (const patch of [
    { asof: 'later' },
    { listHash: 'changed-off-page' },
    { unknown: 0 },
    { rows: shown.rows },
    { rows: [...response.rows].reverse() },
    { rows: [shown.rows[0], ...response.rows.slice(1)] },
  ]) {
    packet = respond({ ...response, ...patch })
    await assert.rejects(completeRows({ ...args, fields: 'code,name' }, shown), /刷新/)
  }
  packet = respond({ error: '快照已过期，请刷新后再查看' }, 422)
  await assert.rejects(requestPage({ ...args, asof: stamp }), (e) => !e.retryable && e.message.includes('刷新筛选'))
})

import { bounds, displayInput, histogram, quickRules, convertRule } from './conditionModel.ts'
import { distribution } from './query.ts'

test('停用只排除对应条件，恢复保留原始单位、精度与闭区间', () => {
  const a = { ...newRule('amount'), value: '1.10000001' }
  const b = { ...newRule('turnover'), op: 'range', value: '3', end: '7.7577', enabled: false }
  assert.deepEqual(predicates([b, a]), { minamount: '110000001' })
  const converted = convertRule(a, '万元')
  assert.equal(converted.value, '11000.0001')
  assert.deepEqual(bounds(converted), { lo: 110000001, hi: undefined })
  assert.deepEqual(predicates([converted, { ...b, enabled: true }]), {
    minamount: '110000001',
    minturnover: '3',
    maxturnover: '7.7577',
  })
  assert.equal(displayInput(-0.000000123, '元'), '-0.000000123')
  const def = {
    ops: ['>=', 'between'],
    presets: [
      { label: '区间', op: 'between', value: 0, value2: 5e9 },
      { label: '严格小于', op: '<', value: 1e8 },
    ],
  }
  const p = quickRules('float_mv', def, '亿元')
  assert.equal(p.length, 1)
  assert.deepEqual(predicates([p[0].rule]), { minfloat_mv: '0', maxfloat_mv: '5000000000' })
})

test('分布覆盖全部实际读数，尾部、重复值和零值按点击后的闭区间核对', () => {
  for (const values of [
    [],
    [0, 0, 0],
    [-3, 0, 1, 2, 2, 3],
    [-999, ...Array.from({ length: 300 }, (_, i) => i / 7), 987654],
  ]) {
    const bins = histogram(values)
    assert.equal(
      bins.reduce((n, b) => n + b.count, 0),
      values.length,
    )
    for (const b of bins.filter((x) => x.count))
      assert.equal(values.filter((v) => v >= b.min && v <= b.max).length, b.count)
  }
})
test('分布按完整证券范围取数，跨批锁定版本，缺值不计入有效数', async (t) => {
  const results = [
    { code: 'A', turnover: 0 },
    { code: 'B', turnover: null },
    { code: 'C', turnover: 1.5 },
  ]
  let seq = 0
  t.mock.method(globalThis, 'fetch', async (url) => {
    const q = new URL(url, 'http://localhost').searchParams
    const offset = Number(q.get('offset'))
    assert.equal(offset, seq++ * 2)
    assert.equal(q.get('fields'), 'code,turnover')
    assert.equal(q.get('venue'), 'SH')
    assert.equal(q.get('asof'), stamp)
    return respond({
      ...shown,
      scopeCount: 3,
      count: 3,
      unknown: 0,
      offset,
      limit: 2,
      historyError: '部分证券历史输入缺失',
      rows: results.slice(offset, offset + 2),
    })
  })
  const r = await distribution({ date: shown.date, asof: stamp, venue: 'SH' }, 'turnover')
  assert.equal(r.count, 3)
  assert.deepEqual(r.values, [0, 1.5])
})

test('严格边界与分组 · 停用分支首项保留分支关系，分布只移除正在编辑的条件', () => {
  const rules = [
    { ...newRule('turnover'), value: '3', op: 'gt' },
    { ...newRule('opened'), or: true, enabled: false },
    { ...newRule('float_mv'), value: '150', op: 'max' },
  ]
  const s = { ...defaults, q: '科技', rules }
  const where = JSON.parse(pageArgs(s).where)
  assert.equal(where.any.length, 2)
  assert.deepEqual(where.any[0].all[0], { field: 'turnover', strict: true, min: 3 })
  assert.deepEqual(where.any[1].all[0], { field: 'float_mv', max: 15e9 })
  assert.deepEqual(sampleArgs(s, 'turnover'), { q: '科技', maxfloat_mv: '15000000000' })
  assert.equal(withoutRule(rules, 'opened')[1].or, true)
  assert.ok(!presets.基础行情.includes('volume_ratio'))
})
test('实例公式只发送实际依赖，隐藏排序列保留公式与版本模式', () => {
  const formulas = [
    { id: 'fx1', name: '均线', expr: 'ma(close,20)', kind: 'number', params: [20], template: '自定义公式' },
  ]
  const s = { ...defaults, formulas }
  assert.equal(scanActive(s), false)
  assert.equal(pageArgs(s).formulas, undefined)
  assert.equal(scanActive({ ...s, sort: 'fx1' }), true)
  const p = pageArgs({ ...s, sort: 'fx1' })
  assert.deepEqual(JSON.parse(p.formulas), [{ id: 'fx1', expr: 'ma(close,20)', kind: 'number' }])
  assert.ok(!p.fields.includes('fx1'))
})

test('筛选和自选只提示范围或本页行情问题，历史输入诊断不随名单进入图表', async (t) => {
  const result = {
    ...shown,
    offset: 0,
    limit: 6000,
    count: 1,
    scopeCount: 5583,
    unknown: 87,
    rows: [{ code: '000592.SZ', name: '平潭发展', price: 6.99, fx1: null, fx2: null, fx3: true }],
    history: { factorMissing: 68 },
    historyError: '历史输入缺口',
    shareError: '股本缺失',
    fundError: '资金未发布',
    sampleOnly: true,
  }
  assert.equal(partialMessage(result), null)
  assert.match(partialMessage({ ...result, error: '分钟覆盖不足' }), /行情暂不可用/)
  assert.equal(partialMessage({ ...result, supplemented: true }), null)
  assert.match(partialMessage({ ...result, supplemented: true, rows: [{ priceSource: 'rt_k' }] }), /补充报价/)
  t.mock.method(globalThis, 'fetch', async () => respond(result))
  assert.deepEqual(chartList(result), [{ code: '000592.SZ', name: '平潭发展' }])
})

test('完整结果在过期后仍使用同一名单，翻页、图表不请求旧版本', async (t) => {
  const p = pageArgs(defaults, undefined, true)
  assert.deepEqual(p, pageArgs({ ...defaults, page: 1 }, undefined, true))
  const rows = Array.from({ length: 101 }, (_, i) => ({ code: String(i + 1).padStart(6, '0') + '.SZ' }))
  const full = { ...shown, count: 101, offset: 0, limit: 101, rows, pageId: 'content' }
  t.mock.method(globalThis, 'fetch', () => {
    throw new Error('快照已过期')
  })
  assert.throws(() => chartList(shown), /不完整/)
  const second = resultPage(full, 1)
  assert.equal(second.offset, 80)
  assert.equal(second.pageId, undefined)
  assert.deepEqual(second.rows, rows.slice(80))
  assert.deepEqual(
    chartList(full).map((x) => x.code),
    rows.map((x) => x.code),
  )
  assert.equal(full.pageId, 'content')
  assert.throws(() => chartList({ ...full, rows: rows.map(() => rows[0]) }), /变化/)
})
test('移动组首和末项不会合并其余分组，图表沿用严格边界', () => {
  const a = { ...newRule('price'), value: '0' }
  const b = { ...newRule('turnover'), value: '3' }
  const c = { ...newRule('amount'), field: 'fx1', value: '3', unit: '', op: 'gt', or: true }
  const rules = moveRule([a, b, c], 0, 1)
  const s = {
    ...defaults,
    rules,
    formulas: [{ id: 'fx1', expr: 'ma(close,3)', kind: 'number', name: '均价', params: [] }],
  }
  const where = JSON.parse(pageArgs(s, undefined, true).where)
  assert.deepEqual(
    where.any.map((g) => g.all.map((r) => r.field)),
    [['turnover'], ['fx1', 'price']],
  )
  assert.deepEqual(JSON.parse(chartSignals(s)[0].predicate), where.any[1].all[0])
  assert.deepEqual(where.any[1].all[0], { field: 'fx1', min: 3, strict: true })
  assert.deepEqual(
    moveRule(rules, 0, 1).map((r) => r.or),
    [false, false, false],
  )
  assert.deepEqual(
    moveRule(rules, 2, -1).map((r) => r.or),
    [false, true, true],
  )
})
