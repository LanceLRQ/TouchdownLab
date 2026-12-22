import * as THREE from 'three'
import { expect, it } from 'vitest'
import { rcsMaxTorquePerAxis, vehicleSpec } from '@/vehicle/spec'
import { loadVehicleModel } from './vehicleLoader'
import { createRcsNozzles, updateRcsJets } from './rcsJets'

it.each([
  'FALCON9', 'FALCON_HEAVY', 'zhuque3', 'CZ10B', 'NEW_SHEPARD', 'NEW_GLENN', 'STARSHIP', 'SUPER_HEAVY',
] as const)('%s 实际挂点的反推力矩遵循 BODY 三轴指令，零指令静默，不四向齐喷', async vehicle => {
  const model = await loadVehicleModel(vehicle)
  const jets = createRcsNozzles(model)
  const max = rcsMaxTorquePerAxis(vehicleSpec(vehicle))
  const com = vehicle === 'NEW_SHEPARD' ? 6 : 28
  expect(jets).toHaveLength(4)
  model.getBasePosition().set(18000, 80000, -4500)
  const attitude = model.getBodyQuaternion().setFromEuler(new THREE.Euler(-0.3, 1.2, 2))
  const inverse = attitude.clone().invert()
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
    const torque = { x: x * max / 4, y: y * max / 4, z: z * max / 4 }
    updateRcsJets(jets, model, torque, com, max)
    const moment = new THREE.Vector3()
    let firing = 0
    for (const jet of jets) {
      if (jet.intensity === 0) continue
      firing++
      expect(jet.direction.length()).toBeCloseTo(1)
      const arm = jet.position.clone().sub(model.getBasePosition()).applyQuaternion(inverse)
      arm.y -= com
      const force = jet.direction.clone().applyQuaternion(inverse).multiplyScalar(-jet.intensity)
      expect(force.dot(arm)).toBeLessThan(1e-8)
      moment.add(arm.cross(force))
    }
    expect(firing).toBeLessThan(4)
    if (!(x || y || z)) expect(firing).toBe(0)
    // 网格 +Y 为箭头，−X 为 BODY 的 +Y，+Z 为腹部。
    for (const [actual, requested] of [[moment.y, x], [-moment.x, y], [moment.z, z]] as const) {
      if (requested === 0) expect(actual).toBeCloseTo(0)
      else expect(Math.sign(actual)).toBe(requested)
    }
  }
  model.dispose()
})
