import { expect, it } from 'vitest'
import { CHANGE5_SPEC } from '@/core/lunar/lunarVehicles'
import { DEG, Q, V } from '@/core/math'
import { computeManualRendezvousControl, NEUTRAL_MANUAL_DOCKING_INPUT as neutral, relativeAttitudeEulerDeg } from './lunarManualRcs'

it.each([1, -1] as const)('光学前右上对应 -X/-Y/+Z，偏航俯仰滚转对应体轴 X/Y/Z，方向 %i', sign => {
  const axes = { ...neutral, forward: sign, right: sign, up: sign, yaw: sign, pitch: sign, roll: sign }
  for (const fineMode of [false, true]) {
    const { acceleration, torque } = computeManualRendezvousControl({ ...axes, fineMode, pitch: 0 }, V.zero())
    const a = sign * (fineMode ? .04 : .16), t = sign * (fineMode ? 12 : 42)
    expect(acceleration).toEqual(V.create(-a, -a, a))
    expect(torque.x).toBe(t)
    expect(torque.z).toBe(t)
    const pitch = computeManualRendezvousControl({ ...neutral, pitch: sign, fineMode }, V.zero())
    expect(pitch.torque.y).toBe(t)
  }
})

it('未操作轴选择性姿稳，消旋覆盖指令，合力矩限幅', () => {
  const omega = V.create(.1, -.2, .3)
  const input = { ...neutral, yaw: 1 as const }
  expect(computeManualRendezvousControl(input, omega).torque).toEqual(V.create(42, 28, -42))
  expect(computeManualRendezvousControl({ ...input, sasEnabled: false }, omega).torque).toEqual(V.create(42))
  const kill = { ...input, killRotation: true, sasEnabled: false }
  expect(computeManualRendezvousControl(kill, omega).torque).toEqual(V.create(-26, 52, -78))
  const saturated = computeManualRendezvousControl(kill, V.create(3, 4))
  expect(V.length(saturated.torque)).toBeCloseTo(CHANGE5_SPEC.ascender.rcs.maxTorqueNm, 10)
  expect(saturated.torque.x / saturated.torque.y).toBeCloseTo(.75, 10)
})

it('相对姿角零点、单轴符号与力矩轴一致', () => {
  expect(relativeAttitudeEulerDeg(Q.identity())).toEqual({ pitchDeg: 0, yawDeg: 0, rollDeg: 0 })
  for (const [axis, name] of [[V.create(1), 'yawDeg'], [V.create(0, 1), 'pitchDeg'], [V.create(0, 0, 1), 'rollDeg']] as const) {
    for (const angle of [-32.5, 3.5]) {
      const angles = relativeAttitudeEulerDeg(Q.fromAxisAngle(axis, angle * DEG))
      for (const [key, value] of Object.entries(angles)) expect(value).toBeCloseTo(key === name ? angle : 0, 10)
    }
  }
})
