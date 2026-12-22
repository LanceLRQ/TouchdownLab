import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { SuperHeavyModel } from './superHeavy'
import { superHeavyRcsFiring, superHeavyRcsJet } from './superHeavyRcs'

describe('超重 RCS 喷口分配', () => {
  it('用实际挂点和排气反作用力还原三轴力矩符号，零指令静默，组合指令不四向齐喷', () => {
    const model = new SuperHeavyModel()
    const mounts = model.getRcsMounts()
    for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
      const torque = { x: x * 32000, y: y * 32000, z: z * 32000 }
      const moment = new THREE.Vector3()
      let firing = 0
      mounts.forEach((mount, index) => {
        const jet = new THREE.Vector3()
        const intensity = superHeavyRcsJet(index, torque, jet)
        if (intensity === 0) return
        firing++
        expect(jet.length()).toBeCloseTo(1)
        expect(jet.x).toBeGreaterThanOrEqual(0)
        const force = jet.applyQuaternion(mount.quaternion).multiplyScalar(-intensity)
        const arm = mount.position.clone()
        arm.y -= 30
        moment.add(arm.cross(force))
      })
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
})

it('微调按仿真时间点喷，回拨与变速仍同相，大力矩可持续喷气', () => {
  const weak = { rcsFiring: true, rcsTorque: { x: 0, y: -11913, z: -11493 } }
  const strong = { rcsFiring: true, rcsTorque: { x: -128000, y: 0, z: 0 } }
  const times = Array.from({ length: 600 }, (_, i) => 245 + i / 60)
  const pulses = times.map(t => superHeavyRcsFiring(weak, t))
  expect(pulses.filter(Boolean).length).toBeGreaterThan(0)
  expect(pulses.filter(Boolean).length).toBeLessThan(times.length / 3)
  expect(times.every(t => superHeavyRcsFiring(strong, t))).toBe(true)
  expect(times.filter((_, i) => i % 4 === 0).reverse().map(t => superHeavyRcsFiring(weak, t)))
    .toEqual(pulses.filter((_, i) => i % 4 === 0).reverse())
  expect(superHeavyRcsFiring({ ...strong, rcsFiring: false }, 250)).toBe(false)
  expect(superHeavyRcsFiring({ ...weak, rcsTorque: { x: 0, y: 0, z: 0 } }, 250)).toBe(false)
})
