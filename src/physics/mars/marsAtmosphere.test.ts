import { expect, it } from 'vitest'
import { V } from '@/core/math'
import { marsAtmosphereAt, marsWindAt } from './marsAtmosphere'

it('以乌托邦低地气压、温度和 CO₂ 比热比计算密度与声速', () => {
  const a = marsAtmosphereAt(0)
  expect(a.temperature).toBe(228)
  expect(a.pressure).toBeCloseTo(885, -1)
  expect(a.speedOfSound).toBeCloseTo(236, 0)
  expect(a.speedOfSound ** 2).toBeCloseTo(1.294 * a.pressure / a.density, 7)
  expect(marsAtmosphereAt(-5)).toEqual(a)
})

it('密度按对数插值，缩放只影响密度、压强，表顶以上为真空', () => {
  const { density, speedOfSound } = marsAtmosphereAt(13_000)
  expect(0.5 * density * (1.8 * speedOfSound) ** 2).toBeCloseTo(361.4, 0)
  expect(marsAtmosphereAt(60_000).density).toBeCloseTo(3.1e-5, 10)
  expect(marsAtmosphereAt(125_000).density).toBeCloseTo(2.6e-8, 12)
  const midpoint = marsAtmosphereAt(4500)
  expect(midpoint.density ** 2).toBeCloseTo(marsAtmosphereAt(0).density * marsAtmosphereAt(9000).density, 12)
  expect(marsAtmosphereAt(4500, 0.5).pressure).toBeCloseTo(midpoint.pressure * 0.75)
  expect(marsAtmosphereAt(4500, 2).density).toBeCloseTo(midpoint.density * 1.25, 10)
  expect(marsAtmosphereAt(4500, 2).speedOfSound).toBe(midpoint.speedOfSound)
  expect(marsAtmosphereAt(140_000).density).toBeGreaterThan(0)
  expect(marsAtmosphereAt(150_000).density).toBe(0)
})

it('边界层对数衰减，伞降层基准风，12 km 急流，北 0° 东 90°', () => {
  expect(marsWindAt(0, 10, 0)).toEqual(V.create(0, 4.5))
  expect(marsWindAt(100, 10, 0).y).toBeGreaterThan(7)
  expect(marsWindAt(1000, 10, 90).x).toBe(10)
  expect(marsWindAt(5000, 10, 270).x).toBe(-10)
  expect(marsWindAt(12_000, 10, 180).y).toBe(-16)
  expect(V.length(marsWindAt(80_000, 28, 90))).toBe(0)
})
