import { MARS_BODY } from '@/core/bodies'
import { smoothstep, V } from '@/core/math'
import type { TerrainField, TerrainRaycastHit } from '@/core/terrain'
import type { Vec3 } from '@/types'
import type { MarsObstacle, MarsSimConfig, MarsTerrainPreset } from './types'

/** 按格点取样，调整扫描顺序或回拨时间不会改变地貌与观测噪声。 */
export function marsHash(seed: number, x: number, y: number) {
  let h = seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77)
  h = Math.imul(h ^ h >>> 16, 0x7feb352d)
  h = Math.imul(h ^ h >>> 15, 0x846ca68b)
  return ((h ^ h >>> 16) >>> 0) / 0x100000000
}

/** 编辑器的随机放障与预设分离，返回可移动、删除或保存到 customObstacles 的独立记录。 */
export function generateMarsObstacles(seed: number, count: number, center = { x: 0, y: 0 }, radiusM = 25): MarsObstacle[] {
  return Array.from({ length: count }, (_, i) => {
    const r = radiusM * Math.sqrt(marsHash(seed, i, 0))
    const a = 2 * Math.PI * marsHash(seed, i, 1)
    const crater = marsHash(seed, i, 2) < 0.2
    const radius = (crater ? 4 : 0.5) * (0.6 + marsHash(seed, i, 3))
    return { id: `auto-${seed}-${i}`, kind: crater ? 'CRATER' : 'BOULDER',
      x: center.x + r * Math.cos(a), y: center.y + r * Math.sin(a), radiusM: radius,
      heightM: radius * (crater ? 0.14 : 0.95), azimuthRad: Math.PI * marsHash(seed, i, 4) }
  })
}

const PRESETS = {
  NOMINAL_UTOPIA: { rockM: 11, craterM: 54, duneM: 0.08 },
  BOULDER_FIELD: { rockM: 5, craterM: 54, duneM: 0.08 },
  CRATER_RIM: { rockM: 10, craterM: 32, duneM: 0.07 },
  DUNE_SLOPE: { rockM: 14, craterM: 64, duneM: 0.55 },
  DUST_STORM: { rockM: 7, craterM: 43, duneM: 0.22 },
  FLAT_CALIBRATION: { rockM: 0, craterM: 0, duneM: 0 },
} satisfies Record<MarsTerrainPreset, { rockM: number; craterM: number; duneM: number }>

// 标定场在曲率落差不足 1 mm 的站心附近保持严格平面。
const CALIBRATION_FLATNESS_M = 0.001

function relief(obstacle: MarsObstacle, x: number, y: number) {
  const { radiusM, heightM, azimuthRad = 0 } = obstacle
  const dx = (x - obstacle.x) / radiusM, dy = (y - obstacle.y) / radiusM
  const r2 = dx * dx + dy * dy
  if (obstacle.kind === 'CRATER') {
    // 浅碟形坑底与退化的低缓环缘。坑外 1.35 R 处回到原始高程。
    if (r2 >= 1.35 ** 2) return 0
    const r = Math.sqrt(r2)
    return heightM * (0.12 * smoothstep(0.35, 0, Math.abs(r - 1)) - Math.max(0, 1 - r2) ** 2)
  }
  if (r2 >= 1) return 0
  const c = Math.cos(azimuthRad), s = Math.sin(azimuthRad)
  const u = dx * c + dy * s
  if (obstacle.kind === 'SLOPE_PATCH') return heightM * u * (1 - r2) ** 2
  // 正八边形的面距，冠部斜率小、侧壁斜率大。
  const v = dy * c - dx * s
  const d = Math.max(Math.abs(u), Math.abs(v), (Math.abs(u) + Math.abs(v)) * Math.SQRT1_2) / Math.cos(Math.PI / 8)
  return heightM * Math.max(0, Math.min(1 - 0.2 * d, 1.4 * (1 - d)))
}

export class MarsTerrainField implements TerrainField {
  readonly kind = 'HEIGHTMAP_DEM'
  readonly obstacles: readonly MarsObstacle[]
  private readonly seed: number
  private readonly preset: typeof PRESETS[MarsTerrainPreset]
  private readonly phase: number
  private readonly duneDatum: number
  private readonly slopeBound: number

  constructor({ terrainPreset, seed, customObstacles }: Pick<MarsSimConfig, 'terrainPreset' | 'seed' | 'customObstacles'>) {
    this.seed = seed
    this.preset = PRESETS[terrainPreset]
    this.phase = 2 * Math.PI * marsHash(seed, 2, 1)
    this.duneDatum = 1.08 * Math.sin(this.phase)
    const obstacles = customObstacles.map(item => ({ ...item }))
    if (terrainPreset === 'CRATER_RIM') {
      obstacles.push({ id: 'rim', kind: 'CRATER', x: -14, y: 0, radiusM: 14, heightM: 2.5 })
    }
    this.obstacles = obstacles
    this.slopeBound = obstacles.reduce((g, item) => g + 2 * item.heightM / item.radiusM, this.preset.rockM ? 3.5 : 0)
  }

