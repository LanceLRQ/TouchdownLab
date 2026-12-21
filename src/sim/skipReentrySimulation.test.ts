import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Q, V } from '@/core/math'
import { defaultSkipReentryConfig, SIZIWANG_LZ } from '@/core/reentry/change5Returner'
import type { SkipReentryEvent } from '@/core/reentry/types'
import { eciVectorToEnu } from '@/physics/frames'
import { createSkipReentrySimulation } from './skipReentrySimulation'

it('核心无非确定性时钟或随机源，制导和控制只依赖基础层', () => {
  for (const dir of ['core/reentry', 'physics', 'guidance', 'control', 'sim']) {
    const root = new URL('../' + dir + '/', import.meta.url)
    for (const name of readdirSync(root)) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue
      if (dir !== 'core/reentry' && !/^(skipEntry|skipReentry|heating|reentryAtmosphere)/.test(name)) continue
      const source = readFileSync(new URL(name, root), 'utf8')
      expect(source).not.toMatch(/Math\.random|Date\.now|performance\.now/)
      if (dir === 'guidance' || dir === 'control') expect(source).not.toMatch(/(?:@|\.\.)\/physics\//)
    }
  }
})

const config = defaultSkipReentryConfig()

describe.each(['SEPARATION_5000KM', 'ENTRY_120KM'] as const)('%s 标称闭环', startMode => {
  it('双峰、双黑障、两级伞与四子王旗回收', () => {
    const start = process.hrtime.bigint()
    const sim = createSkipReentrySimulation({ ...config, startMode })
    sim.stepBy(4000)
    const ms = Number(process.hrtime.bigint() - start) / 1e6
    const { state, events, extrema, telemetry, decisions, derived } = sim
    const find = (code: SkipReentryEvent['code']) => events.find(e => e.code === code)!
    expect(ms).toBeLessThan(300)
    if (startMode === 'SEPARATION_5000KM') {
      expect(find('SEPARATION').t).toBe(15)
      expect(find('SEPARATION').altitudeM).toBeCloseTo(5_000_000, 0)
      expect(find('AVOIDANCE_BURN').t).toBe(35)
      expect(find('ENTRY_INTERFACE').t).toBeGreaterThan(1100)
    } else {
      expect(find('ENTRY_INTERFACE').t).toBe(15)
      expect(sim.orbiter).toBeNull()
    }
    expect(find('ENTRY_INTERFACE').altitudeM).toBeCloseTo(120_000, 1)
    expect(extrema.firstDipAltM).toBeGreaterThan(57_000)
    expect(extrema.firstDipAltM).toBeLessThan(63_000)
    expect(extrema.skipApogeeAltM).toBeGreaterThan(105_000)
    expect(extrema.skipApogeeAltM).toBeLessThan(135_000)
    expect(extrema.firstPeakG).toBeGreaterThan(4.2)
    expect(extrema.firstPeakG).toBeLessThan(5.5)
    expect(extrema.secondPeakG).toBeGreaterThan(3.2)
    expect(extrema.secondPeakG).toBeLessThan(4.8)
    expect(extrema.peakHeatFluxWpm2).toBeGreaterThan(2e6)
    expect(extrema.blackoutSegments).toHaveLength(2)
    const [first, second] = extrema.blackoutSegments
    expect(first.startS).toBeLessThan(find('FIRST_DIP').t)
    expect(first.endS).toBeGreaterThan(find('FIRST_DIP').t)
    expect(first.endS).toBeLessThan(find('SKIP_EXIT').t)
    expect(find('SKIP_APOGEE').t).toBeLessThan(find('SECOND_ENTRY').t)
    expect(second.startS).toBeGreaterThan(find('SECOND_ENTRY').t)
    expect(second.endS).toBeGreaterThan(second.startS)
    const arc = telemetry.filter(p => p.phase === 'KEPLER_ARC')
    expect(arc.length).toBeGreaterThan(0)
    expect(arc.every(p => !p.blackout)).toBe(true)
    expect(decisions.some(d => d.phase === 'KEPLER_ARC' && Math.abs(d.bankCmdDeg) >= 10)).toBe(true)
    expect(decisions.every(d => d.iterations <= 8 && Math.abs(d.predictedRangeErrorKm) < 1)).toBe(true)
    const reversals = decisions.filter(d => d.reversalActive)
    expect(reversals.length).toBeGreaterThan(1)
    for (let i = 1; i < reversals.length; i++) {
      expect(reversals[i].t - reversals[i - 1].t).toBeGreaterThanOrEqual(25)
      expect(reversals[i].bankCmdDeg * reversals[i - 1].bankCmdDeg).toBeLessThan(0)
    }
    expect(find('COVER_SEPARATION').t).toBe(find('DROGUE_DEPLOY').t)
    expect(find('DROGUE_CUT').t).toBe(find('MAIN_DEPLOY').t)
    expect(find('DROGUE_DEPLOY').altitudeM - SIZIWANG_LZ.elevation).toBeCloseTo(10_000, -1)
    expect(find('MAIN_DEPLOY').altitudeM - SIZIWANG_LZ.elevation).toBeCloseTo(5000, -1)
    expect(telemetry.some(p => p.drogueInflation === 1 && p.mainInflation === 0)).toBe(true)
    expect(telemetry.every(p => p.mainInflation === 0 || p.drogueInflation === 0)).toBe(true)
    expect(telemetry.find(p => p.phase === 'DROGUE_DESCENT')!.distanceToTargetKm).toBeLessThan(3)
    expect(state.mainInflation).toBe(1)
    expect(derived.altitudeAglM).toBeCloseTo(0, 4)
    expect(-derived.verticalSpeedMps).toBeGreaterThan(10)
    expect(-derived.verticalSpeedMps).toBeLessThan(12)
    expect(derived.downrangeKm).toBeGreaterThan(6500)
    expect(derived.downrangeKm).toBeLessThan(6800)
    expect(derived.distanceToTargetKm).toBeLessThan(3)
    expect(state.phase).toBe('TOUCHDOWN')
    expect(sim.outcome).toBe('SAFE_TOUCHDOWN')
  })
})

