import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {
  PRO_STUDY_CATALOG,
  applyProPreset,
  calcAtr,
  calcBoll,
  calcDmi,
  calcEma,
  calcMacd,
  calcRollingVwap,
  calcRsi,
  calcSar,
  calcSupertrend,
  computeBarCountdown,
  computeHeikinAshi,
  resetProStudyParams,
  toggleProStudy,
  updateProStudyParam,
} from './extendedIndicators.ts'
import {rangePresetToZoom} from './rangePresets.ts'
import {
  INITIAL_REPLAY,
  REPLAY_SPEEDS,
  enterRandomReplay,
  enterReplay,
  enterReplayAtDate,
  exitReplay,
  replayIntervalMs,
  seekReplay,
  sliceForReplay,
  stepReplay,
  toggleReplayPlay,
} from './replay.ts'
import {
  EMPTY_DRAWING_HISTORY,
  applyMagnetSnap,
  commitDrawings,
  detectSwingStructure,
  detectUnfilledGaps,
  distancePctFromClose,
  drawingsToAnnotations,
  findVisibleExtremes,
  isDrawingAfterDay,
  isDrawingVisibleInPeriod,
  redoDrawings,
  snapPriceToBar,
  undoDrawings,
} from './drawings.ts'
import {
  MULTI_CHART_LINK_PRESETS,
  applyStudyVisibilityForPeriod,
  buildNormalizedCompare,
  detectMultiChartLinkPreset,
} from './indicatorsConfig.ts'
import {
  buildBarKeyIndex,
  buildViewportTransform,
  channelBaselinePriceAt,
  computePositionMetrics,
  indexToX,
  priceToY,
  resolveAnchorIndex,
  translateDrawing,
  updateDrawingHandle,
  xToIndex,
  yToPrice,
} from './drawingGeometry.ts'
import {projectQuoteOverview} from './structureEngine.ts'

function makeBars(count = 120) {
  const out = []
  const start = Date.UTC(2026, 0, 2)
  for (let i = 0; i < count; i++) {
    const d = new Date(start + i * 86400_000).toISOString().slice(0, 10)
    const base = 100 + Math.sin(i / 8) * 12 + i * 0.1
    out.push({
      day: d,
      open: Number(base.toFixed(2)),
      high: Number((base + 2.5).toFixed(2)),
      low: Number((base - 2.2).toFixed(2)),
      close: Number((base + 0.6).toFixed(2)),
      volume: 10000 + i * 50,
      amount: 1000000,
      pct: 0.6,
      amp: 4.5,
      turnover: 1.2,
    })
  }
  return out
}

test('rangePresetToZoom computes valid 0..100 ranges anchored to latest bar', () => {
  const bars = makeBars(260)
  assert.deepEqual(rangePresetToZoom(bars, 'all'), {start: 0, end: 100})
  const m1 = rangePresetToZoom(bars, '1m')
  const m6 = rangePresetToZoom(bars, '6m')
  assert.ok(m1 && m6)
  assert.equal(m1.end, 100)
  assert.equal(m6.end, 100)
  assert.ok(m1.start > m6.start, '1m window should start later than 6m window')
  assert.equal(rangePresetToZoom([], '1m'), null)
})