  // 各尺度每格一物，轮廓完全落在格内。任意落区均按 ENU 绝对坐标生成，无须初始化整幅地图。
  private feature(i: number, j: number, crater: boolean): MarsObstacle {
    const side = crater ? this.preset.craterM : this.preset.rockM
    const seed = this.seed ^ (crater ? 0x178e2a : 0x828544)
    const radiusM = (crater ? 6 : 0.55) * (0.6 + marsHash(seed, i, j))
    const span = side - (crater ? 2.7 : 2) * radiusM
    const x = (i + 0.5) * side + (marsHash(seed + 1, i, j) - 0.5) * span
    const y = (j + 0.5) * side + (marsHash(seed + 2, i, j) - 0.5) * span
    return { id: `${crater ? 'crater' : 'rock'}-${i}-${j}`, kind: crater ? 'CRATER' : 'BOULDER',
      x, y, radiusM, heightM: radiusM * (crater ? 0.12 : 0.65 + 0.5 * marsHash(seed + 3, i, j)),
      azimuthRad: Math.PI * marsHash(seed + 4, i, j) }
  }

  /** 供局部网格与火星车查询同一批岩块和撞击坑。 */
  obstaclesIn(x: number, y: number, radiusM: number): MarsObstacle[] {
    const result: MarsObstacle[] = []
    const include = (item: MarsObstacle) => {
      const reach = radiusM + (item.kind === 'CRATER' ? 1.35 : 1) * item.radiusM
      if ((item.x - x) ** 2 + (item.y - y) ** 2 <= reach ** 2) result.push(item)
    }
    this.obstacles.forEach(include)
    for (const side of [this.preset.rockM, this.preset.craterM]) {
      if (!side) continue
      for (let i = Math.floor((x - radiusM) / side); i <= Math.floor((x + radiusM) / side); i++) {
        for (let j = Math.floor((y - radiusM) / side); j <= Math.floor((y + radiusM) / side); j++) {
          include(this.feature(i, j, side === this.preset.craterM))
        }
      }
    }
    return result
  }

  isRockAt(x: number, y: number, clearanceM = 0) {
    return this.obstaclesIn(x, y, clearanceM).some(item => item.kind === 'BOULDER')
  }

  heightAt(x: number, y: number): number {
    const { rockM, craterM, duneM } = this.preset
    // 所有预设共用站心切面下的火面曲率，保证远离目标时切换到局部测高仍连续。
    let h = -(x * x + y * y) / (2 * MARS_BODY.equatorialRadius)
    if (rockM) {
      h += 1.6 * Math.sin(0.011 * x) * Math.cos(0.009 * y + this.phase) + 0.38 * Math.sin(0.038 * y)
      const u = 0.8 * x + 0.6 * y
      h += duneM * (Math.sin(0.32 * u + this.phase) + 0.08 * Math.sin(2.3 * u + this.phase) - this.duneDatum)
      h += relief(this.feature(Math.floor(x / craterM), Math.floor(y / craterM), true), x, y)
      h += relief(this.feature(Math.floor(x / rockM), Math.floor(y / rockM), false), x, y)
    } else {
      h = Math.min(0, h + CALIBRATION_FLATNESS_M)
    }
    for (const obstacle of this.obstacles) h += relief(obstacle, x, y)
    return h
  }

  normalAt(x: number, y: number): Vec3 {
    const d = 0.01
    return V.normalize({ x: this.heightAt(x - d, y) - this.heightAt(x + d, y),
      y: this.heightAt(x, y - d) - this.heightAt(x, y + d), z: 2 * d })
  }

  raycast(origin: Vec3, direction: Vec3, maxDistance = Infinity): TerrainRaycastHit | null {
    const length = V.length(direction)
    if (!length || maxDistance < 0) return null
    const d = V.scale(direction, 1 / length)
    const horizontal = Math.hypot(d.x, d.y)
    if (!horizontal) {
      const z = this.heightAt(origin.x, origin.y)
      const distance = (z - origin.z) / d.z
      if (distance < 0 || distance > maxDistance) return null
      const point = { x: origin.x + d.x * distance, y: origin.y + d.y * distance, z }
      return { distance, point, normal: this.normalAt(point.x, point.y) }
    }
    let slope = this.slopeBound
    if (!this.preset.rockM) {
      // 标定场基面最高为 0，向上射线只需检查手工障碍。其余方向按火面投影范围限制行程。
      const radius = MARS_BODY.equatorialRadius, offset = Math.hypot(origin.x, origin.y)
      const end = origin.z > 0 && d.z >= 0 ? this.obstacles.reduce((far, o) =>
        Math.max(far, Math.hypot(o.x - origin.x, o.y - origin.y) + o.radiusM * 1.35), 0) : radius + offset
      maxDistance = Math.min(end / horizontal, maxDistance)
      slope += (offset + maxDistance * horizontal) / radius
    }
    const closure = Math.abs(d.z) + slope * horizontal
    // 用最大坡度限制每一步的水平行程，防止斜射线越过狭窄岩块。
    let distance = 0
    while (Number.isFinite(distance) && distance <= maxDistance) {
      const x = origin.x + distance * d.x, y = origin.y + distance * d.y
      const z = this.heightAt(x, y)
      const separation = Math.abs(origin.z + distance * d.z - z)
      if (separation <= 1e-6) return { distance, point: { x, y, z }, normal: this.normalAt(x, y) }
      distance += separation / closure
    }
    return null
  }
}
