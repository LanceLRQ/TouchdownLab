import { expect, it } from 'vitest'
import { moonSphericalAltitudeM } from '@/core/lunar/moonGeometry'
import { Q, V } from '@/core/math'
import { ascentPlan, guideLunarAscent } from './lunarAscentGuidance'

const plan = ascentPlan(90)
const nav = { position: V.create(400, 30, 2300), velocity: V.create(61, 1, 81),
  propellantKg: 356, thrustN: 3000, t: 48, phase: 'ASCENT_ORBIT_INSERT' as const }
const previous = { thrustN: 3000, attitude: Q.identity(), cutoff: false }

it('以实际推质比迭代剩余时间和面外修正，开环只用时间表', () => {
  const weak = { ...nav, thrustN: 2880 }
  const nominal = guideLunarAscent(nav, plan.normal, 'EXPLICIT_ADAPTIVE', previous)
  const compensated = guideLunarAscent(weak, plan.normal, 'EXPLICIT_ADAPTIVE', previous)
  expect(compensated.tGoS!).toBeGreaterThan(nominal.tGoS!)
  const axis = Q.rotate(nominal.attitude, V.create(0, 0, 1))
  expect(axis.x).toBeGreaterThan(.8)
  expect(axis.y).toBeLessThan(0)
  expect(guideLunarAscent(nav, plan.normal, 'OPEN_LOOP_PITCH', previous))
    .toEqual(guideLunarAscent(weak, plan.normal, 'OPEN_LOOP_PITCH', previous))
})

it('射向决定目标轨道面，参考轨道近远月点与等待轨半径自洽', () => {
  const { ascentTarget, orbiterWait } = ascentPlan(0).referenceOrbits
  expect(ascentTarget!.every(point => point.x === 0)).toBe(true)
  expect(moonSphericalAltitudeM(ascentTarget![0])).toBeCloseTo(15_000, 7)
  expect(moonSphericalAltitudeM(ascentTarget![ascentTarget!.length / 2])).toBeCloseTo(180_000, 7)
  expect(moonSphericalAltitudeM(orbiterWait![73])).toBeCloseTo(200_000, 7)
})
