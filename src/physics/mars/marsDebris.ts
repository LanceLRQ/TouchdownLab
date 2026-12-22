import { Q, V } from '@/core/math'
import { TIANWEN1_SPEC as spec, UTOPIA_LZ } from '@/core/mars/tianwen1Spec'
import type { MarsDebrisBody, MarsLanderState, MarsOrbiterState, MarsPose, MarsSimConfig, MarsState } from '@/core/mars/types'
import type { TerrainField } from '@/core/terrain'
import { stepSkipOrbit } from '../skipReentryDynamics'
import { marsAtmosphereAt, marsWindAt } from './marsAtmosphere'
import { marsFrames, marsGravity } from './marsEntryDynamics'

/** 解锁时沿进入舱本体 +Z 退出对接环，随后环绕器独立沿当地法线抬轨。 */
export function stepMarsOrbiter(body: MarsOrbiterState, entry: MarsPose & Pick<MarsState, 't' | 'attitudeEnu'>, dt: number): MarsOrbiterState {
  const { separationS, separationSpeedMps, ignitionS, cutoffS, thrustN, massKg } = spec.orbiter
  const { t, positionEnu, velocityEnu, attitudeEnu } = entry
  if (t < separationS) return { ...body, positionEnu, velocityEnu }
  // 上一帧的推力作用于本步，步末时刻的推力与事件、尾焰同步。
  const burn = V.scale(body.burnDirectionEnu, body.thrustN / massKg)
  const { r, v } = body.separated
    ? stepSkipOrbit({ r: body.positionEnu, v: body.velocityEnu }, dt, (p, u) => V.add(marsGravity(p, u), burn))
    : { r: positionEnu, v: V.add(velocityEnu, Q.rotate(attitudeEnu, V.create(0, 0, separationSpeedMps))) }
  const up = marsFrames.localUp(marsFrames.enuToEci(r, UTOPIA_LZ, 0))
  const burnDirectionEnu = marsFrames.eciVectorToEnu(up, UTOPIA_LZ, 0)
  return { positionEnu: r, velocityEnu: v, separated: true, releaseAttitudeEnu: body.releaseAttitudeEnu ?? attitudeEnu,
    thrustN: t >= ignitionS && t < cutoffS ? thrustN : 0, burnDirectionEnu }
}

export function releaseMarsDebris(kind: MarsDebrisBody['kind'], pose: MarsPose & Pick<MarsLanderState, 'attitudeEnu'>, t: number): MarsDebrisBody {
  const kick = kind === 'HEATSHIELD' ? -2 : 1.5
  return { kind, releasedAtS: t, releaseAttitudeEnu: pose.attitudeEnu,
    positionEnu: pose.positionEnu, velocityEnu: V.add(pose.velocityEnu, V.create(0, 0, kick)) }
}

export function stepMarsDebris(body: MarsDebrisBody, config: MarsSimConfig, terrain: TerrainField, t: number, dt: number): MarsDebrisBody {
  if (body.impactEnu) return body
  // 脱离后大底翻滚，按一周 |cos θ| 的均值计算等效迎风面积。正对来流 Cd 估算为 1.3。
  const areaMass = body.kind === 'HEATSHIELD'
    ? 1.3 * spec.referenceAreaM2 * (2 / Math.PI) / spec.heatshieldMassKg
    : spec.chute.areaM2 * spec.chute.cd / spec.backshellMassKg
  const { positionEnu: r, velocityEnu: v } = body
  const ground = terrain.heightAt(r.x, r.y)
  const next = stepSkipOrbit({ r, v }, dt, (p, u) => {
    const h = p.z - ground
    const air = V.sub(u, marsWindAt(h, config.windSpeedMps, config.windDirDeg))
    const density = marsAtmosphereAt(h, config.densityScale).density
    return V.add(marsGravity(p, u), V.scale(air, -0.5 * density * areaMass * V.length(air)))
  })
  if (next.r.z > terrain.heightAt(next.r.x, next.r.y)) return { ...body, positionEnu: next.r, velocityEnu: next.v }
  // 在最后一步的轨迹弦上求实际地形的交点，撞击时刻不量化到步末。
  let lo = 0, hi = 1
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2
    const p = V.lerp(r, next.r, mid)
    if (p.z > terrain.heightAt(p.x, p.y)) lo = mid
    else hi = mid
  }
  const impactEnu = V.lerp(r, next.r, hi)
  impactEnu.z = terrain.heightAt(impactEnu.x, impactEnu.y)
  return { ...body, impactTimeS: t - dt + hi * dt, impactEnu, positionEnu: impactEnu, velocityEnu: V.zero() }
}

/** 落区预测用较粗步长，真值落骸仍由仿真固定步推进。 */
export function predictMarsImpact(body: MarsDebrisBody, config: MarsSimConfig, terrain: TerrainField) {
  let p = body
  for (let i = 1; !p.impactEnu && i <= 1200; i++) p = stepMarsDebris(p, config, terrain, i / 2, 0.5)
  return p.positionEnu
}

export function marsBackshellSeparation(body: MarsDebrisBody, lander: MarsPose, t: number) {
  const relative = V.sub(body.positionEnu, lander.positionEnu)
  const range = V.length(relative)
  // 刚解锁时两个质心仍在同一个包络内。离开后再接近才计为碰撞。
  const minSeparationM = body.minSeparationM === undefined && range < 8 ? undefined : Math.min(body.minSeparationM ?? Infinity, range)
  const lateral = Math.hypot(relative.x, relative.y)
  const inWake = relative.z > 0 && lateral < 8
  return {
    minSeparationM, warning: inWake && t - body.releasedAtS >= 3,
    collision: minSeparationM !== undefined && range < 8,
  }
}