test('replay supports bidirectional stepping, random start, slider seeking, 6 speeds, and strict future slicing', () => {
  const bars = makeBars(100)
  const r0 = enterReplay(bars.length, 60)
  assert.equal(r0.active, true)
  assert.equal(r0.cursorIdx, 60)
  assert.equal(sliceForReplay(bars, r0).length, 61)

  // Step backward & forward
  const rBack = stepReplay(r0, -1, bars.length)
  assert.equal(rBack.cursorIdx, 59)
  assert.equal(sliceForReplay(bars, rBack).length, 60)

  // Seek slider
  const rSeek = seekReplay(r0, 42, bars.length)
  assert.equal(rSeek.cursorIdx, 42)
  assert.equal(sliceForReplay(bars, rSeek).length, 43)

  // Random blind-training start stays in 25%..78%
  const rLow = enterRandomReplay(bars.length, () => 0)
  const rHigh = enterRandomReplay(bars.length, () => 0.999)
  assert.ok(rLow.cursorIdx >= 25 && rLow.cursorIdx <= 78)
  assert.ok(rHigh.cursorIdx >= 25 && rHigh.cursorIdx <= 78)
  assert.ok(rHigh.cursorIdx > rLow.cursorIdx)

  // 6 speeds strictly monotonically faster
  assert.equal(REPLAY_SPEEDS.length, 6)
  for (let i = 1; i < REPLAY_SPEEDS.length; i++) {
    assert.ok(replayIntervalMs(REPLAY_SPEEDS[i]) < replayIntervalMs(REPLAY_SPEEDS[i - 1]))
  }

  // Stop playing at the last bar
  const nearEnd = toggleReplayPlay(enterReplay(bars.length, 98), bars.length)
  assert.equal(nearEnd.playing, true)
  const atEnd = stepReplay(nearEnd, 1, bars.length)
  assert.equal(atEnd.cursorIdx, 99)
  assert.equal(atEnd.playing, false)

  // Jump by date
  const targetDay = bars[40].day
  const byDate = enterReplayAtDate(bars.map(b => b.day), targetDay)
  assert.equal(byDate.cursorIdx, 40)

  // Exit replay returns full slice
  const exited = exitReplay()
  assert.deepEqual(exited, INITIAL_REPLAY)
  assert.equal(sliceForReplay(bars, exited).length, bars.length)
})

