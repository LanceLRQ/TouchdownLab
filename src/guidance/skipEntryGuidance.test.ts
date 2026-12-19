import { expect, it } from 'vitest'
import { defaultSkipReentryConfig } from '@/core/reentry/change5Returner'
import type { SkipReentryState } from '@/core/reentry/types'
import { createSkipEntryGuidance } from './skipEntryGuidance'

const exit: SkipReentryState = {
  t: 135, phase: 'SKIP_EXIT',
  r: { x: 985996.532, y: 6365568.506, z: 162232.568 },
  v: { x: -4189.909, y: 639.324, z: 7090.513 },
  bankDeg: 69, bankRateDegS: 0, heatLoadJpm2: 150e6, coverSeparated: false, drogueInflation: 0, mainInflation: 0,
}

it('跃出段割线与二分解收敛到 1 km 内，兼顾风漂', () => {
  const calm = createSkipEntryGuidance(defaultSkipReentryConfig())(exit)
  const windy = createSkipEntryGuidance(defaultSkipReentryConfig({ windSpeedMps: 15 }))(exit)
  for (const { debug, predictedProfile } of [calm, windy]) {
    expect(debug.iterations).toBeLessThanOrEqual(8)
    expect(Math.abs(debug.predictedRangeErrorKm)).toBeLessThan(1)
    expect(debug.predictedApogeeKm).toBeGreaterThan(100)
    expect(debug.reason).toBeTruthy()
    expect(debug.reasonEn).toBeTruthy()
    expect(predictedProfile.length).toBeGreaterThanOrEqual(60)
  }
  expect(windy.debug.bankCmdDeg).not.toBe(calm.debug.bankCmdDeg)
})

it('近程直接再入取消垂直升力与反转', () => {
  const guide = createSkipEntryGuidance(defaultSkipReentryConfig({ guidanceMode: 'DIRECT_BALLISTIC' }))
  expect(guide(exit).debug).toMatchObject({ bankCmdDeg: 90, iterations: 0, reversalActive: false })
})
