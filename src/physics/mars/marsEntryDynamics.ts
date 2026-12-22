import { MARS_BODY } from '@/core/bodies'
import { G0 } from '@/core/constants'
import { DEG, Q, RAD, smoothstep, V } from '@/core/math'
import { TIANWEN1_SPEC as spec, UTOPIA_LZ as site } from '@/core/mars/tianwen1Spec'
import type { MarsPose, MarsSimConfig } from '@/core/mars/types'
import type { Vec3 } from '@/types'
import { createSpheroidFrames } from '../frames'
import { createSpheroidGravity } from '../gravity'
import { stepSkipOrbit } from '../skipReentryDynamics'
import { marsAtmosphereAt, marsWindAt } from './marsAtmosphere'
import { marsAeroCoefficients, marsHeating } from './marsAerodynamics'

export const marsFrames = createSpheroidFrames(MARS_BODY)
const gravity = createSpheroidGravity(MARS_BODY)
const omega = V.create(0, 0, MARS_BODY.rotationRate)
const radius = (2 * MARS_BODY.equatorialRadius + MARS_BODY.polarRadius) / 3
const up = V.create(0, 0, 1)

// 全程在固连站心系中积分，MCMF 即 t=0 的 MCI。站心 z 是切平面高度，并非飞行高度。
function toEnu(v: Vec3) {
  return marsFrames.eciVectorToEnu(v, site, 0)
}

export function marsGravity(positionEnu: Vec3, velocityEnu: Vec3) {
  const r = marsFrames.enuToEci(positionEnu, site, 0)
  const v = marsFrames.enuVectorToEci(velocityEnu, site, 0)
  const transport = V.cross(omega, V.add(V.scale(v, 2), V.cross(omega, r)))
  return toEnu(V.sub(gravity.gravityAcceleration(r, true), transport))
}

export function stepMarsCoast({ positionEnu, velocityEnu }: MarsPose, dt: number) {
  const { r, v } = stepSkipOrbit({ r: positionEnu, v: velocityEnu }, dt, marsGravity)
  return { positionEnu: r, velocityEnu: v }
}

export function marsInitialEntry(config: MarsSimConfig) {
  const late = config.profile === 'TW1_CHUTE_TO_LAND'
  const entryTimeS = late ? 0 : config.profile === 'TW1_ORBIT_SEP' ? 615 : 15
  // 从靶点沿正东大圆反推进入点，航向加初始预偏以抵消自转和第一次倾侧的侧向升力。
  const lat = site.latitude * DEG
  const arc = (late ? 33_500 : 730_000) / radius
  const phi = Math.asin(Math.sin(lat) * Math.cos(arc))
  const dLon = Math.atan2(Math.sin(arc), Math.cos(arc) * Math.cos(lat))
  // 末段取完整轨迹展翼前约 15 秒的状态，保证开场观察窗内也按物理条件触发。
  const h = late ? 20_800 : 125_000
  const entry = { name: 'TW-1', latitude: phi * RAD, longitude: site.longitude + dLon * RAD, elevation: site.elevation + h }
  const heading = Math.atan2(-Math.sin(dLon), Math.cos(phi) * Math.tan(lat) - Math.sin(phi) * Math.cos(dLon))
    - (late ? 0.2 : 0.65) * DEG
  const speed = late ? 3.41 * marsAtmosphereAt(h).speedOfSound : 4750
  const gamma = ((late ? -6.95 : -11.5) + config.entryFpaOffsetDeg) * DEG
  const horizontal = speed * Math.cos(gamma)
  const wind = late ? marsWindAt(h, config.windSpeedMps, config.windDirDeg) : V.zero()
  const velocity = V.add(wind, V.create(horizontal * Math.sin(heading), horizontal * Math.cos(heading), speed * Math.sin(gamma)))
  let pose = {
    positionEnu: marsFrames.eciToEnu(marsFrames.siteEciPosition(entry, 0), site, 0),
    velocityEnu: toEnu(marsFrames.enuVectorToEci(velocity, entry, 0)),
  }
  for (let i = 0; i < entryTimeS; i += 5) pose = stepMarsCoast(pose, -5)
  return { ...pose, entryTimeS }
}

function flowAt(positionEnu: Vec3, velocityEnu: Vec3, config: MarsSimConfig) {
  const r = marsFrames.enuToEci(positionEnu, site, 0)
  const upEnu = toEnu(marsFrames.localUp(r))
  const altitudeAglM = marsFrames.altitudeOf(r) - site.elevation
  const { density, speedOfSound } = marsAtmosphereAt(altitudeAglM, config.densityScale)
  const wind = marsWindAt(altitudeAglM, config.windSpeedMps, config.windDirDeg)
  const east = toEnu(V.normalize(V.create(-r.y, r.x)))
  const windEnu = V.add(V.scale(east, wind.x), V.scale(V.cross(upEnu, east), wind.y))
  const air = V.sub(velocityEnu, windEnu)
  const airSpeedMps = V.length(air)
  const mach = airSpeedMps / speedOfSound
  const dynamicPressurePa = 0.5 * density * airSpeedMps ** 2
  return { altitudeAglM, airSpeedMps, mach, dynamicPressurePa, upEnu, windEnu, density, airflowDirectionEnu: V.normalize(air) }
}

