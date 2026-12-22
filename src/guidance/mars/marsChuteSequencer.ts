import { TIANWEN1_SPEC as spec, UTOPIA_LZ } from '@/core/mars/tianwen1Spec'
import type { MarsBackshellExclusion, MarsManualAvoidanceDir, MarsPose } from '@/core/mars/types'
import { V } from '@/core/math'
import type { Vec3 } from '@/types'

export const MARS_BACKSHELL_ALTITUDE_M = 1300

// 董捷等《火星伞降段多体动力学特性分析与安全设计研究》§4，惯导累计速度增量与时间窗联合判定。
export function marsJettisonHeatshield(chuteElapsedS: number, chuteDeltaVMps: number) {
  return chuteElapsedS >= 17 && (chuteDeltaVMps >= 320 || chuteElapsedS >= 28)
}

export function marsChuteSequence(mach: number, qPa: number, aoaDeg: number, altitudeAglM: number, chuteElapsedS?: number, chuteDeltaVMps = 0) {
  const { maxMach, maxQPa, maxAoaDeg, minDeployMach, deployMach, minDeployEllipsoidM } = spec.chute
  const machOk = mach <= maxMach, qOk = qPa <= maxQPa, aoaOk = Math.abs(aoaDeg) <= maxAoaDeg
  return {
    machOk, qOk, aoaOk,
    deployTrimWing: mach <= 2.85,
    // 自动窗口的 4 km 下限相对火星椭球面，手动挑战仍可在窗口外强制弹伞。
    deployChute: chuteElapsedS === undefined && altitudeAglM + UTOPIA_LZ.elevation >= minDeployEllipsoidM &&
      mach >= minDeployMach && mach <= deployMach && machOk && qOk && aoaOk,
    jettisonHeatshield: chuteElapsedS !== undefined && marsJettisonHeatshield(chuteElapsedS, chuteDeltaVMps),
    separateBackshell: altitudeAglM <= MARS_BACKSHELL_ALTITUDE_M,
  }
}

/** 以分离后 7 s 的水平外推位置判定背罩落区冲突，自动向远离落区的一侧脱离。 */
export function marsAvoidanceVelocity({ positionEnu: p, velocityEnu: v }: MarsPose, wind: Vec3,
  exclusion: MarsBackshellExclusion, direction: MarsManualAvoidanceDir = 'AUTO'): Vec3 | undefined {
  const dx = p.x + 7 * v.x - exclusion.x, dy = p.y + 7 * v.y - exclusion.y
  if (direction === 'AUTO' && Math.hypot(v.x, v.y) >= 25 && Math.hypot(dx, dy) > exclusion.radiusM) return
  const upwind = Math.hypot(wind.x, wind.y) > 0 ? V.create(-wind.x, -wind.y) : V.create(0, 1)
  const axes = {
    AUTO: Math.hypot(dx, dy) > 1 ? V.create(dx, dy) : upwind,
    UPWIND: upwind, EAST: V.create(1), WEST: V.create(-1), NORTH: V.create(0, 1), SOUTH: V.create(0, -1),
  }
  return V.scale(V.normalize(axes[direction]), 15)
}
