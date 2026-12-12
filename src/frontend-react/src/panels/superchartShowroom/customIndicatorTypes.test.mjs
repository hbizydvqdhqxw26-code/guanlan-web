import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BUILTIN_CUSTOM_INDICATOR_TEMPLATES,
  CUSTOM_INDICATOR_COLOR_KEYS,
  CUSTOM_INDICATOR_COLOR_TOKENS,
  CUSTOM_MULTI_COLOR_VOLUME_TEMPLATE,
  CUSTOM_XYS_LINES_TEMPLATE,
  buildCustomIndicatorLegendGuide,
  cloneCustomIndicatorSpec,
  createCustomIndicatorOutput,
  createCustomIndicatorVar,
  createEmptyCustomIndicatorSpec,
  customIndicatorReference,
  customIndicatorReferences,
  inferCustomIndicatorMinBars,
  normalizeCustomIndicatorId,
  parseCustomIndicatorFormula,
  serializeCustomIndicatorSpec,
  validateCustomIndicatorSpec,
} from './customIndicatorTypes.ts'

test('两套内置样板均有完整术语摘要、有效输出与正数最小 K 线窗口', () => {
  assert.equal(BUILTIN_CUSTOM_INDICATOR_TEMPLATES.length, 2)
  for (const template of BUILTIN_CUSTOM_INDICATOR_TEMPLATES) {
    const result = validateCustomIndicatorSpec(template)
    assert.equal(result.valid, true, result.errors.join('\n'))
    assert.ok(template.glossary.summary.trim().length > 0)
    assert.equal(template.glossary.source, 'custom')
    assert.ok(template.outputs.length > 0)
    assert.ok(result.minBars >= 1)
    assert.ok(result.references.length > 0)
    assert.ok(template.glossary.caveat)
  }
  assert.equal(CUSTOM_MULTI_COLOR_VOLUME_TEMPLATE.outputs[0].type, 'cond_bar')
  assert.equal(CUSTOM_MULTI_COLOR_VOLUME_TEMPLATE.outputs[0].rules.length, 4)
  assert.deepEqual(CUSTOM_XYS_LINES_TEMPLATE.outputs.map(output => output.key), ['xys1', 'xys2'])
  assert.equal(inferCustomIndicatorMinBars(CUSTOM_MULTI_COLOR_VOLUME_TEMPLATE), 5)
})

test('summary 是硬必填，空白与纯空格都会阻止保存', () => {
  for (const summary of ['', '   ', '\n\t']) {
    const spec = cloneCustomIndicatorSpec(CUSTOM_XYS_LINES_TEMPLATE)
    spec.glossary.summary = summary
    const result = validateCustomIndicatorSpec(spec)
    assert.equal(result.valid, false)
    assert.ok(result.errors.some(error => error.includes('summary 必填')))
  }
  const restored = cloneCustomIndicatorSpec(CUSTOM_XYS_LINES_TEMPLATE)
  restored.glossary.summary = '观察短期动量快慢线。'
  assert.equal(validateCustomIndicatorSpec(restored).valid, true)
})