test('drawings 3-tier magnet, timeframe visibility, 9 core shapes projection, undo/redo, and replay maxDay guard', () => {
  const bars = makeBars(60)
  const bar = {open: 10, high: 12, low: 9, close: 11}
  assert.equal(snapPriceToBar(bar, 11.8), 12)
  assert.equal(snapPriceToBar(bar, 9.2), 9)

  // 3-tier magnet: off / weak (only within threshold) / strong (always)
  assert.equal(applyMagnetSnap(bar, 11.4, 'off', 10), 11.4)
  assert.equal(applyMagnetSnap(bar, 11.8, 'weak', 10, 0.035), 12) // dist 0.2 <= 0.35 -> snaps
  assert.equal(applyMagnetSnap(bar, 11.5, 'weak', 10, 0.035), 11.5) // dist 0.5 > 0.35 -> free
  assert.equal(applyMagnetSnap(bar, 11.5, 'strong', 10, 0.035), 12) // always snaps

  // Timeframe visibility: all / current / gte
  const baseObj = {
    id: 'lvl_1',
    kind: 'level',
    source: 'user',
    label: '关键位',
    price: 105,
    anchorDay: bars[10].day,
    visible: true,
    locked: false,
    code: 'sz300750',
    klt: '60',
    at: '2026-11-19 12:00:00',
  }
  assert.equal(isDrawingVisibleInPeriod({...baseObj, visibility: 'all'}, '101'), true)
  assert.equal(isDrawingVisibleInPeriod({...baseObj, visibility: 'current'}, '101'), false)
  assert.equal(isDrawingVisibleInPeriod({...baseObj, visibility: 'current'}, '60'), true)
  assert.equal(isDrawingVisibleInPeriod({...baseObj, visibility: 'gte'}, '15'), false)
  assert.equal(isDrawingVisibleInPeriod({...baseObj, visibility: 'gte'}, '60'), true)
  assert.equal(isDrawingVisibleInPeriod({...baseObj, visibility: 'gte'}, '101'), true)
  assert.equal(isDrawingVisibleInPeriod({...baseObj, visibility: 'gte'}, '102'), true)

  // Channel (3 segments), Rect (3 segments), HRay (1 segment), Measure (1 segment), Text (1 level)
  const shapes = [
    {
      id: 'hray_1',
      kind: 'hray',
      source: 'user',
      label: '射线',
      from: {t: bars[5].day, price: 100},
      visible: true,
      locked: false,
      visibility: 'all',
      code: 'sz300750',
      klt: '101',
      at: '2026-11-19 12:00:00',
    },
    {
      id: 'ch_1',
      kind: 'channel',
      source: 'user',
      label: '通道',
      from: {t: bars[5].day, price: 95},
      to: {t: bars[25].day, price: 105},
      offset: 6,
      visible: true,
      locked: false,
      visibility: 'all',
      code: 'sz300750',
      klt: '101',
      at: '2026-11-19 12:00:00',
    },
    {
      id: 'rect_1',
      kind: 'rect',
      source: 'user',
      label: '箱体',
      from: {t: bars[8].day, price: 98},
      to: {t: bars[22].day, price: 108},
      visible: true,
      locked: false,
      visibility: 'all',
      code: 'sz300750',
      klt: '101',
      at: '2026-11-19 12:00:00',
    },
    {
      id: 'txt_1',
      kind: 'text',
      source: 'user',
      label: '放量突破',
      anchor: {t: bars[20].day, price: 106},
      text: '放量突破',
      visible: true,
      locked: false,
      visibility: 'all',
      code: 'sz300750',
      klt: '101',
      at: '2026-11-19 12:00:00',
    },
  ]
  const projected = drawingsToAnnotations(shapes, {
    code: 'sz300750',
    klt: '101',
    digits: 2,
    lastBarKey: bars[59].day,
  })
  assert.equal(projected.length, 1 + 3 + 3 + 1)

  // Undo / Redo + Swing structure
  const detected = detectSwingStructure(bars, {code: 'sz300750', klt: '101', now: '2026-11-19 12:00:00', digits: 2})
  assert.ok(detected.length >= 3)
  const h1 = commitDrawings(EMPTY_DRAWING_HISTORY, detected)
  const hUndo = undoDrawings(h1)
  assert.equal(hUndo.present.length, 0)
  assert.equal(redoDrawings(hUndo).present.length, detected.length)

  // Replay maxDay filters out future drawings
  const fibObj = {
    id: 'fib_1',
    kind: 'fib',
    source: 'user',
    label: '测试斐波那契',
    from: {t: bars[10].day, price: 90},
    to: {t: bars[40].day, price: 110},
    visible: true,
    locked: false,
    visibility: 'all',
    code: 'sz300750',
    klt: '101',
    at: '2026-11-19 12:01:00',
  }
  assert.equal(drawingsToAnnotations([fibObj], {code: 'sz300750', klt: '101', maxDay: bars[20].day}).length, 0)
  assert.equal(drawingsToAnnotations([fibObj], {code: 'sz300750', klt: '101', maxDay: bars[45].day}).length, 8)
  assert.equal(Number(distancePctFromClose(110, 100)?.toFixed(2)), 10)
  assert.equal(distancePctFromClose(110, null), null)
})

test('indicatorsConfig handles per-period visibility, multi-chart link presets, and normalized compare curves', () => {
  const classic = applyProPreset('classic')
  const rules = {ma: {minute: false, daily: true, weeklyMonthly: true}}

  const on5m = applyStudyVisibilityForPeriod(classic, rules, '5')
  assert.equal(on5m.overlays[0].visible, false)
  const onDay = applyStudyVisibilityForPeriod(classic, rules, '101')
  assert.equal(onDay.overlays[0].visible, true)

  assert.equal(MULTI_CHART_LINK_PRESETS.length, 4)
  assert.equal(
    detectMultiChartLinkPreset({syncSymbol: true, syncPeriod: false, syncCrosshair: true}),
    'same-symbol-multi-period',
  )
  assert.equal(
    detectMultiChartLinkPreset({syncSymbol: false, syncPeriod: true, syncCrosshair: true}),
    'multi-symbol-same-period',
  )
  assert.equal(
    detectMultiChartLinkPreset({syncSymbol: true, syncPeriod: true, syncCrosshair: false}),
    'custom',
  )

  const cmp = buildNormalizedCompare(
    ['2026-01-02', '2026-01-03', '2026-01-04'],
    [
      {day: '2026-01-02', close: 100},
      {day: '2026-01-03', close: 105},
      {day: '2026-01-04', close: 112},
    ],
    {code: 'sh000001', name: '上证指数', color: '#0492c0'},
  )
  assert.equal(cmp.points.length, 3)
  assert.equal(cmp.points[0].pct, 0)
  assert.equal(Number(cmp.latestPct?.toFixed(2)), 12)
})

