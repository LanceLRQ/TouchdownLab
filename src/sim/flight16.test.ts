import { expect, it } from 'vitest'
import { SUPER_HEAVY_SPEC, superHeavyCatchConfig } from '@/vehicle/superHeavy'
import { createSimulation } from './simulation'

it('第 16 飞无风剖面保持分段返场与下降能量，事件由飞行状态触发', () => {
  const sim = createSimulation(superHeavyCatchConfig())
  const stages: number[] = []
  const crossings = [[73_100, 2678], [33_100, 4094], [17_200, 3665]] as const
  let peak = 0, peakTime = 0, maxQ = 0, maxQTime = 0, next = 0
  let lastMass = sim.derived.mass, lastProp = sim.state.mProp, separations = 0
  const heights: number[] = []
  let speed138 = 0
  const times = new Map<string, number>()
  while (!sim.stopReason && sim.state.t < 500) {
    const previous = sim.derived
    sim.step()
    const { t, phase, mProp } = sim.state
    const { altitude, groundSpeed, dynamicPressure, mass } = sim.derived
    const { enginesFiring: count, throttleActual } = sim.actuator
    if (!times.has(phase)) times.set(phase, t)
    if (phase === 'GRAVITY_TURN' && dynamicPressure > maxQ) {
      maxQ = dynamicPressure
      maxQTime = t
    }
    if (altitude > peak) { peak = altitude; peakTime = t }
    if (lastMass - mass > 1e6) {
      expect(phase).toBe('FLIP')
      const { upperStage, payloadMass } = SUPER_HEAVY_SPEC
      expect(lastMass - mass - (lastProp - mProp)).toBeCloseTo(upperStage.dryMass + upperStage.propellantMass + payloadMass, -1)
      separations++
    }
    lastMass = mass
    lastProp = mProp
    if (throttleActual >= 0.39 && count !== stages.at(-1)) stages.push(count)
    if (Math.abs(t - 138) < 0.002) speed138 = groundSpeed * 3.6
    if ([138, 279, 329, 344].some(s => Math.abs(t - s) < 0.002)) heights.push(altitude / 1000)
    const node = crossings[next]
    if (node && previous.altitude > node[0] && altitude <= node[0]) {
      const f = (previous.altitude - node[0]) / (previous.altitude - altitude)
      const speed = previous.groundSpeed + f * (groundSpeed - previous.groundSpeed)
      expect(Math.abs(speed * 3.6 / node[1] - 1)).toBeLessThan(0.15)
      next++
    }
  }
  expect(separations).toBe(1)
  expect(stages).toEqual([33, 5, 13, 33, 13, 3, 13, 5, 3])
  expect(Math.abs(maxQTime - 58)).toBeLessThan(6)
  expect(Math.abs(times.get('MECO')! - 138)).toBeLessThan(5)
  expect(Math.abs(times.get('HOT_STAGING')! - 140)).toBeLessThan(5)
  expect(Math.abs(times.get('COAST')! - 182)).toBeLessThan(6)
  expect(Math.abs(peak / 1000 - 89.8)).toBeLessThan(5)
  expect(Math.abs(peakTime - 218)).toBeLessThan(10)
  expect(Math.abs(speed138 / 5787 - 1)).toBeLessThan(0.11)
  expect(next).toBe(3)
  expect(heights).toHaveLength(4)
  for (const [i, target] of [55.1, 73.1, 33.1, 17.2].entries()) {
    expect(Math.abs(heights[i]! - target)).toBeLessThan([5, 5, 4, 3][i]!)
  }
  expect(Math.abs(times.get('LANDING_BURN')! - 364)).toBeLessThan(8)
  expect(Math.abs(times.get('CATCH')! - 389)).toBeLessThan(13)
  expect(times.get('CATCH')! - times.get('LANDING_BURN')!).toBeLessThan(32)
  expect(sim.outcome?.verdict).toBe('CAUGHT')
}, 60_000)
