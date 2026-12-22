import { Vector3 } from 'three'
import type { Vec3 } from '@/types'
import type { VehicleModel } from './vehicleModel'

/** 挂点固定在箭身。装配时读出实际方位，兼容错位喷口、嵌套挂点和飞船的前后两排。 */
export function createRcsNozzles(model: VehicleModel) {
  const inverse = model.getBodyQuaternion().clone().invert()
  const base = model.getBasePosition()
  return model.getRcsMounts().map(mount => {
    const radial = mount.getWorldPosition(new Vector3()).sub(base).applyQuaternion(inverse)
    const height = radial.y
    radial.setY(0).normalize()
    return { mount, radial, height, position: new Vector3(), direction: new Vector3(), intensity: 0 }
  })
}

// 网格 +Y = BODY +X，网格 +X = BODY −Y。径向排气 (dx,0,dz) 的反推力矩
// 与 (俯仰 dz, 偏航 dx) × 有符号力臂成正比。首组和正对面的一组切向对喷产生滚转。
export function updateRcsJets(
  jets: ReturnType<typeof createRcsNozzles>, model: VehicleModel, torque: Vec3, com: number, maxTorque: number,
): void {
  let shortest = Infinity
  for (const jet of jets) shortest = Math.min(shortest, Math.abs(jet.height - com))
  const rotation = model.getBodyQuaternion()
  for (const jet of jets) {
    const { x, z } = jet.radial
    const arm = jet.height - com
    const projection = arm === 0 ? 0 : (z * torque.y + x * torque.z) * (shortest / arm)
    // 相互抵消的投影可能因挂点旋转的浮点误差留下极小非零值。
    const radial = projection > maxTorque * 1e-10 ? projection : 0
    const tangent = Math.abs(jet.radial.dot(jets[0]!.radial)) > 0.5 ? torque.x / 2 : 0
    jet.direction.set(x * radial - z * tangent, 0, z * radial + x * tangent)
    jet.intensity = Math.min(1, jet.direction.length() / maxTorque)
    if (jet.intensity === 0) continue
    jet.direction.normalize().applyQuaternion(rotation)
    jet.mount.getWorldPosition(jet.position)
  }
}
