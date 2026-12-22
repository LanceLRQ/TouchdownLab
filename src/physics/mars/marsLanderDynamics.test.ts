import { describe, expect, it } from 'vitest'
import { G0 } from '@/core/constants'
import { TIANWEN1_SPEC as spec } from '@/core/mars/tianwen1Spec'
import type { MarsLanderState } from '@/core/mars/types'
import { DEG, Q, V } from '@/core/math'
import { createFlatPadTerrain } from '@/core/terrain'
import { marsChuteFailure, marsLandingOutcome, stepMarsLander } from './marsLanderDynamics'

const terrain = createFlatPadTerrain()
const full = { thrustN: 7500, rcsTorqueBody: V.zero() }

function initial(z: number, vz: number): MarsLanderState {
  return {
    positionEnu: V.create(0, 0, z), velocityEnu: V.create(0, 0, vz), attitudeEnu: Q.identity(), omegaBody: V.zero(),
    thrustN: 0, rcsTorqueBody: V.zero(), propellantKg: 250, nozzleClearanceM: z - 0.8,
    legDeployRatio: 1, legStrokes: [0, 0, 0, 0], legPlasticM: [0, 0, 0, 0],
  }
}

describe('锯齿盘缝带伞', () => {
  it('独立判定超马赫、超动压和高攻角', () => {
    expect(marsChuteFailure(1.98, 480, -3.5)).toBeUndefined()
    expect(marsChuteFailure(2, 345, 0)).toBe('CHUTE_SHRED')
    expect(marsChuteFailure(1.6, 485, 0)).toBe('CHUTE_SHRED')
    expect(marsChuteFailure(1.6, 345, -10)).toBe('LINE_TANGLE')
  })
})

describe('火星动力下降', () => {
  it('六自由度积分使主推力随姿态转向，保持四元数归一', () => {
    let state = initial(200, -9.5)
    const command = { ...full, rcsTorqueBody: V.create(0, 350, 0) }
    for (let i = 1; i <= 50; i++) state = stepMarsLander(state, command, terrain, i * 0.02, 0.02)
    expect(state.omegaBody.y).toBeCloseTo(350 / spec.inertiaKgM2.y)
    expect(Q.angle(state.attitudeEnu)).toBeCloseTo(state.omegaBody.y / 2)
    expect(Q.norm(state.attitudeEnu)).toBeCloseTo(1, 10)
    expect(state.velocityEnu.x).toBeGreaterThan(0.4)
    expect(state.velocityEnu.z).toBeGreaterThan(-5)
  })

  it('收拢的足垫不提前触地，展开但未锁定的支腿不能承载', () => {
    const stowed = stepMarsLander({ ...initial(1, -1), legDeployRatio: 0 }, full, terrain, .01, .01)
    expect(stowed.touchdown).toBeUndefined()
    expect(stowed.contactForceN).toBe(0)
    const unlocked = stepMarsLander({ ...initial(1.26, -1.5), legDeployRatio: .9 }, full, terrain, .01, .01)
    expect(unlocked.touchdown).toBeDefined()
    expect(unlocked.legStrokes).toEqual([0, 0, 0, 0])
    expect(unlocked.contactForceN).toBe(0)
    expect(marsLandingOutcome(unlocked, .01)).toBe('HARD_LANDING')
  })

  it('四腿吸收剩余冲击并保留塑性变形，稳定后确认软着陆', () => {
    let state = initial(1.46, -1.5)
    let peakStroke = 0
    const command = { ...full, thrustN: 850 * 3.71 }
    for (let i = 1; i <= 200; i++) {
      state = stepMarsLander(state, command, terrain, i * 0.01, 0.01)
      peakStroke = Math.max(peakStroke, ...state.legStrokes)
    }
    expect(marsLandingOutcome(state, 2)).toBe('SAFE_TOUCHDOWN')
    expect(state.touchdown!.verticalSpeedMps).toBeCloseTo(1.5, 1)
    expect(state.thrustN).toBe(0)
    expect(peakStroke).toBeGreaterThan(0.065)
    expect(peakStroke).toBeLessThan(spec.legStrokeM)
    expect(state.legPlasticM.every(m => m > 0)).toBe(true)
    expect(Math.max(...state.legStrokes)).toBeLessThan(peakStroke)
  })

  it('4 m 以下仍按比冲耗油，双垫接地步内断推，断推后不可再点火', () => {
    const burning = stepMarsLander(initial(3, -1), full, terrain, 0.01, 0.01)
    expect(burning.thrustN).toBe(7500)
    expect(burning.propellantKg).toBeCloseTo(250 - 75 / (G0 * 308), 10)
    const uneven = { ...terrain, heightAt: (x: number) => 0.025 * x }
    const impact = stepMarsLander(initial(1.3, -1.5), full, uneven, 0.01, 0.01)
    expect(impact.touchdown!.t).toBeGreaterThan(0)
    expect(impact.touchdown!.t).toBeLessThan(0.01)
    expect(impact.thrustN).toBe(0)
    expect(impact.legStrokes[0]).toBeGreaterThan(impact.legStrokes[1])
    const after = stepMarsLander(impact, full, uneven, 0.02, 0.01)
    expect(after.propellantKg).toBe(impact.propellantKg)
  })

  it('单垫轻触不会立即断推，首触计时到限后关机', () => {
    const rock = { ...terrain, heightAt: (x: number, y: number) => x > 0 && y > 0 ? .1 : 0 }
    const hold = { ...full, thrustN: 850 * 3.71 }
    let s = stepMarsLander(initial(1.35, -.1), hold, rock, .01, .01)
    expect(s.contactCount).toBe(1)
    expect(s.contactForceN).toBeGreaterThan(0)
    expect(s.thrustN).toBe(hold.thrustN)
    for (let i = 2; i <= 7; i++) s = stepMarsLander(s, hold, rock, i * .01, .01)
    expect(s.engineCutoffS).toBeCloseTo(.06)
    expect(s.thrustN).toBe(0)
  })

  it('辨识硬着陆、倾覆、燃料耗尽和喷管触地', () => {
    const impact = stepMarsLander(initial(1.26, -5), full, terrain, 0.01, 0.01)
    expect(marsLandingOutcome(impact, 0.01)).toBe('HARD_LANDING')
    const tilted = { ...initial(1.62, -1.5), attitudeEnu: Q.fromEuler(0, 14 * DEG, 0) }
    expect(marsLandingOutcome(stepMarsLander(tilted, full, terrain, 0.01, 0.01), 0.01)).toBe('TIP_OVER')
    const empty = stepMarsLander({ ...initial(100, -10), propellantKg: 0.001 }, full, terrain, 0.02, 0.02)
    expect(empty.thrustN).toBe(0)
    expect(marsLandingOutcome(empty, 0.02)).toBe('PROPELLANT_EXHAUSTED')
    expect(marsLandingOutcome(initial(0.6, -1), 0.01)).toBe('NOZZLE_STRIKE')
  })
})
