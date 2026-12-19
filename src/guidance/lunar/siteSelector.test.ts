import { describe, expect, it } from 'vitest'
import type { HazardMapGrid, LunarNavigation } from '@/core/lunar/types'
import { DEG, Q } from '@/core/math'
import { evaluateFootpadLanding, evaluateManualSite, selectLunarSite } from './siteSelector'

const nav: LunarNavigation = {
  t: 14, position: { x: 0, y: 0, z: 100 }, velocity: { x: 0, y: 0, z: 0 },
  attitude: Q.identity(), angularVelocity: { x: 0, y: 0, z: 0 },
  propellantKg: 90, altitudeM: 100, gammaCutoff: false,
}

function grid(heightAt = (_x: number, _y: number) => 0): HazardMapGrid {
  const width = 101, height = 101, spacingM = 0.5
  const originX = -25, originY = -25
  const length = width * height
  return {
    width, height, spacingM, originX, originY,
    elevation: Float64Array.from({ length }, (_, i) => heightAt(originX + (i % width) * spacingM, originY + Math.floor(i / width) * spacingM)),
    slopeRad: new Float64Array(length), roughnessM: new Float64Array(length),
    occlusion: new Float64Array(length), marginM: new Float64Array(length).fill(8),
    safe: new Uint8Array(length).fill(1),
  }
}

describe('lunar site selection', () => {
  it('keeps a fuel-limited target inside its reachable disk', () => {
    const map = grid()
    map.slopeRad.fill(7 * DEG)
    map.roughnessM.fill(0.18)
    for (let i = 0; i < map.safe.length; i++) {
      if (i % map.width > 94) {
        map.slopeRad[i] = 0
        map.roughnessM[i] = 0
      }
    }
    const limited = { ...nav, propellantKg: 29 }
    const baseline = selectLunarSite(map, 'BASELINE_COST', limited)
    const fuel = selectLunarSite(map, 'FUEL_REACHABLE', limited)
    expect(baseline.target!.x).toBeGreaterThan(19)
    expect(Math.hypot(fuel.target!.x, fuel.target!.y)).toBeLessThanOrEqual(fuel.reachableRadiusM!)
    expect(fuel.reachableRadiusM!).toBeLessThan(Math.hypot(baseline.target!.x, baseline.target!.y))
    expect(fuel.candidates).toHaveLength(3)

    const higher = selectLunarSite(map, 'FUEL_REACHABLE', { ...limited, altitudeM: 145 })
    expect(higher.reachableRadiusM).toBe(0)
    expect(higher.target).toMatchObject({ x: 0, y: 0 })
  })

  it('finds a feasible yaw and physical landing plane beyond the standard slope envelope', () => {
    const slope = Math.tan(9 * DEG)
    const map = grid((x, y) => slope * x + (x === 1.5 && y === 1.5 ? 0.4 : 0))
    map.safe.fill(0)
    map.marginM.fill(0)
    map.slopeRad.fill(9 * DEG)
    const baseline = selectLunarSite(map, 'BASELINE_COST', nav)
    const feet = selectLunarSite(map, 'FOOTPAD_AWARE', nav)
    expect(baseline.target!.safe).toBe(false)
    expect(feet.target!.safe).toBe(true)
    expect(feet.target!.slopeRad).toBeCloseTo(9 * DEG, 3)
    expect(feet.target!.padResidualM).toBeLessThan(0.06)
    expect(evaluateFootpadLanding(map, 0, 0, 0)!.residualM)
      .toBeGreaterThan(evaluateFootpadLanding(map, 0, 0, 45 * DEG)!.residualM)
  })

  it('rejects a rock under the nozzle even when all four pads are coplanar', () => {
    const map = grid((x, y) => x === 0 && y === 0 ? 0.36 : 0)
    const footprint = evaluateFootpadLanding(map, 0, 0, 45 * DEG)!
    expect(footprint.residualM).toBeCloseTo(0)
    expect(footprint.nozzleObstacleM).toBeCloseTo(0.36)
    expect(footprint.feasible).toBe(false)
  })
})

describe('manual site assessment', () => {
  it('shares the AI fuel envelope and selects a feasible four-pad heading', () => {
    const map = grid((x, y) => x === 1.5 && y === 1.5 ? 0.5 : 0)
    const site = evaluateManualSite(map, 0, 0, nav)
    expect(site).toMatchObject({ inMap: true, reachable: true, flags: ['SAFE'], candidate: { safe: true, fuelKg: 0 } })
    expect(site.candidate.yawRad).toBeGreaterThan(0)
    expect(site.candidate.padResidualM).toBeCloseTo(0)
    const low = { ...nav, propellantKg: 25 }
    const far = evaluateManualSite(map, 20, 0, low)
    expect(far).toMatchObject({ reachable: false, distanceM: 20, flags: ['OUT_OF_REACH'] })
    expect(far.reachableRadiusM).toBe(selectLunarSite(map, 'FUEL_REACHABLE', low).reachableRadiusM)
    expect(far.candidate.fuelKg).toBeGreaterThan(0)
  })

  it('reports simultaneous slope, roughness, occlusion and nozzle hazards', () => {
    const map = grid((x, y) => x === 0 && y === 0 ? 0.6 : 0)
    map.slopeRad.fill(10 * DEG)
    map.roughnessM.fill(0.4)
    map.occlusion.fill(0.2)
    const site = evaluateManualSite(map, 0, 0, nav)
    expect(site.flags).toEqual(['STEEP_SLOPE', 'ROUGH_TERRAIN', 'OCCLUDED', 'NOZZLE_RISK'])
    expect(site.candidate.safe).toBe(false)
    expect(site.candidate.nozzleObstacleM).toBeCloseTo(0.6)
    const saddle = grid((x, y) => x * y + 0.5 * (x * x - y * y))
    expect(evaluateManualSite(saddle, 0, 0, nav).flags).toContain('PAD_SPREAD')
  })

  it('preserves finite ENU coordinates and uses nominal height for missing terrain', () => {
    const map = grid()
    map.elevation.fill(NaN)
    for (const x of [0, 26, NaN]) {
      const site = evaluateManualSite(map, x, 3, nav)
      expect(site).toMatchObject({ inMap: false, flags: ['OCCLUDED'], candidate: { x: x || 0, y: 3, z: 0, safe: false } })
    }
  })
})
