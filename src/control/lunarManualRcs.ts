import { CHANGE5_SPEC } from '@/core/lunar/lunarVehicles'
import type { ManualDockingInput } from '@/core/lunar/types'
import { Q, RAD, V } from '@/core/math'
import type { Quat, Vec3 } from '@/types'

export const NEUTRAL_MANUAL_DOCKING_INPUT: ManualDockingInput = {
  forward: 0, right: 0, up: 0, pitch: 0, yaw: 0, roll: 0, fineMode: false, sasEnabled: true, killRotation: false,
}

export function computeManualRendezvousControl(input: ManualDockingInput, omega: Vec3) {
  // Optical right/up are -Y/+Z in LVLH. Approach closes the positive X gap.
  const aMag = input.fineMode ? .04 : .16
  const acceleration = V.clampMagnitude(V.create(-input.forward * aMag, -input.right * aMag, input.up * aMag), .55)
  const tMag = input.fineMode ? 12 : 42
  function axis(command: number, rate: number) {
    if (input.killRotation) return -260 * rate
    return !command && input.sasEnabled ? -140 * rate : command * tMag
  }
  const torque = V.create(axis(input.yaw, omega.x), axis(input.pitch, omega.y), axis(input.roll, omega.z))
  return { acceleration, torque: V.clampMagnitude(torque, CHANGE5_SPEC.ascender.rcs.maxTorqueNm) }
}

export function relativeAttitudeEulerDeg(q: Quat) {
  // Q.toEuler names X roll and Z yaw. The docking controls use X yaw and Z roll.
  const { roll, pitch, yaw } = Q.toEuler(q)
  return { pitchDeg: pitch * RAD, yawDeg: roll * RAD, rollDeg: yaw * RAD }
}
