import { expect, it } from 'vitest'
import { superHeavyRcsFiring } from './superHeavyRcs'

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
