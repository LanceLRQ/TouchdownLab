import { MARS_BODY } from '@/core/bodies'
import { G0 } from '@/core/constants'
import { marsHash } from '@/core/mars/marsTerrain'
import { TIANWEN1_SPEC } from '@/core/mars/tianwen1Spec'
import type {
  MarsBackshellExclusion, MarsCandidate, MarsCoarseMap, MarsHazardMap, MarsManualSiteAssessment,
  MarsManualSiteFlag, MarsNavigation, MarsSimConfig,
} from '@/core/mars/types'
import { DEG } from '@/core/math'
import type { TerrainField } from '@/core/terrain'
import type { Vec3 } from '@/types'
import { euclideanDistanceTransform } from '../lunar/hazardMap'

const MAX_SLOPE = 8 * DEG
const MAX_ROUGHNESS_M = 0.15
const PAD_YAWS = [0, 15, 30, 45, 60, 75].map(angle => (angle + 45) * DEG)

function excluded(x: number, y: number, zone?: MarsBackshellExclusion) {
  return !!zone && (x - zone.x) ** 2 + (y - zone.y) ** 2 <= zone.radiusM ** 2
}

/** 800 m 光学粗扫。沙尘引起的对比度误差作用于观测值，不能污染动力学地形。 */
export function selectMarsCoarseTarget(terrain: TerrainField, nav: MarsNavigation,
  { seed, dustOpacity }: Pick<MarsSimConfig, 'seed' | 'dustOpacity'>, backshellExclusion?: MarsBackshellExclusion) {
  const width = 35, spacingM = 6, n = width * width
  const originX = nav.position.x - 102, originY = nav.position.y - 102
  const opticalNoise = new Float64Array(n), cost = new Float64Array(n).fill(Infinity)
  const elevation = new Float64Array(n), slopeRad = new Float64Array(n), safe = new Uint8Array(n)
  let target: Vec3 | undefined
  let best = Infinity
  for (let i = 0; i < n; i++) {
    const col = i % width, row = Math.floor(i / width)
    const x = originX + col * spacingM, y = originY + row * spacingM
    opticalNoise[i] = (2 * marsHash(seed, col, row) - 1) * dustOpacity * 0.9
    elevation[i] = terrain.heightAt(x, y) + opticalNoise[i]
  }
  for (let row = 1; row < width - 1; row++) {
    for (let col = 1; col < width - 1; col++) {
      const i = row * width + col
      const x = originX + col * spacingM, y = originY + row * spacingM
      const range = Math.hypot(x - nav.position.x, y - nav.position.y)
      const dx = elevation[i + 1] - elevation[i - 1], dy = elevation[i + width] - elevation[i - width]
      slopeRad[i] = Math.atan(Math.hypot(dx, dy) / (2 * spacingM))
      const shadow = Math.max(0, elevation[i - 1] - elevation[i], elevation[i - width] - elevation[i])
      if (range > 96 || slopeRad[i] > MAX_SLOPE || shadow > 1.5 || excluded(x, y, backshellExclusion)) continue
      const gap = backshellExclusion
        ? Math.hypot(x - backshellExclusion.x, y - backshellExclusion.y) - backshellExclusion.radiusM : Infinity
      safe[i] = 1
      cost[i] = slopeRad[i] / MAX_SLOPE + 0.6 * shadow + range / 96 + 2 * Math.exp(-gap / 20)
      if (cost[i] < best) {
        best = cost[i]
        target = { x, y, z: elevation[i] }
      }
    }
  }
  const map: MarsCoarseMap = { width, height: width, originX, originY, spacingM, elevation, slopeRad, safe,
    dustOpacity, backshellExclusion, opticalNoise, cost }
  return { map, target }
}

function height(map: MarsHazardMap, x: number, y: number) {
  const u = (x - map.originX) / map.spacingM, v = (y - map.originY) / map.spacingM
  const col = Math.floor(u), row = Math.floor(v), sx = u - col, sy = v - row
  const i = row * map.width + col, next = i + map.width, z = map.elevation
  return (1 - sy) * ((1 - sx) * z[i] + sx * z[i + 1]) + sy * ((1 - sx) * z[next] + sx * z[next + 1])
}

