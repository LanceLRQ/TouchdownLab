import { expect, it } from 'vitest'
import { SIZIWANG_LZ } from '@/core/reentry/change5Returner'
import { atmosphereAt } from './atmosphere'
import { reentryAtmosphereAt, reentryWindAt } from './reentryAtmosphere'

it('86 km 以内逐位共用标准大气，顶界连续', () => {
  for (const h of [0, 1050, 11_000, 55_000, 86_000]) {
    expect(reentryAtmosphereAt(h, 1.15)).toStrictEqual(atmosphereAt(h, 1.15))
  }
  const base = atmosphereAt(86_000)
  const upper = reentryAtmosphereAt(86_000.0001)
  expect(upper.density / base.density).toBeCloseTo(1, 6)
  expect(upper.pressure / base.pressure).toBeCloseTo(1, 6)
  expect(upper.speedOfSound / base.speedOfSound).toBeCloseTo(1, 6)
})

it('热层密度单调、按扰动缩放且 140 km 以上等比衰减', () => {
  let last = Infinity
  for (let h = 86_000; h <= 160_000; h += 250) {
    const { density } = reentryAtmosphereAt(h)
    expect(density).toBeLessThan(last)
    expect(reentryAtmosphereAt(h, 0.85).density).toBe(density * 0.85)
    last = density
  }
  const rho = (km: number) => reentryAtmosphereAt(km * 1000).density
  expect(rho(105)).toBeCloseTo(2.332e-7, 15)
  expect(rho(150) / rho(140)).toBeCloseTo(rho(160) / rho(150), 12)
})

it('四子王旗场高风速、急流层和高空静风可复现', () => {
  expect(reentryWindAt(SIZIWANG_LZ.elevation, 12)).toEqual({ x: 12, y: 0, z: 0 })
  expect(reentryWindAt(11_000, 12).x).toBeGreaterThan(12)
  expect(reentryWindAt(11_000, 12)).toEqual(reentryWindAt(11_000, 12))
  expect(reentryWindAt(65_000, 12).x).toBe(0)
})
