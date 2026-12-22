import type { Vector3 } from 'three'
import type { Vec3 } from '@/types'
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