/** 人工预览与 AI 共用同一张观测图和四足平面拟合，只有选择策略影响排序。 */
export function evaluateManualMarsSite(map: MarsHazardMap, x: number, y: number, nav: MarsNavigation,
  spec = TIANWEN1_SPEC, backshellExclusion = map.backshellExclusion): MarsManualSiteAssessment {
  const radius = spec.footpadRadiusM
  const u = (x - map.originX) / map.spacingM, v = (y - map.originY) / map.spacingM
  const inMap = Math.min(u, v, map.width - 1 - u, map.height - 1 - v) * map.spacingM > radius
  const i = Math.round(v) * map.width + Math.round(u)
  const inExclusion = excluded(x, y, backshellExclusion)
  const distanceM = Math.hypot(x - nav.position.x, y - nav.position.y)
  // 预留 30 m 缓降与稳姿时间，横移按 1 m/s² 三次轨迹、最大倾角 24° 估算。
  const flow = (spec.dryMassKg + nav.propellantKg) * MARS_BODY.surfaceGravityApprox / (G0 * spec.mainEngine.ispS)
  const reserveS = 4 + Math.min(nav.altitudeM, 30) / 1.5
  const descentS = Math.max(0, nav.altitudeM - 30) / 6
  const transferS = Math.sqrt(6 * distanceM)
  const tiltFactor = 1 / Math.cos(24 * DEG)
  const availableS = nav.propellantKg / flow - reserveS
  // 侧移与下降重叠时只计倾斜的额外油耗，下降段结束后才全额计入悬停侧移。
  const lateralS = Math.max(0, Math.min((availableS - descentS) / (tiltFactor - 1), availableS / tiltFactor))
  const reachableRadiusM = lateralS ** 2 / 6
  const fuelKg = flow * (reserveS + Math.max(descentS, transferS) + transferS * (tiltFactor - 1))
  const reachable = fuelKg <= nav.propellantKg
  const flags: MarsManualSiteFlag[] = []
  if (!inMap) flags.push('OUTSIDE_MAP')
  if (inExclusion) flags.push('BACKSHELL_EXCLUSION')
  if (!reachable) flags.push('OUT_OF_REACH')
  const roughnessM = inMap ? map.roughnessM[i] : 0, marginM = inMap ? map.marginM[i] : 0
  let z = nav.position.z - nav.altitudeM, slopeRad = 0, yawRad = 0, padResidualM = 0, cost = Infinity
  if (inMap) {
    for (const angle of PAD_YAWS) {
      const dx = radius * Math.cos(angle), dy = radius * Math.sin(angle)
      const a = height(map, x + dx, y + dy), b = height(map, x - dy, y + dx)
      const c = height(map, x - dx, y - dy), d = height(map, x + dy, y - dx)
      // 两对对角足垫正交，各自给出坡度分量。中心高度之差为四足共面残差的极差。
      const tilt = Math.atan(Math.hypot(a - c, b - d) / (2 * radius))
      const residual = Math.abs(a + c - b - d) / 2
      const risk = tilt / MAX_SLOPE + residual / spec.legStrokeM
      if (risk >= cost) continue
      cost = risk
      z = (a + b + c + d) / 4
      slopeRad = tilt
      yawRad = angle - Math.PI / 4
      padResidualM = residual
    }
    if (Math.max(map.slopeRad[i], slopeRad) > MAX_SLOPE) flags.push('STEEP_SLOPE')
    if (roughnessM > MAX_ROUGHNESS_M || marginM < radius) flags.push('ROUGH_TERRAIN')
    if (padResidualM > spec.legStrokeM * 0.6) flags.push('PAD_SPREAD')
    if (height(map, x, y) - z > 0.3) flags.push('NOZZLE_RISK')
  }
  const candidate = { x, y, z, slopeRad, roughnessM, yawRad, marginM, fuelKg, cost, padResidualM, safe: !flags.length }
  if (!flags.length) flags.push('SAFE')
  return { candidate, inMap, inExclusion, flags, distanceM, reachableRadiusM, reachable, highDust: map.dustOpacity >= 0.7 }
}

/** 悬停时按正射激光测距构造 50 m × 50 m DEM，双目相机作为独立备份。 */
export function scanMarsHda(terrain: TerrainField, nav: MarsNavigation,
  { dustOpacity, strategy }: Pick<MarsSimConfig, 'dustOpacity' | 'strategy'>, backshellExclusion?: MarsBackshellExclusion) {
  const width = 101, spacingM = 0.5, n = width * width
  const originX = nav.position.x - 25, originY = nav.position.y - 25
  const elevation = new Float64Array(n), slopeRad = new Float64Array(n)
  const roughnessM = new Float64Array(n), safe = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const x = originX + (i % width) * spacingM, y = originY + Math.floor(i / width) * spacingM
    const range = nav.position.z - terrain.heightAt(x, y)
    elevation[i] = nav.position.z - Math.round(range * 1000) / 1000
  }
  for (let row = 1; row < width - 1; row++) {
    for (let col = 1; col < width - 1; col++) {
      const i = row * width + col
      const dx = (elevation[i + 1] - elevation[i - 1]) / 2, dy = (elevation[i + width] - elevation[i - width]) / 2
      slopeRad[i] = Math.atan(Math.hypot(dx, dy) / spacingM)
      for (let j = -1; j <= 1; j++) {
        for (let k = -1; k <= 1; k++) {
          const dz = elevation[i + j * width + k] - elevation[i] - k * dx - j * dy
          roughnessM[i] = Math.max(roughnessM[i], Math.abs(dz))
        }
      }
      if (slopeRad[i] <= MAX_SLOPE && roughnessM[i] <= MAX_ROUGHNESS_M &&
        !excluded(originX + col * spacingM, originY + row * spacingM, backshellExclusion)) safe[i] = 1
    }
  }
  const marginM = euclideanDistanceTransform(safe, width, width, spacingM)
  const map: MarsHazardMap = { width, height: width, originX, originY, spacingM, elevation, slopeRad, safe,
    roughnessM, marginM, dustOpacity, backshellExclusion, binocularBackup: true }
  let target: MarsCandidate | undefined
  for (let i = 0; i < n; i++) {
    if (marginM[i] < TIANWEN1_SPEC.footpadRadiusM) continue
    const x = originX + (i % width) * spacingM, y = originY + Math.floor(i / width) * spacingM
    const { candidate, distanceM } = evaluateManualMarsSite(map, x, y, nav)
    if (!candidate.safe) continue
    const risk = candidate.cost + candidate.roughnessM / MAX_ROUGHNESS_M, clearance = Math.exp(-marginM[i] / 3)
    let cost: number
    switch (strategy) {
      case 'SAFETY_MARGIN': cost = clearance + 0.3 * risk + distanceM / 180; break
      case 'MINIMUM_FUEL': cost = candidate.fuelKg + 0.01 * risk; break
      case 'FOOTPAD_AWARE': cost = candidate.cost + candidate.padResidualM / 0.05 + distanceM / 250; break
      case 'CONSERVATIVE_CENTER': cost = distanceM / 12 + 0.3 * risk + 0.5 * clearance; break
    }
    if (!target || cost < target.cost) target = { ...candidate, cost }
  }
  return { map, target }
}