test('六色语义色板完整映射 token，样板和 token 不含禁用色系或硬编码色值', () => {
  assert.deepEqual([...CUSTOM_INDICATOR_COLOR_KEYS], ['up', 'down', 'accent', 'warn', 'cyan', 'muted'])
  assert.deepEqual(Object.keys(CUSTOM_INDICATOR_COLOR_TOKENS).sort(), [...CUSTOM_INDICATOR_COLOR_KEYS].sort())
  for (const token of Object.values(CUSTOM_INDICATOR_COLOR_TOKENS)) {
    assert.match(token, /^--[a-z0-9-]+$/)
    assert.equal(token.includes('#'), false)
  }
  const source = JSON.stringify({tokens: CUSTOM_INDICATOR_COLOR_TOKENS, templates: BUILTIN_CUSTOM_INDICATOR_TEMPLATES})
  assert.equal(/(?:purple|indigo|violet)-\d|#8b5cf6/i.test(source), false)
})

test('引用名严格生成 custom.<id>.<key>，隐藏输出与空值不暴露', () => {
  assert.equal(customIndicatorReference('custom_xys_lines', 'xys1'), 'custom.custom_xys_lines.xys1')
  assert.equal(customIndicatorReference(' custom_xys_lines ', ' xys2 '), 'custom.custom_xys_lines.xys2')
  assert.equal(customIndicatorReference('', 'xys1'), '')
  assert.equal(customIndicatorReference('custom_xys_lines', ' '), '')
  assert.deepEqual(customIndicatorReferences(CUSTOM_XYS_LINES_TEMPLATE), [
    'custom.custom_xys_lines.xys1',
    'custom.custom_xys_lines.xys2',
  ])

  const hidden = cloneCustomIndicatorSpec(CUSTOM_XYS_LINES_TEMPLATE)
  hidden.outputs = [{...hidden.outputs[0], type: 'none'}]
  assert.deepEqual(customIndicatorReferences(hidden), [])
  assert.equal(validateCustomIndicatorSpec(hidden).valid, false, '只有隐藏输出时不允许保存')

  const invalidId = cloneCustomIndicatorSpec(CUSTOM_XYS_LINES_TEMPLATE)
  invalidId.id = ''
  assert.deepEqual(customIndicatorReferences(invalidId), [])
})

test('粘贴解析支持 :=、:、STICKLINE，保留条件顺序并映射语义色', () => {
  const raw = [
    'N:=5;',
    'FAST:MA(C,N),COLORBLUE;',
    'STICKLINE(C>O AND V>MA(V,N),0,V,2,0),COLORRED;',
    'STICKLINE(C<=O,0,V,2,0),COLORGREEN;',
  ].join('\n')
  const parsed = parseCustomIndicatorFormula(raw, CUSTOM_XYS_LINES_TEMPLATE)
  assert.deepEqual(parsed.errors, [])
  assert.equal(parsed.spec.vars[0].key, 'n')
  assert.equal(parsed.spec.vars[0].expression, '5')
  assert.equal(parsed.spec.outputs[0].key, 'fast')
  assert.equal(parsed.spec.outputs[0].type, 'line')
  assert.equal(parsed.spec.outputs[0].color, 'accent')
  const cond = parsed.spec.outputs[1]
  assert.equal(cond.type, 'cond_bar')
  assert.equal(cond.expression, 'V')
  assert.deepEqual(cond.rules.map(rule => rule.color), ['up', 'down'])
  assert.match(cond.rules[0].condition, /C>O/)
  assert.equal(parsed.spec.glossary.summary, CUSTOM_XYS_LINES_TEMPLATE.glossary.summary)
  assert.equal(parsed.spec.rawFormula, raw)
})

test('未知颜色显式降级 warning，空公式与未知语句不会被静默接受', () => {
  const degraded = parseCustomIndicatorFormula('OUT:C,COLORFF00AA;', CUSTOM_XYS_LINES_TEMPLATE)
  assert.equal(degraded.spec.outputs[0].color, 'accent')
  assert.equal(degraded.warnings.length, 1)
  assert.match(degraded.warnings[0], /降级/)

  const empty = parseCustomIndicatorFormula('  \n ', CUSTOM_XYS_LINES_TEMPLATE)
  assert.ok(empty.errors.some(error => error.includes('公式为空')))
  assert.deepEqual(empty.spec.outputs, [])

  const unknown = parseCustomIndicatorFormula('THIS IS NOT A FORMULA;', CUSTOM_XYS_LINES_TEMPLATE)
  assert.equal(unknown.errors.length, 1)
  assert.match(unknown.errors[0], /无法识别/)
})

test('公式序列化保留六种输出类型，重新解析后结构一致', () => {
  const spec = cloneCustomIndicatorSpec(CUSTOM_XYS_LINES_TEMPLATE)
  spec.outputs = ['line', 'histogram', 'hline', 'marker', 'none'].map((type, index) => ({
    key: `out${index}`,
    label: `输出 ${index}`,
    expression: type === 'hline' ? '0' : 'C',
    type,
    color: 'cyan',
    rules: [],
  }))
  spec.outputs.push({
    key: 'bars',
    label: '条件柱',
    expression: 'V',
    type: 'cond_bar',
    rules: [{condition: 'C>O', color: 'up', legend: '阳线'}],
  })
  const raw = serializeCustomIndicatorSpec(spec)
  const parsed = parseCustomIndicatorFormula(raw, spec)
  assert.deepEqual(parsed.errors, [])
  assert.deepEqual(parsed.spec.outputs.map(output => output.type), [
    'line',
    'histogram',
    'hline',
    'marker',
    'none',
    'cond_bar',
  ])
  assert.deepEqual(customIndicatorReferences(parsed.spec), [
    'custom.custom_xys_lines.out0',
    'custom.custom_xys_lines.out1',
    'custom.custom_xys_lines.out2',
    'custom.custom_xys_lines.out3',
    'custom.custom_xys_lines.bars',
  ])
})

test('表单辅助支持空结构、动态项、深拷贝、ID 归一与图例派生', () => {
  const empty = createEmptyCustomIndicatorSpec()
  assert.match(empty.id, /^my_ind_[a-z0-9]{1,8}$/)
  assert.equal(empty.outputs.length, 1)
  assert.equal(validateCustomIndicatorSpec(empty).valid, false)
  assert.ok(empty.rawFormula.includes('out1:C'))

  assert.deepEqual(createCustomIndicatorVar(2), {key: 'N2', expression: '5'})
  assert.equal(createCustomIndicatorOutput(3).key, 'out3')
  assert.equal(normalizeCustomIndicatorId(' 12 My-Indicator!! '), 'ind_12_my_indicator')
  assert.equal(normalizeCustomIndicatorId('---'), '')

  const cloned = cloneCustomIndicatorSpec(CUSTOM_MULTI_COLOR_VOLUME_TEMPLATE)
  cloned.vars[0].expression = '20'
  cloned.outputs[0].rules[0].legend = '修改后的图例'
  assert.equal(CUSTOM_MULTI_COLOR_VOLUME_TEMPLATE.vars[0].expression, '5')
  assert.equal(CUSTOM_MULTI_COLOR_VOLUME_TEMPLATE.outputs[0].rules[0].legend, '放量阳线')

  const legend = buildCustomIndicatorLegendGuide(CUSTOM_MULTI_COLOR_VOLUME_TEMPLATE.outputs)
  assert.equal(legend.length, 5)
  assert.equal(legend[0].label, '放量阳线')
  assert.equal(legend[0].color, 'up')
})

test('最小 K 线数识别数值参数与 REF，空表达式也有安全下界', () => {
  const spec = cloneCustomIndicatorSpec(CUSTOM_XYS_LINES_TEMPLATE)
  spec.vars = [{key: 'N', expression: '20'}]
  spec.outputs = [{key: 'refline', label: '参照', expression: 'REF(MA(C,N),3)', type: 'line', color: 'muted'}]
  assert.equal(inferCustomIndicatorMinBars(spec), 20)
  spec.vars = []
  spec.outputs = []
  assert.equal(inferCustomIndicatorMinBars(spec), 1)
})
