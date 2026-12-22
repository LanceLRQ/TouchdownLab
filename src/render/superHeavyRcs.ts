import type { Vector3 } from 'three'
import type { ActuatorState, Vec3 } from '@/types'
import { TIMING } from '@/core/constants'
import { rcsMaxTorquePerAxis } from '@/vehicle/spec'
import { SUPER_HEAVY_SPEC } from '@/vehicle/superHeavy'

const MAX_TORQUE = rcsMaxTorquePerAxis(SUPER_HEAVY_SPEC)

// 四个示意挂点从 45° 开始绕箭身等分。网格 +Y = BODY +X，网格 +X = BODY −Y。
// 径向排气 (dx, 0, dz) 的反推产生俯仰 dz、偏航 dx。滚转用对面两组切向对喷。
export function superHeavyRcsJet(index: number, { x, y, z }: Vec3, direction: Vector3): number {
  const pitch = index < 2 ? -y : y
  const yaw = index === 0 || index === 3 ? z : -z
  const radial = Math.max(0, (pitch + yaw) * Math.SQRT1_2)
  const tangent = index % 2 === 0 ? x / 2 : 0
  direction.set(radial, 0, tangent)
  const strength = direction.length() / MAX_TORQUE
  direction.normalize()
  return Math.min(1, strength)
}

// 将连续的平均力矩可视化为点喷。2 s 周期和最短 0.18 s 脉宽只用于显示，
// 以物理步对齐时钟，暂停、变速、回拨不会改变同一时刻的开关状态。
const PERIOD_STEPS = Math.round(2 / TIMING.physicsDt)

export function superHeavyRcsFiring(actuator: Pick<ActuatorState, 'rcsFiring' | 'rcsTorque'>, t: number): boolean {
  if (!actuator.rcsFiring) return false
  const { x, y, z } = actuator.rcsTorque
  const peak = Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) / MAX_TORQUE
  const duty = Math.max(0.09, peak / 0.75)
  return peak > 0 && Math.round(t / TIMING.physicsDt) % PERIOD_STEPS < duty * PERIOD_STEPS
}
