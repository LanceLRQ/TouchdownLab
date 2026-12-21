import { describe, expect, it } from 'vitest'
import { TIANWEN1_SPEC as spec } from '@/core/mars/tianwen1Spec'
import { DEG, Q, V } from '@/core/math'
import { marsPoweredControl, stepMarsEntryRcs } from './marsControl'

const state = {
  positionEnu: V.create(0, 0, 100), velocityEnu: V.zero(), omegaBody: V.zero(), attitudeEnu: Q.identity(),
  thrustN: 0, rcsTorqueBody: V.zero(), propellantKg: 150, nozzleClearanceM: 99.2, legStrokes: [], legPlasticM: [],
}
const hold = { mode: 'HOVER', target: V.zero(), altitudeM: 100 } as const

describe('天问一号姿态与推力分配', () => {
  it('最短路径跨过 ±180° 并按限幅加速、制动、关闭脉冲', () => {
    let roll = { bankDeg: 140, bankRateDegS: 0, rcsTorqueBody: V.zero() }
    const torques: number[] = []
    for (let i = 0; i < 200; i++) {
      const next = stepMarsEntryRcs(roll, -140, 0.05)
      expect(Math.abs(next.bankRateDegS)).toBeLessThanOrEqual(spec.maxRollRateDegS)
      expect(Math.abs(next.bankRateDegS - roll.bankRateDegS)).toBeLessThanOrEqual(spec.maxRollAccelDegS2 * 0.05 + 1e-12)
      torques.push(next.rcsTorqueBody.z)
      roll = next
    }
    expect(torques[0]).toBeLessThan(0)
    expect(Math.max(...torques)).toBeGreaterThan(0)
    expect(roll.bankDeg).toBeCloseTo(-140, 5)
    expect(roll.rcsTorqueBody.z).toBeCloseTo(0, 5)
  })

  it('悬停补偿自重，极限升降指令钳位，耗尽后断推', () => {
    expect(marsPoweredControl(state, hold).thrustN).toBeCloseTo(750 * 3.71)
    const command = (z: number) => marsPoweredControl({ ...state, velocityEnu: V.create(0, 0, z) }, hold)
    expect(command(-60).thrustN).toBe(7500)
    expect(command(60).thrustN).toBe(1500)
    expect(marsPoweredControl({ ...state, propellantKg: 0 }, hold).thrustN).toBe(0)
  })

  it('姿态 PD 跟踪横移与航向，抑制三轴角速度', () => {
    const divert = marsPoweredControl(state, { ...hold, target: V.create(20), yawRad: 45 * DEG })
    expect(Q.rotate(divert.attitudeCmd, V.create(0, 0, 1)).x).toBeGreaterThan(0)
    expect(divert.rcsTorqueBody.y).toBeGreaterThan(0)
    expect(divert.rcsTorqueBody.z).toBeGreaterThan(0)
    const omegaBody = V.create(0.05, 0.12, -0.06)
    expect(V.dot(marsPoweredControl({ ...state, omegaBody }, hold).rcsTorqueBody, omegaBody)).toBeLessThan(0)
  })
})
