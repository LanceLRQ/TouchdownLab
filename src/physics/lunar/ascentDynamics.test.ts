import { expect, it } from 'vitest'
import { G0 } from '@/core/constants'
import { CHANGE5_SPEC } from '@/core/lunar/lunarVehicles'
import { DEG, Q, V } from '@/core/math'
import { createFlatPadTerrain } from '@/core/terrain'
import { createAscentPad, integrateAscentDynamics } from './ascentDynamics'

const pad = createAscentPad(createFlatPadTerrain(), V.create(1, 0, 0), 10 * DEG, 400)
const command = { thrustN: 3000, cutoff: false, attitude: Q.identity() }
const dt = .005

it('锁定期间静止且不耗剂，离台点继承倾斜台面位姿', () => {
  const { initial, padPosition, padAttitude } = pad
  expect(integrateAscentDynamics(initial, command, pad, 1, dt, dt)).toEqual({ ...initial, t: dt })
  expect(initial.attitude).toEqual(padAttitude)
  expect(V.sub(initial.position, padPosition).x).toBeCloseTo(1.31 * Math.sin(10 * DEG), 12)
  expect(V.distance(initial.position, padPosition)).toBeCloseTo(1.31, 12)
})

it('主发一阶滞后、姿控力矩限幅与消耗、近地羽流偏置和四元数归一化', () => {
  const state = { ...pad.initial, phase: 'ASCENT_VERTICAL' as const }
  const s = integrateAscentDynamics(state, command, pad, .96, 3 + dt, dt)
  expect(s.thrustN).toBeCloseTo(2880 * (1 - Math.exp(-dt / .06)), 10)
  expect(V.length(s.rcsTorqueNm)).toBeCloseTo(220 * (1 - Math.exp(-dt / .03)), 10)
  expect(s.propellantKg).toBeLessThan(400 - s.thrustN * dt / (CHANGE5_SPEC.ascender.engine.ispS * G0))
  expect(s.angularVelocity.x).toBeGreaterThan(0)
  expect(s.angularVelocity.y).toBeLessThan(0)
  expect(Q.norm(s.attitude)).toBeCloseTo(1, 14)
  const clear = integrateAscentDynamics({ ...state, nozzleClearanceM: 8 }, command, pad, .96, 3 + dt, dt)
  expect(clear.angularVelocity.x).toBe(0)
})
