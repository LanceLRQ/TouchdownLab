import { expect, it } from 'vitest'
import { TIANWEN1_SPEC as spec } from '@/core/mars/tianwen1Spec'
import { integrateMarsHeating, marsAeroCoefficients, marsHeating } from './marsAerodynamics'

it('配平翼改变高超声速阻力、攻角和升阻比，跨声速阻力随 Mach 变化', () => {
  expect(marsAeroCoefficients(12, 0)).toEqual({ cd: 1.48, aoaDeg: -10, ld: 0.135 })
  expect(marsAeroCoefficients(12, 1)).toEqual({ cd: 1.56, aoaDeg: 0, ld: 0 })
  expect(marsAeroCoefficients(2.8, 0.5).aoaDeg).toBe(-5)
  expect(marsAeroCoefficients(2.8, 0.5).ld).toBeCloseTo(0.0675, 5)
  expect(marsAeroCoefficients(0.5, 1).cd).toBeLessThan(marsAeroCoefficients(1.8, 1).cd)
})

it('Sutton–Graves 对流项独立于 CO₂ 辐射项，壁温满足辐射平衡', () => {
  const heat = marsHeating(0.0005, 4200, 38_000)
  expect(heat.convectiveWpm2).toBeCloseTo(1.9027e-4 * Math.sqrt(0.0005 / 0.85) * 4200 ** 3)
  expect(heat.radiativeWpm2).toBeGreaterThan(0)
  expect(heat.heatFluxWpm2).toBe(heat.convectiveWpm2 + heat.radiativeWpm2)
  expect(0.85 * 5.670374419e-8 * heat.wallTempK ** 4).toBeCloseTo(heat.heatFluxWpm2)
  expect(marsHeating(0, 4750, 145_000).heatFluxWpm2).toBe(0)
})

it('黑障需同时满足高度、速度和对流热流门限', () => {
  expect(marsHeating(0.001, 4000, 32_000).blackout).toBe(true)
  expect(marsHeating(0.001, 4000, 88_000).blackout).toBe(true)
  expect(marsHeating(0.001, 4000, 31_999).blackout).toBe(false)
  expect(marsHeating(0.001, 4000, 88_001).blackout).toBe(false)
  expect(marsHeating(0.01, 2600, 40_000).blackout).toBe(false)
  expect(marsHeating(1e-5, 4000, 40_000).blackout).toBe(false)
})

it('梯形积分热载荷，热流衰减后炭化量保留并在 1 饱和', () => {
  const first = integrateMarsHeating(0, 400_000, 600_000, 2)
  expect(first.heatLoadJpm2).toBe(1e6)
  expect(first.charProgress).toBe(1e6 / spec.maxHeatLoadJpm2)
  expect(integrateMarsHeating(first.heatLoadJpm2, 0, 0, 1)).toEqual(first)
  expect(integrateMarsHeating(spec.maxHeatLoadJpm2, 0, 1e5, 3).charProgress).toBe(1)
})
