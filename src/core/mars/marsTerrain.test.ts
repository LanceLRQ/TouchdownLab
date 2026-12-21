import { describe, expect, it } from 'vitest'
import { V } from '@/core/math'
import { generateMarsObstacles, MarsTerrainField } from './marsTerrain'
import { defaultMarsConfig, MARS_TERRAIN_PRESETS } from './tianwen1Spec'

describe('乌托邦平原地形', () => {
  it('六种预设的局部与远距地貌可按种子重建，查询顺序不改变高程', () => {
    const samples = MARS_TERRAIN_PRESETS.map(terrainPreset => {
      const config = defaultMarsConfig({ terrainPreset })
      const first = new MarsTerrainField(config), second = new MarsTerrainField(config)
      const near = first.heightAt(-11.2, 3), far = first.heightAt(6467, -1232)
      expect(second.heightAt(6467, -1232)).toBe(far)
      expect(second.heightAt(-11.2, 3)).toBe(near)
      const features = first.obstaclesIn(6467, -1232, 65)
      if (terrainPreset === 'FLAT_CALIBRATION') {
        expect(features).toHaveLength(0)
        expect([near, far]).toEqual([0, 0])
      } else {
        expect(features.some(o => o.kind === 'BOULDER')).toBe(true)
        expect(features.some(o => o.kind === 'CRATER')).toBe(true)
        expect(new MarsTerrainField({ ...config, seed: config.seed + 1 }).heightAt(-11.2, 3)).not.toBe(near)
      }
      return [near, far, features.length].join(',')
    })
    expect(new Set(samples).size).toBe(6)
    expect(new MarsTerrainField(defaultMarsConfig()).heightAt(0, 0)).toBeCloseTo(0, 12)
  })

  it('沙丘长短波沿同一法向排列，横穿波峰的起伏大于沿脊移动', () => {
    const field = new MarsTerrainField(defaultMarsConfig({ terrainPreset: 'DUNE_SLOPE' }))
    const profile = (x: number, y: number) => Array.from({ length: 21 }, (_, i) =>
      field.heightAt((i - 10) * x, (i - 10) * y))
    const relief = (a: number[]) => Math.max(...a) - Math.min(...a)
    expect(relief(profile(0.8, 0.6))).toBeGreaterThan(relief(profile(-0.6, 0.8)))
  })

  it('编辑器放障可复现，移动与删除通过重建生效，不改变已有地形', () => {
    const obstacles = generateMarsObstacles(45, 20, { x: 50, y: -80 }, 16)
    expect(generateMarsObstacles(45, 20, { x: 50, y: -80 }, 16)).toEqual(obstacles)
    expect(obstacles.every(o => Math.hypot(o.x - 50, o.y + 80) <= 16)).toBe(true)
    const boulder = { ...obstacles[0], kind: 'BOULDER' as const, x: 2, y: 0, radiusM: 1, heightM: 1 }
    const config = defaultMarsConfig({ terrainPreset: 'FLAT_CALIBRATION' })
    const field = new MarsTerrainField({ ...config, customObstacles: [boulder] })
    expect(new MarsTerrainField(config).raycast(V.create(0, 0, 1), V.create(0, 0, 1))).toBeNull()
    boulder.x = 4
    expect(field.heightAt(2, 0)).toBe(1)
    expect(field.isRockAt(0, 0, 0.9)).toBe(false)
    expect(field.isRockAt(0, 0, 1)).toBe(true)
    expect(new MarsTerrainField({ ...config, customObstacles: [boulder] }).heightAt(4, 0)).toBe(1)
    expect(new MarsTerrainField(config).heightAt(2, 0)).toBe(0)
  })

  it('浅坑低缘与定向坡的法线、足垫和射线共用同一高程', () => {
    const field = new MarsTerrainField(defaultMarsConfig({ terrainPreset: 'FLAT_CALIBRATION', customObstacles: [
      { id: 'c', kind: 'CRATER', x: 10, y: 0, radiusM: 4, heightM: 0.5 },
      { id: 's', kind: 'SLOPE_PATCH', x: 0, y: 0, radiusM: 5, heightM: 0.5 },
    ] }))
    expect(field.heightAt(10, 0)).toBe(-0.5)
    expect(field.heightAt(14, 0)).toBeCloseTo(0.06)
    const normal = field.normalAt(0, 0)
    expect(V.length(normal)).toBeCloseTo(1)
    expect(normal.x / normal.z).toBeCloseTo(-0.1)
    const origin = V.create(10, 0, 100), down = V.create(0, 0, -3)
    expect(field.raycast(origin, down)?.distance).toBe(100.5)
    expect(field.raycast(origin, down, 100)).toBeNull()
    expect(field.raycast(origin, V.zero())).toBeNull()
    expect(field.raycast(origin, V.negate(down))).toBeNull()
  })

  it('低仰角射线首先遇到狭窄的岩块侧壁', () => {
    const field = new MarsTerrainField(defaultMarsConfig({ terrainPreset: 'FLAT_CALIBRATION', customObstacles: [
      { id: 'r', kind: 'BOULDER', x: 4, y: 0, radiusM: 0.23, heightM: 0.51 },
    ] }))
    const hit = field.raycast(V.create(0, 0, 0.25), V.create(3, 0, -0.01), 10)!
    expect(hit.distance).toBeGreaterThan(3.77)
    expect(hit.distance).toBeLessThan(4)
    expect(hit.normal.x).toBeLessThan(-0.8)
    expect(hit.point.z).toBeCloseTo(0.25 - hit.point.x / 300, 5)
    expect(field.raycast(V.create(0, 0, 0.8), V.create(1, 0, 0))).toBeNull()
  })
})
