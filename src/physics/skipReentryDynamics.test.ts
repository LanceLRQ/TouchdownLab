import { describe, expect, it } from 'vitest'
import { DEG, Q, RAD, V } from '@/core/math'
import { CHANGE5_RETURNER_CHUTES, CHANGE5_RETURNER_SPEC as spec, defaultSkipReentryConfig, SIZIWANG_LZ } from '@/core/reentry/change5Returner'
import { altitudeOf, localUp } from './frames'
import { gravityMagnitude } from './gravity'
import { atmosphereAt } from './atmosphere'
import type { ParachuteSystemSpec } from './parachute'
import { buildSkipReentryInitialState, skipEntryAttitude, skipFlightData, stepSkipOrbit } from './skipReentryDynamics'

describe('EI 反向布置与返回器', () => {
  it.each(['ENTRY_120KM', 'SEPARATION_5000KM'] as const)('%s 回到指定 EI 速度与航迹角', startMode => {
    const config = defaultSkipReentryConfig({ startMode, entryFpaOffsetDeg: 0.1 })
    const initial = buildSkipReentryInitialState(config)
    if (startMode === 'ENTRY_120KM') {
      expect(altitudeOf(initial.r)).toBeGreaterThan(135_000)
      expect(altitudeOf(initial.r)).toBeLessThan(140_000)
      expect(initial.entryTimeS).toBe(15)
    } else {
      expect(altitudeOf(stepSkipOrbit(initial, 15).r)).toBeCloseTo(5_000_000, 0)
    }
    let orbit = { r: initial.r, v: initial.v }
    for (let t = 0; t < initial.entryTimeS; t++) orbit = stepSkipOrbit(orbit, Math.min(1, initial.entryTimeS - t))
    expect(altitudeOf(orbit.r)).toBeCloseTo(120_000, 1)
    expect(V.length(orbit.v)).toBeCloseTo(10_880, 3)
    expect(Math.asin(V.dot(localUp(orbit.r), V.normalize(orbit.v))) * RAD).toBeCloseTo(-5.75, 5)
  })

  it('大底与气流保持配平攻角，伞降后舱盖朝上', () => {
    const config = defaultSkipReentryConfig({ startMode: 'ENTRY_120KM' })
    const s = buildSkipReentryInitialState(config)
    const data = skipFlightData(s, config)
    for (const bankDeg of [-80, 0, 115]) {
      const q = skipEntryAttitude({ ...s, bankDeg }, data, 0)
      expect(Q.norm(q)).toBeCloseTo(1, 12)
      const bottom = Q.rotate(q, { x: 0, y: 0, z: -1 })
      expect(V.angleBetween(bottom, data.air)).toBeCloseTo(19 * DEG, 9)
    }
    const hanging = skipEntryAttitude({ ...s, coverSeparated: true }, data, 200)
    expect(V.dot(Q.rotate(hanging, { x: 0, y: 0, z: 1 }), data.up)).toBeCloseTo(1, 9)
  })

  it('两级伞满足既有接口，主伞单独提供足够的高原稳态阻力', () => {
    const chutes: ParachuteSystemSpec = CHANGE5_RETURNER_CHUTES
    expect(chutes.retroCushion).toBeUndefined()
    const [drogue, main] = chutes.stages
    expect(drogue.cutOnNextStage).toBe(true)
    expect(main.referenceArea).toBe(50)
    const h = SIZIWANG_LZ.elevation
    const terminal = Math.sqrt(2 * spec.massKg * gravityMagnitude(h) /
      (atmosphereAt(h).density * main.referenceArea * main.dragCoefficient))
    expect(terminal).toBeGreaterThanOrEqual(9.5)
    expect(terminal).toBeLessThanOrEqual(12.5)
    expect(terminal).toBeLessThanOrEqual(spec.maxTouchdownSpeedMps)
  })
})
