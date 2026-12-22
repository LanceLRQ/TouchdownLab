import { expect, it } from 'vitest'
import { TIANWEN1_SPEC as spec } from '@/core/mars/tianwen1Spec'
import { V } from '@/core/math'
import { integrateMarsHeating, marsAeroCoefficients, marsChute, marsHeating, stepMarsChuteSwing } from './marsAerodynamics'

it('配平翼改变高超声速阻力、攻角和升阻比，跨声速阻力随 Mach 变化', () => {
  expect(marsAeroCoefficients(12, 0)).toEqual({ cd: 1.48, aoaDeg: -10, ld: 0.15 })
  expect(marsAeroCoefficients(12, 1)).toEqual({ cd: 1.56, aoaDeg: 0, ld: 0 })
  expect(marsAeroCoefficients(2.8, 0.5).aoaDeg).toBe(-5)
  expect(marsAeroCoefficients(2.8, 0.5).ld).toBeCloseTo(0.075, 5)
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

it('等离子体发光取决于高度、速度和对流热流，不误报通信黑障', () => {
  expect(marsHeating(0.001, 4000, 32_000)).toMatchObject({ plasmaActive: true, blackout: false })
  expect(marsHeating(0.001, 4000, 88_000)).toMatchObject({ plasmaActive: true, blackout: false })
  expect(marsHeating(0.001, 4000, 31_999).plasmaActive).toBe(false)
  expect(marsHeating(0.001, 4000, 88_001).plasmaActive).toBe(false)
  expect(marsHeating(0.01, 2600, 40_000).plasmaActive).toBe(false)
  expect(marsHeating(1e-5, 4000, 40_000).plasmaActive).toBe(false)
})

it('锯齿盘缝带伞拉直后受载，首峰后有喘振，稳降时与动压成正比', () => {
  expect(marsChute(0.8, 1.8, 400).openingLoadN).toBe(0)
  const peak = marsChute(spec.chute.inflationS, 1.7, 350)
  const trough = marsChute(spec.chute.inflationS + .25, 1.7, 350)
  const steady = marsChute(10, 1.7, 350)
  expect(marsChute(1.23, 1.7, 350).inflation).toBeCloseTo(.5, 1)
  expect(peak.inflation).toBe(1)
  expect(peak.openingLoadN).toBeGreaterThan(2 * steady.openingLoadN)
  expect(trough.openingLoadN).toBeLessThan(steady.openingLoadN)
  expect(marsChute(10, 0.25, 100).cdAreaM2).toBeCloseTo(102)
  expect(marsChute(10, 0.25, 200).openingLoadN).toBeCloseTo(20_400)
  expect(marsChute(10, 0.27, 100).cdAreaM2).toBeCloseTo(121)
  expect(marsChute(10, 0.29, 100).cdAreaM2).toBeCloseTo(140)
  expect(marsChute(10, 1.8, 100).cdAreaM2).toBeLessThan(marsChute(10, 1.4, 100).cdAreaM2)
})

it('物伞摆动随偏载换向，垂直来流下受张力阻尼衰减', () => {
  const up = V.create(0, 0, 1), right = V.create(0, 1)
  const step = (x: number, tension: number) => stepMarsChuteSwing(0, 0, tension, V.create(x), up, right, .02)
  expect(step(1, 0).chuteSwingRateRadS).toBe(0)
  let swing = step(1, 60)
  expect(swing.chuteSwingRad).toBeLessThan(0)
  expect(step(-1, 60).chuteSwingRad).toBe(-swing.chuteSwingRad)
  for (let i = 0; i < 5000; i++) {
    swing = stepMarsChuteSwing(swing.chuteSwingRad, swing.chuteSwingRateRadS, 3.7, V.negate(up), up, right, .02)
  }
  expect(Math.abs(swing.chuteSwingRad)).toBeLessThan(1e-5)
})

it('梯形积分热载荷，热流衰减后炭化量保留并在 1 饱和', () => {
  const first = integrateMarsHeating(0, 400_000, 600_000, 2)
  expect(first.heatLoadJpm2).toBe(1e6)
  expect(first.charProgress).toBe(1e6 / spec.maxHeatLoadJpm2)
  expect(integrateMarsHeating(first.heatLoadJpm2, 0, 0, 1)).toEqual(first)
  expect(integrateMarsHeating(spec.maxHeatLoadJpm2, 0, 1e5, 3).charProgress).toBe(1)
})
