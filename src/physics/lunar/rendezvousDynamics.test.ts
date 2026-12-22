import { expect, it } from 'vitest'
import { MOON_BODY } from '@/core/bodies'
import { moonSphericalAltitudeM } from '@/core/lunar/moonGeometry'
import { DEG, Q, V } from '@/core/math'
import { clawSequence, hillAcceleration, integrateRendezvous, LOR_MEAN_MOTION as n, measureRelative, planPhasing } from './rendezvousDynamics'

const initial = { position: V.create(0, 0, 5), velocity: V.zero(), attitude: Q.identity(), omega: V.zero(), propellantKg: 30 }

it('CW 自由漂移复现 Hill 解析解，沿轨和径向科里奥利项反号', () => {
  expect(hillAcceleration(V.zero(), V.create(1, 0, 1))).toEqual(V.create(-2 * n, -0, 2 * n))
  let s = initial
  for (let i = 0; i < 20000; i++) s = integrateRendezvous(s, V.zero(), V.zero(), .005)
  expect(s.position.x).toBeCloseTo(30 * (Math.sin(n * 100) - n * 100), 9)
  expect(s.position.z).toBeCloseTo(5 * (4 - 3 * Math.cos(n * 100)), 9)
  expect(s.propellantKg).toBe(30)
})

it('四次有限推力脉冲抬轨调相，轨返保持 200 km，交班后连续接入 100 m', () => {
  const r = MOON_BODY.equatorialRadius
  const v = Math.sqrt(MOON_BODY.mu * (2 / (r + 15000) - 1 / (r + 97500)))
  const plan = planPhasing({ position: V.create(0, 0, 15000), velocity: V.create(v), propellantKg: 40 })
  const burns = [30, 60, 90, 120].map(plan.at)
  expect(burns.map(b => b.burnIndex)).toEqual([1, 2, 3, 4])
  for (const [i, b] of burns.entries()) {
    const start = 26 + i * 30
    expect(V.length(plan.at(start - .01).acceleration)).toBe(0)
    expect(V.length(plan.at(start + 2).acceleration)).toBeGreaterThan(.55)
    expect(moonSphericalAltitudeM(b.orbit.orbiterPosition)).toBeCloseTo(200000, 6)
    expect(b.propellantKg).toBeLessThan(i ? burns[i - 1].propellantKg : 40)
    expect(V.length(b.p)).toBeLessThan(i ? V.length(burns[i - 1].p) : V.length(plan.at(0).p))
  }
  expect(burns[3].p.x).toBeCloseTo(50000, 1)
  expect(burns[3].p.z).toBeCloseTo(10000, -1)
  expect(plan.at(140).p.x).toBeCloseTo(100, 6)
  expect(V.length(plan.at(140).v)).toBe(0)
})

it('三敏感器噪声可重放，抱爪 1 + 10 + 10 s 刚性锁紧后 12 s 送样', () => {
  const errors = (['MICROWAVE', 'LIDAR', 'OPTICAL'] as const).map(sensor => {
    const m = measureRelative(initial, sensor, 41)
    expect(m).toEqual(measureRelative(initial, sensor, 41))
    return V.distance(m.position, initial.position)
  })
  expect(errors[0]).toBeGreaterThan(errors[1])
  expect(errors[1]).toBeGreaterThan(errors[2])
  expect(errors[2]).toBeGreaterThan(0)
  const step = (s: number) => clawSequence({ ...initial, position: V.create(0, .1),
    velocity: V.create(-.15), attitude: Q.fromAxisAngle(V.create(1), 2 * DEG) }, s)
  expect([0, 1, 11, 21, 33].map(t => step(t).stage)).toEqual(['CAPTURE', 'ALIGN', 'LOCK', 'SAMPLE_TRANSFER', 'COMPLETE'])
  expect(step(6).relative.position.y).toBeCloseTo(.05)
  expect(Q.angle(step(11).relative.attitude)).toBe(0)
  expect(step(21)).toMatchObject({ docked: true, clawProgress: 1, transferMm: 0 })
  expect(step(27).transferMm).toBe(313)
  expect(step(33).transferMm).toBe(626)
})
