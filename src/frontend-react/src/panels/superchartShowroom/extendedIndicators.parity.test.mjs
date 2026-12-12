import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import * as chart from './extendedIndicators.ts'

// Deterministic integer-step OHLCV fixture shared with Go backend/screener
// cross-language parity verification for the 24 frontend customizable studies.
export function extendedParityFixture(count = 280) {
  let previous = 1000
  return Array.from({length: count}, (_, i) => {
    const delta = i < 15 ? -2 : i < 40 ? (i % 2 ? 2 : -2)
      : i === 40 ? 45 : i < 85 ? 14 : i < 110 ? -17 : i === 110 ? 35
      : i < 140 ? (i % 2 || i === 134 ? 7 : -5) : i < 167 ? 17
      : i < 198 ? -9 : i < 223 ? 24
      : i < 245 ? (i % 2 ? 1 : -1) : i === 245 ? 55
      : i < 262 ? 18 : i % 5 < 3 ? -7 : 9
    const close = previous + delta
    const open = i === 45 || i === 134 ? close + 7 : previous + Math.trunc(delta / 4)
    const high = Math.max(open, close) + 8
    const low = Math.min(open, close) - 8
    const onePrice = i === 31
    const rawFactor = i < 134 ? 2 : 1
    const volume = i === 6 ? null
      : (1000 + (i % 5) * 40) * (i === 40 ? 4 : i === 245 ? 12 : i > 245 && i < 264 ? 5
        : i === 84 || i === 110 ? 3 : i === 85 ? 6 : 1)
    const turnover = i === 20 ? null : i < 120 ? 7.5 : i < 168 ? 4.8 : i < 223 ? 2.9 : 2.05
    const amount = i === 3 || volume == null ? null : volume * (close - 3) * rawFactor
    const rawClose = close * rawFactor / 100
    const adjustedClose = i === 134 ? (close + 8) / 100 : close / 100
    const row = {
      open: (onePrice ? close : i === 134 ? close - 7 : open) / 100,
      high: (onePrice ? close : high) / 100,
      low: (onePrice ? close : low) / 100,
      close: adjustedClose,
      rawOpen: (onePrice ? close : open) * rawFactor / 100,
      rawHigh: (onePrice ? close : high) * rawFactor / 100,
      rawLow: (onePrice ? close : low) * rawFactor / 100,
      rawClose,
      preClose: previous * rawFactor / 100,
      volume, amount, turnover,
      avgPrice: amount == null ? null : (amount / (100 * volume)) * (adjustedClose / rawClose),
    }
    previous = close
    return row
  })
}

function extendedVectors(bars) {
  const closes = bars.map(b => b.close)
  const vectors = {'obv()': chart.calcObv(bars).obv}
  for (const custom of [false, true]) {
    const n = custom ? [5] : []
    const bbi = custom ? [2, 4, 6, 8] : []
    const sar = custom ? [0.04, 0.3] : []
    const supertrend = custom ? [5, 2] : []
    const set = (name, values, args = n) => { vectors[`${name}(${args.join(',')})`] = values }
    const donchian = chart.calcDonchian(bars, ...n)
    const trend = chart.calcSupertrend(bars, ...supertrend)
    const dmi = chart.calcDmi(bars, ...n)
    set('vwap', chart.calcRollingVwap(bars, ...n))
    set('bbi', chart.calcBbi(closes, ...bbi), bbi)
    set('donchian_up', donchian.upper)
    set('donchian_mid', donchian.mid)
    set('donchian_dn', donchian.lower)
    set('sar', chart.calcSar(bars, ...sar), sar)
    set('supertrend', trend.up.map((up, i) => up ?? trend.down[i]), supertrend)
    set('supertrend_dir', trend.up.map((up, i) => up != null ? 1 : trend.down[i] != null ? -1 : null), supertrend)
    set('wr', chart.calcWr(bars, ...n))
    set('cci', chart.calcCci(bars, ...n))
    set('atr', chart.calcAtr(bars, ...n))
    set('dmi_pdi', dmi.pdi)
    set('dmi_mdi', dmi.mdi)
    set('dmi_adx', dmi.adx)
    set('bias', chart.calcBias(closes, ...n))
    set('roc', chart.calcRoc(closes, ...n).roc)
    set('vr', chart.calcVr(bars, ...n))
  }
  return vectors
}

const bars = extendedParityFixture(280)
if (process.argv.includes('--golden-json')) {
  process.stdout.write(JSON.stringify({bars, extended: extendedVectors(bars)}))
} else {
  test('the standalone Go module uses the current TypeScript parity vectors', () => {
    const fixture = new URL('../../../../studies/testdata/extended_indicators.json', import.meta.url)
    assert.deepEqual(JSON.parse(readFileSync(fixture, 'utf8')), {bars, extended: extendedVectors(bars)})
  })
  test('extendedIndicators golden vectors stay finite and aligned with bar count', () => {
    const vectors = extendedVectors(bars)
    assert.ok(Object.keys(vectors).length >= 30)
    for (const [expr, values] of Object.entries(vectors)) {
      assert.equal(values.length, bars.length, `${expr} length`)
      assert.ok(values.some(v => v != null && Number.isFinite(v)), `${expr} has valid points`)
    }
  })
}
