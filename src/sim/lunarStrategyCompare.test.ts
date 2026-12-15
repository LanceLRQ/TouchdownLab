import { expect, it } from 'vitest'
import { LUNAR_HDA_STRATEGIES } from '@/core/lunar/types'
import { defaultLunarSimConfig } from '@/vehicle/change4'
import { createLunarSimulation } from './lunarSimulation'
import { compareLunarStrategies } from './lunarStrategyCompare'

it('轨道任务与同地形标称悬停基准逐点一致，不受播放速度和当前算法影响', () => {
  const config = { ...defaultLunarSimConfig(), seed: 83, lidarNoiseSigmaM: 0.03,
    customObstacles: [{ id: 'rock', kind: 'BOULDER' as const, x: 0, y: 0, radiusM: 3, heightM: 1, azimuthRad: 0 }] }
  const comparison = compareLunarStrategies(config)
  expect(comparison.profileNote?.[0]).toContain('200 m')
  expect(comparison.customObstacleCount).toBe(1)
  const hover = compareLunarStrategies({ ...config, profile: 'CE4_HOVER_HDA', initialPropellantKg: 120, strategy: 'FOOTPAD_AWARE', timeScale: 4 })
  expect(hover.profileNote).toBeUndefined()
  expect(hover.results).toEqual(comparison.results)
  expect(hover.results.map(r => r.strategy)).toEqual(LUNAR_HDA_STRATEGIES)
  for (const row of hover.results) {
    expect(row.durationS).toBeLessThanOrEqual(140)
    expect(row.path.at(-1)).toEqual(row.landingPosition)
    expect(row.path.length).toBeLessThanOrEqual(120)
    expect(row.outcome).toBeDefined()
    expect(row.divertM).toBeCloseTo(Math.hypot(row.landingPosition.x, row.landingPosition.y))
  }
})

it('保留悬停自定义燃料并与单次积分对齐', () => {
  const config = { ...defaultLunarSimConfig('CE4_HOVER_HDA'), initialPropellantKg: 35 }
  const sim = createLunarSimulation(config)
  sim.stepBy(140)
  const row = compareLunarStrategies(config).results[0]
  expect(row.fuelUsedKg).toBeCloseTo(35 - sim.state.propellantKg)
  expect(row.landingPosition).toEqual(sim.state.position)
  expect(row.outcome).toBe(sim.outcome)
})
