import { expect, it } from 'vitest'
import { createActuatorState } from '@/vehicle/actuators'
import { rcsMaxTorquePerAxis, vehicleSpec } from '@/vehicle/spec'
import { rcsPulseOpen, rcsDisplay } from './rcsDisplay'

it('微调按仿真时间点喷，回拨与变速仍同相，大力矩可持续喷气', () => {
  const spec = vehicleSpec('SUPER_HEAVY')
  const weak = { rcsFiring: true, rcsTorque: { x: 0, y: -11913, z: -11493 } }
  const strong = { rcsFiring: true, rcsTorque: { x: -128000, y: 0, z: 0 } }
  const times = Array.from({ length: 600 }, (_, i) => 245 + i / 60)
  const pulses = times.map(t => rcsPulseOpen(weak, t, spec))
  expect(pulses.filter(Boolean).length).toBeGreaterThan(0)
  expect(pulses.filter(Boolean).length).toBeLessThan(times.length / 3)
  expect(times.every(t => rcsPulseOpen(strong, t, spec))).toBe(true)
  expect(times.filter((_, i) => i % 4 === 0).reverse().map(t => rcsPulseOpen(weak, t, spec)))
    .toEqual(pulses.filter((_, i) => i % 4 === 0).reverse())
  expect(rcsPulseOpen({ ...strong, rcsFiring: false }, 250, spec)).toBe(false)
  expect(rcsPulseOpen({ ...weak, rcsTorque: { x: 0, y: 0, z: 0 } }, 250, spec)).toBe(false)
})

it.each([
  'FALCON9', 'FALCON_HEAVY', 'zhuque3', 'CZ10B', 'NEW_SHEPARD', 'NEW_GLENN', 'STARSHIP', 'SUPER_HEAVY',
] as const)('%s 按自身量程点喷，独立显示不会改写力矩、发动机或节流', vehicle => {
  const spec = vehicleSpec(vehicle)
  const max = rcsMaxTorquePerAxis(spec)
  const a = { ...createActuatorState(spec), enginesFiring: 1, throttleActual: 0.6, rcsFiring: true, rcsTorque: { x: 0, y: 0, z: max } }
  const weak = { ...a, rcsTorque: { x: -max / 10, y: 0, z: 0 } }
  expect(rcsDisplay(a, 251, spec)).toBe(a)
  expect(rcsDisplay(weak, 251, spec)).toEqual({ ...weak, rcsFiring: false })
  expect(rcsDisplay(weak, 250.1, spec)).toBe(weak)
  expect(weak.rcsFiring).toBe(true)
})
