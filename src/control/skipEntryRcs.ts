import { clamp } from '@/core/math'
import { CHANGE5_RETURNER_SPEC as spec } from '@/core/reentry/change5Returner'
import type { SkipEntryRoll } from '@/core/reentry/types'

/** 最短弧滚转，按剩余角度的制动距离限速，速率环含一阶推力滞后。 */
export function stepSkipEntryRcs(roll: SkipEntryRoll, bankCmdDeg: number, dt: number): SkipEntryRoll {
  const error = (bankCmdDeg - roll.bankDeg + 540) % 360 - 180
  const accel = spec.maxRollAccelDegS2
  const target = Math.sign(error) * Math.min(spec.maxRollRateDegS, Math.sqrt(2 * accel * Math.abs(error)), 5 * Math.abs(error))
  const delta = (target - roll.bankRateDegS) * (1 - Math.exp(-dt / spec.rollLagS))
  const bankRateDegS = roll.bankRateDegS + clamp(delta, -accel * dt, accel * dt)
  const angle = roll.bankDeg + (roll.bankRateDegS + bankRateDegS) * dt / 2
  return { bankDeg: (angle + 540) % 360 - 180, bankRateDegS }
}
