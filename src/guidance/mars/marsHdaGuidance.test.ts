import { describe, expect, it } from 'vitest'
import { defaultMarsConfig, MarsTerrainField, TIANWEN1_SPEC } from '@/core/mars'
import { V } from '@/core/math'
import { evaluateManualMarsSite, scanMarsHda, selectMarsCoarseTarget } from './marsHdaGuidance'

const nav = { t: 15, position: V.create(0, 0, 100), velocity: V.zero(), altitudeM: 100, propellantKg: 120 }
const flat = defaultMarsConfig({ terrainPreset: 'FLAT_CALIBRATION' })
const terrain = new MarsTerrainField(flat)

describe('火星光学粗避障和激光选址', () => {
  it('沙尘按比例衰减光学对比度，近背罩落区被排除且边缘有代价', () => {
    const high = { ...nav, altitudeM: 800, position: V.create(0, 0, 800) }
    const config = { ...flat, dustOpacity: 0.2 }
    const clear = selectMarsCoarseTarget(terrain, high, config)
    const storm = selectMarsCoarseTarget(terrain, high, { ...config, dustOpacity: 1 })
    expect(storm.map.opticalNoise[42]).toBeCloseTo(5 * clear.map.opticalNoise[42])
    const target = clear.target!
    const avoid = selectMarsCoarseTarget(terrain, high, config, { ...target, radiusM: 35 })
    expect(Math.hypot(avoid.target!.x - target.x, avoid.target!.y - target.y)).toBeGreaterThan(35)
    expect(avoid.map.cost.some((cost, i) => Number.isFinite(cost) && cost > clear.map.cost[i])).toBe(true)
    expect(selectMarsCoarseTarget(terrain, high, config, { x: 0, y: 0, radiusM: 150 }).target).toBeUndefined()
  })

  it.each(['SAFETY_MARGIN', 'MINIMUM_FUEL', 'FOOTPAD_AWARE', 'CONSERVATIVE_CENTER'] as const)(
    '%s 在 0.5 m 精扫 DEM 上避开禁区和玄武岩，人工复算得到相同拟合', strategy => {
      const config = defaultMarsConfig({ terrainPreset: 'BOULDER_FIELD', strategy })
      const zone = { x: 0, y: 0, radiusM: 6 }
      const { map, target } = scanMarsHda(new MarsTerrainField(config), nav, config, zone)
      expect([map.width, map.height, map.spacingM]).toEqual([101, 101, 0.5])
      expect(map.binocularBackup).toBe(false)
      expect(target?.safe).toBe(true)
      expect(Math.hypot(target!.x, target!.y)).toBeGreaterThan(zone.radiusM)
      const assessment = evaluateManualMarsSite(map, target!.x, target!.y, nav)
      expect(assessment.flags).toEqual(['SAFE'])
      expect(assessment.candidate.slopeRad).toBe(target!.slopeRad)
      expect(assessment.candidate.padResidualM).toBe(target!.padResidualM)
    })

  it('手动点击能区分图外、燃料不可达、沙尘与背罩风险，独立重评不改变 DEM', () => {
    const { map, target } = scanMarsHda(terrain, nav, { ...flat, dustOpacity: 0.95 })
    expect(map.binocularBackup).toBe(true)
    expect(target?.safe).toBe(true)
    expect(Math.hypot(target!.x, target!.y)).toBeLessThan(5)
    const clear = scanMarsHda(terrain, nav, flat)
    expect(clear.map.binocularBackup).toBe(false)
    expect(map.elevation[42]).not.toBe(clear.map.elevation[42])
    const clean = evaluateManualMarsSite(map, 0, 0, nav)
    const zone = { x: 0, y: 0, radiusM: 10 }
    expect(evaluateManualMarsSite(map, 0, 0, nav, TIANWEN1_SPEC, zone)).toMatchObject({
      inExclusion: true, highDust: true, flags: ['BACKSHELL_EXCLUSION'], candidate: { safe: false },
    })
    expect(evaluateManualMarsSite(map, 10, 5, { ...nav, propellantKg: 1 }).flags).toContain('OUT_OF_REACH')
    expect(evaluateManualMarsSite(map, 24, 0, nav).flags).toContain('OUTSIDE_MAP')
    expect(evaluateManualMarsSite(map, 0, 0, nav)).toEqual(clean)
    expect(scanMarsHda(terrain, nav, flat, { ...zone, radiusM: 40 }).target).toBeUndefined()
  })

  it('足垫下方平整但中心有凸岩时标记喷管碰撞风险，最省燃料策略执行侧移', () => {
    const config = { ...flat, customObstacles: [
      { id: 'rock', kind: 'BOULDER' as const, x: 0, y: 0, radiusM: 0.45, heightM: 0.55 },
    ] }
    const field = new MarsTerrainField(config)
    const fuel = scanMarsHda(field, nav, { ...config, strategy: 'MINIMUM_FUEL' })
    const safe = scanMarsHda(field, nav, { ...config, strategy: 'SAFETY_MARGIN' })
    const center = evaluateManualMarsSite(fuel.map, 0, 0, nav)
    expect(center.flags).toContain('NOZZLE_RISK')
    expect(center.candidate.safe).toBe(false)
    expect(fuel.target!.marginM).toBeLessThan(safe.target!.marginM)
    expect(Math.hypot(fuel.target!.x, fuel.target!.y)).toBeGreaterThan(2.35)
  })
})