it('滚转推力区分加速、匀速和反向制动，开伞后关机', () => {
  const sim = createSkipReentrySimulation({ ...config, startMode: 'ENTRY_120KM' })
  sim.stepBy(15.1)
  expect(sim.renderFrame().rcsThrottle).toBeCloseTo(1)
  sim.stepBy(2)
  expect(sim.renderFrame().rcsThrottle).toBeCloseTo(0)
  sim.stepBy(.5)
  expect(sim.state.bankRateDegS).toBeGreaterThan(0)
  expect(sim.renderFrame().rcsThrottle).toBeCloseTo(-1)
  sim.stepBy(sim.estimatedSchedule.drogueS - sim.state.t + .2)
  const descent = sim.renderFrame()
  expect(descent.rcsThrottle).toBe(0)
  expect(descent.deploymentS).toBeCloseTo(.2)
})

it('分离推开、点火、底影与预报快照均按仿真时间推进', () => {
  const sim = createSkipReentrySimulation(config)
  sim.stepBy(15)
  expect(V.length(sim.orbiter!.relativeVelocityEci)).toBeCloseTo(0.6, 7)
  sim.stepBy(20)
  expect(V.length(sim.orbiter!.relativePositionEci)).toBeCloseTo(12, 1)
  expect(sim.orbiter!.thrustN).toBeGreaterThan(0)
  const orbiter = sim.orbiter!
  expect(orbiter.relativePositionEnu).toEqual(eciVectorToEnu(orbiter.relativePositionEci, SIZIWANG_LZ, 35))
  expect(orbiter.relativeVelocityEnu).toEqual(eciVectorToEnu(orbiter.relativeVelocityEci, SIZIWANG_LZ, 35))
  const schedule = sim.estimatedSchedule
  sim.stepBy(schedule.entryInterfaceS - 35 + 120)
  const frame = sim.renderFrame()
  expect(frame.phase).toBe('SKIP_EXIT')
  expect(frame.orbiter!.thrustN).toBe(0)
  expect(Q.norm(frame.attitudeEci)).toBeCloseTo(1)
  expect(Q.norm(frame.attitudeEnu)).toBeCloseTo(1)
  expect(V.length(frame.airflowDirectionEci)).toBeCloseTo(1)
  expect(V.length(frame.airflowDirectionEnu)).toBeCloseTo(1, 10)
  expect(V.dot(frame.airflowDirectionEnu, V.normalize(frame.velocityEnu))).toBeGreaterThan(.999)
  const base = { x: 0, y: 0, z: -1 }
  const bottom = Q.rotate(frame.attitudeEnu, base)
  expect(V.length(V.sub(bottom, eciVectorToEnu(Q.rotate(frame.attitudeEci, base), SIZIWANG_LZ, frame.t)))).toBeLessThan(1e-12)
  expect(Math.acos(V.dot(bottom, frame.airflowDirectionEnu)) * 180 / Math.PI).toBeCloseTo(19, 8)
  expect(frame.charProgress).toBeGreaterThan(0)
  expect(frame.predictedProfile.length).toBeGreaterThanOrEqual(60)
  expect(frame.predictedProfile.at(-1)!.altitudeM).toBeCloseTo(11_050)
  expect(frame.nominalProfile.at(-1)!.t).toBeCloseTo(schedule.touchdownS)
  sim.stepBy(schedule.mainChuteS + 10 - frame.t)
  const descent = sim.renderFrame()
  expect(descent.mainInflation).toBe(1)
  expect(Q.rotate(descent.attitudeEnu, { x: 0, y: 0, z: 1 }).z).toBeGreaterThan(.99999)
  sim.stepBy(3000)
  expect(frame.extrema.blackoutSegments[0].endS).toBeNull()
  expect(sim.renderFrame().charProgress).toBeGreaterThan(frame.charProgress)
})