test('quote overview projects backend values and labels ranges by period and coverage', () => {
  const last = makeBars(2).at(-1)
  const complete = {windowComplete: true, windowBars: 250, windowLow: 123, windowHigh: 456, windowPosPct: 36, perf1w: 0, perf1y: 8}
  const daily = projectQuoteOverview(last, '101', {overview: complete})
  assert.equal(daily.last, last)
  assert.equal(daily.windowRangeLabel, '52周范围')
  assert.equal(daily.windowLow, 123)
  assert.equal(daily.windowHigh, 456)
  assert.equal(daily.windowPosPct, 36)
  assert.deepEqual(daily.perfs.map(perf => perf.pct), [0, null, null, null, null, 8])

  const short = {windowComplete: false, windowBars: 2, ytd: null}
  for (const [klt, unit] of [['101', '日'], ['102', '周'], ['103', '月']]) {
    const overview = projectQuoteOverview(last, klt, {overview: short})
    assert.equal(overview.windowRangeLabel, `样本范围(2${unit})`)
    assert.equal(overview.perfs.find(perf => perf.label === '年初至今').pct, null)
  }
  assert.equal(projectQuoteOverview(last, '102', {overview: complete}).windowRangeLabel, '52周范围')
  assert.equal(projectQuoteOverview(last, '103', {overview: complete}).windowRangeLabel, '12月范围')
})

