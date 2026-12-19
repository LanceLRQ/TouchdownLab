import { expect, it } from 'vitest'
import { stepSkipEntryRcs } from './skipEntryRcs'

it('跨过 ±180° 走最短弧，角速度与角加速度始终受限', () => {
  let roll = { bankDeg: 120, bankRateDegS: 0 }
  const dt = 0.02
  let peak = 0
  for (let i = 0; i < 600; i++) {
    const next = stepSkipEntryRcs(roll, -130, dt)
    if (i === 0) expect(next.bankDeg).toBeGreaterThan(120)
    peak = Math.max(peak, Math.abs(next.bankRateDegS))
    expect(Math.abs(next.bankRateDegS - roll.bankRateDegS)).toBeLessThanOrEqual(15 * dt + 1e-10)
    roll = next
  }
  expect(peak).toBeCloseTo(20, 8)
  expect(roll.bankDeg).toBeCloseTo(-130, 5)
  expect(roll.bankRateDegS).toBeCloseTo(0, 5)
})

it('小指令保留 40 ms 一阶速率滞后', () => {
  const roll = stepSkipEntryRcs({ bankDeg: 0, bankRateDegS: 0 }, 0.1, 0.04)
  expect(roll.bankRateDegS).toBeCloseTo(0.5 * (1 - Math.exp(-1)), 10)
})
