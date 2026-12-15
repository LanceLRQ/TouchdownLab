import { expect, it } from 'vitest'
import { DEG, Q, V } from '@/core/math'
import { approachPlan, captureVerdict, guideRendezvous, rendezvousSensor } from './rendezvousGuidance'

it('停泊点、检查时长、进近走廊和最后 18 m 匀速指令', () => {
  const { holds } = approachPlan(5000)
  expect(holds.map(h => h.point)).toEqual([5000, 1000, 100, 30, 18])
  expect(approachPlan(100).holds).toEqual(holds.slice(2).map(h => ({ ...h, arriveS: h.arriveS - 400, departS: h.departS - 400 })))
  expect(holds.map(h => h.departS - h.arriveS)).toEqual([5, 5, 10, 10, 8])
  const leg = holds.at(-1)!
  const guide = (y: number) => guideRendezvous(leg, leg.departS + 60.5, V.create(9, y), V.create(-.15), Q.identity(), V.zero()).acceleration
  expect(guide(0).x).toBeCloseTo(0, 10)
  expect(guide(3).x).toBeGreaterThan(0)
  expect(guide(3).y).toBeLessThan(0)
  expect([1001, 1000, 100, 99].map(rendezvousSensor)).toEqual(['MICROWAVE', 'LIDAR', 'LIDAR', 'OPTICAL'])
})

it('接触容差包含边界且区分漏捕、超速和姿态失控', () => {
  const check = (y: number, axial: number, lateral = 0, tilt = 0) =>
    captureVerdict(V.create(0, y), V.create(-axial, 0, lateral), Q.fromAxisAngle(V.create(1), tilt * DEG))
  for (const speed of [.05, .15, .25]) expect(check(.12, speed, .05, 3.5)).toBe('DOCKING_COMPLETE')
  for (const result of [check(.121, .15), check(0, .049), check(0, .251), check(0, .15, .051), check(0, .15, 0, 3.51)]) {
    expect(result).toBe('CAPTURE_MISSED')
  }
  expect(check(0, .451)).toBe('RENDEZVOUS_COLLISION')
  expect(check(0, .15, 0, 25)).toBe('RENDEZVOUS_COLLISION')
})