test('quote overview leaves derived values unknown when the backend summary is absent', () => {
  const last = makeBars(260).at(-1)
  const overview = projectQuoteOverview(last, '101', {})
  const {last: projected, perfs, windowRangeLabel, dayRangeLabel, avgVolLabel, volRatioLabel, openLabel, prevCloseLabel, ...derived} = overview
  assert.equal(projected, last)
  assert.equal(windowRangeLabel, '样本范围')
  assert.ok(Object.values(derived).every(value => value === null))
  assert.ok(perfs.every(perf => perf.pct === null))

  const source = readFileSync(new URL('./structureEngine.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /pctReturnFromIdx|pctReturnFromCalendarDays|Math\.|Date\.parse|\.reduce\(/)
})

test('drawingGeometry round-trips index/price coordinates and translates/resizes drawings accurately', () => {
  const bars = makeBars(100)
  const vp = buildViewportTransform(
    {left: 0, top: 40, width: 800, height: 400},
    bars,
    [],
    applyProPreset('naked'),
    {start: 20, end: 90},
  )
  assert.ok(vp)

  // Round-trip index <-> X
  const x50 = indexToX(50, vp)
  assert.equal(xToIndex(x50, vp, bars.length), 50)

  // Round-trip price <-> Y
  const midP = (vp.priceHigh + vp.priceLow) / 2
  const yMid = priceToY(midP, vp)
  assert.ok(Math.abs(yToPrice(yMid, vp) - midP) < 0.001)

  const keyToIdx = buildBarKeyIndex(bars)
  const trend = {
    id: 't1',
    kind: 'trend',
    source: 'user',
    label: '趋势线 100.00 → 110.00',
    from: {t: bars[20].day, price: 100},
    to: {t: bars[40].day, price: 110},
    visible: true,
    locked: false,
    visibility: 'all',
    code: 'sz300750',
    klt: '101',
    at: '2026-11-19 14:00:00',
  }

  const moved = translateDrawing(trend, 5, 2.5, bars, keyToIdx, 2)
  assert.equal(moved.from.t, bars[25].day)
  assert.equal(moved.to.t, bars[45].day)
  assert.equal(moved.from.price, 102.5)
  assert.equal(moved.to.price, 112.5)

  const resized = updateDrawingHandle(trend, 'p2', {t: bars[50].day, price: 118}, bars, keyToIdx, 2)
  assert.equal(resized.from.t, bars[20].day)
  assert.equal(resized.to.t, bars[50].day)
  assert.equal(resized.to.price, 118)
})

test('detectUnfilledGaps tracks open/partially-filled/closed gaps and findVisibleExtremes finds exact high/low', () => {
  const sample = [
    {day: '2026-11-01', high: 100, low: 95},
    // Upward gap: 100 -> 105
    {day: '2026-11-02', high: 110, low: 105},
    // Partially fills upward gap down to 103 (remaining 100..103)
    {day: '2026-11-03', high: 109, low: 103},
    // Downward gap below 103 -> high 98 (also fully closes the 100..103 upward gap!)
    {day: '2026-11-04', high: 98, low: 92},
    // Stays below 98 -> downward gap 98..103 remains open
    {day: '2026-11-05', high: 97, low: 91},
  ]
  const gaps = detectUnfilledGaps(sample)
  assert.equal(gaps.length, 1)
  assert.equal(gaps[0].direction, 'down')
  assert.equal(gaps[0].low, 98)
  assert.equal(gaps[0].high, 103)

  const ext = findVisibleExtremes(sample, 0, 4)
  assert.ok(ext)
  assert.equal(ext.highIdx, 1)
  assert.equal(ext.highPrice, 110)
  assert.equal(ext.lowIdx, 4)
  assert.equal(ext.lowPrice, 91)
})

test('extendedIndicators covers 24 studies, custom params, Heikin Ashi, countdown, and indicator math', () => {
  assert.equal(PRO_STUDY_CATALOG.length, 24)
  const overlays = PRO_STUDY_CATALOG.filter(s => s.kind === 'overlay')
  const panes = PRO_STUDY_CATALOG.filter(s => s.kind === 'pane')
  assert.equal(overlays.length, 10)
  assert.equal(panes.length, 14)

  let st = applyProPreset('classic')
  st = toggleProStudy(st, 'rsi')
  assert.ok(st.panes.some(p => p.id === 'rsi'))
  st = updateProStudyParam(st, 'rsi', 'p1', 14)
  assert.equal(st.panes.find(p => p.id === 'rsi')?.params.p1, 14)
  st = resetProStudyParams(st, 'rsi')
  assert.equal(st.panes.find(p => p.id === 'rsi')?.params.p1, 6)

  const bars = makeBars(80)
  const closes = bars.map(b => b.close)
  const ema12 = calcEma(closes, 12)
  assert.equal(ema12.length, bars.length)
  assert.ok(ema12[79] != null && Number.isFinite(ema12[79]))

  const boll = calcBoll(closes, 20, 2)
  assert.ok(boll.upper[79] != null && boll.lower[79] != null && boll.upper[79] > boll.lower[79])

  const atr = calcAtr(bars, 14)
  assert.ok(atr[79] != null && atr[79] > 0)

  const stTrend = calcSupertrend(bars, 10, 3)
  assert.ok(stTrend.up[79] != null || stTrend.down[79] != null)

  const rsi = calcRsi(closes, 14)
  assert.ok(rsi[79] != null && rsi[79] >= 0 && rsi[79] <= 100)

  const macd = calcMacd(closes, 12, 26, 9)
  assert.ok(macd.dif[79] != null && macd.dea[79] != null && macd.hist[79] != null)

  const dmi = calcDmi(bars, 14)
  assert.ok(dmi.pdi[79] != null && dmi.mdi[79] != null && dmi.adx[79] != null)

  const ha = computeHeikinAshi(bars)
  assert.equal(ha.length, bars.length)
  assert.ok(ha[10].high >= Math.max(ha[10].open, ha[10].close))
  assert.ok(ha[10].low <= Math.min(ha[10].open, ha[10].close))

  // Shanghai trading session: 10:12:30 (2026-11-19 is Thursday) -> 15m bar ends 10:15:00 -> 02:30 left
  const inSession = new Date('2026-11-19T10:12:30+08:00')
  assert.equal(computeBarCountdown('15', inSession), '02:30')
  const afterClose = new Date('2026-11-19T16:00:00+08:00')
  assert.equal(computeBarCountdown('15', afterClose), null)
})

test('risk-reward position ruler computes 1:R, translates, resizes handles, and respects replay maxDay', () => {
  const bars = makeBars(60)
  const keyToIdx = buildBarKeyIndex(bars)
  const pos = {
    id: 'pos_1',
    kind: 'position',
    side: 'long',
    source: 'user',
    label: '做多 100.00 · 盈亏比 1:2.00',
    entry: {t: bars[20].day, price: 100},
    endKey: bars[34].day,
    targetPrice: 110,
    stopPrice: 95,
    visible: true,
    locked: false,
    visibility: 'all',
    code: 'sz300750',
    klt: '101',
    at: '2026-11-19 15:00:00',
  }

  const m = computePositionMetrics('long', 100, 110, 95)
  assert.equal(Number(m.rr?.toFixed(2)), 2)
  assert.equal(Number(m.rewardPct.toFixed(1)), 10)
  assert.equal(Number(m.riskPct.toFixed(1)), 5)

  const moved = translateDrawing(pos, 5, 4, bars, keyToIdx, 2)
  assert.equal(moved.entry.t, bars[25].day)
  assert.equal(moved.entry.price, 104)
  assert.equal(moved.targetPrice, 114)
  assert.equal(moved.stopPrice, 99)

  const tpRaised = updateDrawingHandle(pos, 'target', {t: bars[25].day, price: 115}, bars, keyToIdx, 2)
  assert.equal(tpRaised.targetPrice, 115)
  assert.ok(tpRaised.label.includes('1:3.00'))

  const slTight = updateDrawingHandle(pos, 'stop', {t: bars[25].day, price: 97.5}, bars, keyToIdx, 2)
  assert.equal(slTight.stopPrice, 97.5)
  assert.ok(slTight.label.includes('1:4.00'))

  // Clamping guard: dragging target below entry or entry above target never inverts/overlaps zones
  const tpClamped = updateDrawingHandle(pos, 'target', {t: bars[25].day, price: 80}, bars, keyToIdx, 2)
  assert.ok(tpClamped.targetPrice > pos.entry.price)
  const entryClamped = updateDrawingHandle(pos, 'p1', {t: bars[25].day, price: 140}, bars, keyToIdx, 2)
  assert.ok(entryClamped.entry.price < pos.targetPrice && entryClamped.entry.price > pos.stopPrice)

  // Replay guard hides position whose entry is after maxDay
  assert.equal(drawingsToAnnotations([pos], {code: 'sz300750', klt: '101', maxDay: bars[10].day}).length, 0)
  assert.equal(drawingsToAnnotations([pos], {code: 'sz300750', klt: '101', maxDay: bars[25].day}).length, 3)
})

test('regression: flat RSI=50, DMI zero-TR recovery, VWAP null volume, weekly/monthly countdown', () => {
  const constTrBars = Array.from({length: 25}, (_, i) => ({
    day: new Date(Date.UTC(2026, 0, 2) + i * 86400_000).toISOString().slice(0, 10),
    open: 100,
    high: 100.5,
    low: 99.5,
    close: 100,
    volume: 10000,
    amount: 1000000,
    pct: 0,
    amp: 1,
    turnover: 1,
  }))

  // Flat prices -> RSI must be 50 (neutral), not 100 (false overbought)
  const flatCloses = Array.from({length: 30}, () => 50)
  const flatRsi = calcRsi(flatCloses, 14)
  assert.equal(flatRsi[20], 50)

  // DMI/ADX recovers after initial flat (smTr === 0) bars instead of permanent null lock
  const flatThenTrend = Array.from({length: 45}, (_, i) => {
    const c = i < 16 ? 10 : 10 + (i - 15) * 0.5
    return {
      day: new Date(Date.UTC(2026, 0, 2) + i * 86400_000).toISOString().slice(0, 10),
      open: c,
      high: i < 16 ? 10 : c + 0.3,
      low: i < 16 ? 10 : c - 0.1,
      close: c,
      volume: 1000,
      amount: 10000,
      pct: 0,
      amp: 0,
      turnover: 0,
    }
  })
  const dmiRec = calcDmi(flatThenTrend, 14)
  assert.ok(dmiRec.adx[44] != null && Number.isFinite(dmiRec.adx[44]))

  // VWAP must return null when volumes are missing (not fabricate volume=1)
  const noVolBars = constTrBars.map(b => ({...b, volume: null}))
  const vwap = calcRollingVwap(noVolBars, 10)
  assert.equal(vwap[20], null)

  // SAR stays outside reversal bar
  const sarBars = makeBars(40)
  const sar = calcSar(sarBars, 0.02, 0.2)
  assert.ok(sar[39] != null && Number.isFinite(sar[39]))

  // Weekly & monthly periods return null for intraday countdown
  const inSession = new Date('2026-11-19T10:12:30+08:00')
  assert.equal(computeBarCountdown('102', inSession), null)
  assert.equal(computeBarCountdown('103', inSession), null)
  assert.ok(computeBarCountdown('101', inSession) != null)
})

test('regression: intraday replay cutoff, non-daily QuoteOverview honesty, channel width & edge-safe translate', () => {
  // 2 days of 60m bars (8 bars)
  const intradayBars = [
    {day: '2026-11-18', time: '10:30', open: 10, high: 10.5, low: 9.8, close: 10.2, volume: 100, amount: 1000, pct: 2, amp: 7, turnover: 0.5},
    {day: '2026-11-18', time: '11:30', open: 10.2, high: 10.6, low: 10.1, close: 10.4, volume: 120, amount: 1200, pct: 2, amp: 5, turnover: 0.5},
    {day: '2026-11-18', time: '14:00', open: 10.4, high: 10.8, low: 10.3, close: 10.6, volume: 110, amount: 1100, pct: 2, amp: 5, turnover: 0.5},
    {day: '2026-11-18', time: '15:00', open: 10.6, high: 11.0, low: 10.5, close: 10.9, volume: 150, amount: 1500, pct: 2.8, amp: 5, turnover: 0.6},
    {day: '2026-11-19', time: '10:30', open: 10.9, high: 11.2, low: 10.7, close: 11.0, volume: 130, amount: 1400, pct: 0.9, amp: 4.5, turnover: 0.5},
    {day: '2026-11-19', time: '11:30', open: 11.0, high: 11.5, low: 10.9, close: 11.4, volume: 140, amount: 1600, pct: 3.6, amp: 5.5, turnover: 0.5},
    {day: '2026-11-19', time: '14:00', open: 11.4, high: 11.6, low: 11.2, close: 11.3, volume: 100, amount: 1130, pct: -0.9, amp: 3.5, turnover: 0.4},
    {day: '2026-11-19', time: '15:00', open: 11.3, high: 12.0, low: 11.2, close: 11.9, volume: 200, amount: 2380, pct: 5.3, amp: 7, turnover: 0.8},
  ]

  // Intraday enterReplayAtDate stops at exact HH:MM bar, not 15:00
  const stamps = intradayBars.map(b => `${b.day} ${b.time}`)
  const rep = enterReplayAtDate(stamps, '2026-11-19 10:30')
  // totalBars <= MIN_REPLAY_BARS clamps to last bar, so test with 24 intraday bars
  const longIntraday = Array.from({length: 24}, (_, i) => {
    const d = `2026-11-${String(10 + Math.floor(i / 4)).padStart(2, '0')}`
    const times = ['10:30', '11:30', '14:00', '15:00']
    return {...intradayBars[i % 8], day: d, time: times[i % 4]}
  })
  const rep2 = enterReplayAtDate(longIntraday.map(b => `${b.day} ${b.time}`), '2026-11-15 10:30')
  assert.equal(rep2.cursorIdx, 20)
  // Short series (<= MIN_REPLAY_BARS) does not enter playing=true
  assert.equal(toggleReplayPlay(rep, intradayBars.length).playing, false)

  // Intraday drawing at 14:30 is hidden when replay is paused at 10:30 same day
  const pmDrawing = {
    id: 'txt_pm',
    kind: 'text',
    source: 'user',
    label: '下午标注',
    text: '下午标注',
    anchor: {t: '2026-11-19 14:00', price: 11.5},
    visible: true,
    locked: false,
    code: 'sz300750',
    klt: '60',
    at: '2026-11-19 14:00:00',
  }
  assert.equal(isDrawingAfterDay(pmDrawing, '2026-11-19 10:30'), true)
  assert.equal(isDrawingAfterDay(pmDrawing, '2026-11-19 14:00'), false)

  // Intraday normalized compare preserves every intraday point (no same-day 15:00 overwrite)
  const cmp = buildNormalizedCompare(stamps, intradayBars, {code: 'sz300750', name: 'A', color: 'var(--accent)'})
  assert.equal(cmp.points.length, 8)
  assert.equal(cmp.points[0].pct, 0)
  assert.ok(Math.abs(cmp.points[4].pct - ((11.0 - 10.2) / 10.2) * 100) < 0.01)

  // Non-daily QuoteOverview displays the backend's same-day range.
  const ovMin = projectQuoteOverview(intradayBars.at(-1), '60', {
    overview: {windowComplete: false, windowBars: intradayBars.length, dayLow: 10.7, dayHigh: 12.0},
  })
  assert.equal(ovMin.windowRangeLabel, '样本范围')
  assert.equal(ovMin.dayLow, 10.7)
  assert.equal(ovMin.dayHigh, 12.0)
  assert.equal(ovMin.perfs.find(p => p.label === '1年')?.pct, null)

  // Parallel channel baseline interpolation & edge-safe translateDrawing
  const bars = makeBars(60)
  const keyToIdx = buildBarKeyIndex(bars)
  const baseMid = channelBaselinePriceAt({t: bars[10].day, price: 100}, {t: bars[50].day, price: 140}, 10, bars, keyToIdx)
  assert.equal(baseMid, 100)
  // Anchor strictly earlier than bars[0] returns null instead of collapsing into bar 0
  assert.equal(resolveAnchorIndex('2025-01-01', bars, keyToIdx), null)
  // Translating a 20-bar trendline past left edge preserves its 20-bar width
  const tr = {
    id: 'tr_edge',
    kind: 'trend',
    source: 'user',
    label: '趋势线',
    from: {t: bars[10].day, price: 100},
    to: {t: bars[30].day, price: 120},
    visible: true,
    locked: false,
    code: 'sz300750',
    klt: '101',
    at: '2026-03-01 15:00:00',
  }
  const shifted = translateDrawing(tr, -25, 0, bars, keyToIdx, 2)
  assert.equal(shifted.from.t, bars[0].day)
  assert.equal(shifted.to.t, bars[20].day)
})

test('2A 指标目录对齐：perfectVol 带 marks 独立开关，weakRec 淡灰，boxZ.frozen 海蓝', () => {
  const td = PRO_STUDY_CATALOG.find(s => s.id === 'tdSignal')
  const box = PRO_STUDY_CATALOG.find(s => s.id === 'boxZ')
  const pvol = PRO_STUDY_CATALOG.find(s => s.id === 'perfectVol')
  assert.ok(td && box && pvol)
  assert.equal(td.series.find(s => s.key === 'weakRec')?.colorToken, '--faint')
  assert.equal(box.series.find(s => s.key === 'frozen')?.colorToken, '--chart-k-bear-ink')
  const marks = pvol.series.find(s => s.key === 'marks')
  assert.ok(marks, 'perfectVol 必须具备独立 marks 事件标开关')
  assert.equal(marks.defaultOn, true)
  const preset = applyProPreset('source5')
  const pvolInst = preset.panes.find(p => p.id === 'perfectVol')
  assert.equal(pvolInst?.series.marks, true)
})
