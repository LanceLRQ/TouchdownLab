import { expect, it } from 'vitest'
import { defaultSkipReentryConfig, SIZIWANG_LZ } from '@/core/reentry/change5Returner'
import { predictSkipTrajectory, skipEntryNavigation } from './skipEntryPredictor'

const config = defaultSkipReentryConfig()
// 固定 EI 导航快照，预报器测试不依赖真值模型。
const nav = skipEntryNavigation({
  t: 15, phase: 'INITIAL_CAPTURE',
  r: { x: 1511948.309, y: 6250607.478, z: -929509.722 },
  v: { x: -4393.13805, y: 1385.18413, z: 9856.77447 },
}, config)

it('独立球面预报贯穿谷底、顶点、双黑障至 10 km AGL', () => {
  expect(nav.h).toBeCloseTo(120_000, 2)
  expect(nav.remainingKm).toBeCloseTo(6650, 1)
  const p = predictSkipTrajectory(nav, config, 60, 1)
  expect(p.escaped).toBe(false)
  expect(p.firstDipAltM).toBeGreaterThan(55_000)
  expect(p.firstDipAltM).toBeLessThan(65_000)
  expect(p.skipApogeeAltM).toBeGreaterThan(100_000)
  expect(p.skipApogeeAltM).toBeLessThan(145_000)
  expect(p.predictedProfile.length).toBeGreaterThanOrEqual(60)
  expect(p.predictedProfile.length).toBeLessThanOrEqual(90)
  const points = p.predictedProfile
  expect(points.filter((point, i) => point.blackout && !points[i - 1]?.blackout)).toHaveLength(2)
  expect(points.every((point, i) => i === 0 || point.t > points[i - 1].t)).toBe(true)
  expect(points.at(-1)).toMatchObject({
    altitudeM: SIZIWANG_LZ.elevation + 10_000, downrangeKm: p.rangeKm, latDeg: p.terminalLatDeg, lonDeg: p.terminalLonDeg,
  })
  expect(predictSkipTrajectory(nav, config, 60, -1).terminalLonDeg).toBeLessThan(p.terminalLonDeg)
})

it('升力向上弹飞，垂直升力为零时高过载近程直接再入', () => {
  expect(predictSkipTrajectory(nav, config, 10, 1).escaped).toBe(true)
  const direct = predictSkipTrajectory(nav, config, 90, 1)
  expect(direct.peakG).toBeGreaterThan(10)
  expect(direct.skipApogeeAltM).toBe(0)
  expect(direct.rangeKm).toBeLessThan(nav.remainingKm / 2)
})