export function marsFlightData({ positionEnu, velocityEnu }: MarsPose, config: MarsSimConfig) {
  const flow = flowAt(positionEnu, velocityEnu, config)
  const { upEnu, density, altitudeAglM, airSpeedMps } = flow
  const verticalSpeedMps = V.dot(upEnu, velocityEnu)
  const toSite = V.rejectFrom(up, upEnu)
  const remainingM = radius * Math.atan2(V.length(toSite), upEnu.z)
  const headingErrorDeg = Math.atan2(V.dot(velocityEnu, V.cross(toSite, upEnu)), V.dot(velocityEnu, toSite)) * RAD
  return { ...flow, verticalSpeedMps, remainingM, headingErrorDeg, ...marsHeating(density, airSpeedMps, altitudeAglM) }
}

interface EntryState extends MarsPose {
  bankDeg: number
  trimWingDeploy: number
  massKg: number
  heatshieldAttached: boolean
}

export function stepMarsEntry(state: EntryState, config: MarsSimConfig, dt: number, chuteCdAreaM2 = 0) {
  const { positionEnu, velocityEnu, bankDeg, trimWingDeploy, massKg, heatshieldAttached } = state
  const cos = Math.cos(bankDeg * DEG), sin = Math.sin(bankDeg * DEG)
  let gLoad = 0, stage = 0, weightedForce = 0
  const { r, v } = stepSkipOrbit({ r: positionEnu, v: velocityEnu }, dt, (position, velocity) => {
    const { mach, upEnu, airflowDirectionEnu: forward, dynamicPressurePa } = flowAt(position, velocity, config)
    const { cd, ld } = marsAeroCoefficients(mach, trimWingDeploy)
    const area = (heatshieldAttached ? cd : 1) * spec.referenceAreaM2
    const drag = dynamicPressurePa * (area + chuteCdAreaM2) / massKg
    let acceleration = V.sub(marsGravity(position, velocity), V.scale(forward, drag))
    const lift = heatshieldAttached && !chuteCdAreaM2 ? dynamicPressurePa * area * ld / massKg : 0
    if (lift) {
      const right = V.normalize(V.cross(forward, upEnu))
      acceleration = V.add(acceleration, V.add(V.scale(V.cross(right, forward), lift * cos), V.scale(right, lift * sin)))
    }
    // 遥测取步首过载，惯导按轨道 RK4 四阶段权重积分非引力比力（含拉直期间的舱体阻力）。
    const specificForce = Math.hypot(drag, lift)
    if (stage === 0) gLoad = specificForce / G0
    weightedForce += (stage === 1 || stage === 2 ? 2 : 1) * specificForce
    stage++
    return acceleration
  })
  return { positionEnu: r, velocityEnu: v, gLoad, aeroDeltaVMps: weightedForce * dt / 6 }
}

/** 舱体 +Z 朝舱盖，+X 指向升力面。正倾侧使升力向航迹右侧旋转；开伞后保留原航向平滑转为阻尼悬吊。 */
export function marsEntryAttitude(
  data: ReturnType<typeof marsFlightData>,
  bankDeg: number,
  trimWingDeploy: number,
  chuteElapsedS?: number,
  descentRight?: Vec3,
  chuteSwingRad = 0,
) {
  const aft = V.negate(data.airflowDirectionEnu)
  const base = Q.fromVectors(up, aft)
  const refUp = descentRight ? V.cross(descentRight, data.airflowDirectionEnu) : data.upEnu
  const vertical = Q.rotateInverse(base, V.lengthSq(refUp) > 1e-8 ? refUp : data.upEnu)
  const roll = Math.atan2(vertical.y, vertical.x) - bankDeg * DEG
  const trim = marsAeroCoefficients(data.mach, trimWingDeploy).aoaDeg
  const aligned = Q.multiply(base, Q.fromEuler(roll, trim * DEG, 0))
  if (chuteElapsedS === undefined) return aligned
  const upright = Q.multiply(Q.fromVectors(aft, data.upEnu), base)
  const hanging = Q.multiply(upright, Q.fromEuler(roll, chuteSwingRad, 0))
  return Q.slerp(aligned, hanging, smoothstep(0, 8, chuteElapsedS))
}