it('同配置重复与 30 fps 分帧运行逐位一致', () => {
  const reference = createSkipReentrySimulation(config)
  reference.stepBy(4000)
  for (const dt of [4000, 1 / 30]) {
    const sim = createSkipReentrySimulation(config)
    for (let i = 0; i < 4000 / dt && !sim.outcome; i++) sim.stepBy(dt)
    expect(sim.state).toStrictEqual(reference.state)
    expect(sim.extrema).toStrictEqual(reference.extrema)
    expect(sim.events).toStrictEqual(reference.events)
    expect(sim.decisions).toStrictEqual(reference.decisions)
    expect(sim.telemetry).toStrictEqual(reference.telemetry)
  }
})

it.each([[0.9, 'SKIP_ESCAPE'], [-1.6, 'OVERLOAD_EXCEEDED']] as const)('再入角偏差 %s° 失稳', (entryFpaOffsetDeg, outcome) => {
  const sim = createSkipReentrySimulation({ ...config, entryFpaOffsetDeg })
  sim.stepBy(4000)
  expect(sim.outcome).toBe(outcome)
  expect(sim.state.phase).toBe('FAILED')
  if (entryFpaOffsetDeg > 0) {
    expect(sim.decisions[0].bankCmdDeg).toBeGreaterThanOrEqual(130)
    expect(sim.derived.altitudeM).toBeGreaterThanOrEqual(300_000)
  } else expect(sim.extrema.peakGLoad).toBeGreaterThan(10)
})

it('直接再入无跃出，实际过载显著高于跳跃再入', () => {
  const skip = createSkipReentrySimulation(config)
  const direct = createSkipReentrySimulation({ ...config, guidanceMode: 'DIRECT_BALLISTIC' })
  skip.stepBy(4000)
  direct.stepBy(4000)
  expect(direct.events.some(e => e.code === 'SKIP_EXIT')).toBe(false)
  expect(direct.extrema.skipApogeeAltM).toBeLessThanOrEqual(direct.extrema.firstDipAltM + 5000)
  expect(direct.extrema.peakGLoad).toBeGreaterThanOrEqual(9)
  expect(direct.extrema.peakGLoad).toBeLessThanOrEqual(14)
  expect(direct.extrema.peakGLoad - skip.extrema.peakGLoad).toBeGreaterThan(3)
  expect(direct.outcome).toBe('OVERLOAD_EXCEEDED')
})

it('按闹钟逐段推进，开伞与插值触地在对应时刻即可观察', () => {
  const sim = createSkipReentrySimulation(config)
  const schedule = sim.estimatedSchedule
  sim.stepBy(schedule.drogueS)
  expect.soft(sim.state.phase).toBe('DROGUE_DESCENT')
  sim.stepBy(schedule.mainChuteS - schedule.drogueS)
  expect.soft(sim.state.phase).toBe('MAIN_CHUTE_DESCENT')
  sim.stepBy(schedule.touchdownS - schedule.mainChuteS)
  expect(sim.state.phase).toBe('TOUCHDOWN')
  expect(sim.state.t).toBeCloseTo(schedule.touchdownS, 8)
})
