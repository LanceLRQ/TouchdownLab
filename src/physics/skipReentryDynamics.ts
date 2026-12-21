import { EARTH, G0 } from '@/core/constants'
import { clamp, DEG, Q, RAD, smoothstep, V } from '@/core/math'
import { CHANGE5_RETURNER_CHUTES as chutes, CHANGE5_RETURNER_SPEC as spec, SIZIWANG_LZ as site } from '@/core/reentry/change5Returner'
import type { SkipReentryConfig, SkipReentryState } from '@/core/reentry/types'
import type { Quat, Vec3 } from '@/types'
import { airRelativeVelocity, altitudeOf, enuVectorToEci, siteEciPosition } from './frames'
import { gravityAcceleration } from './gravity'
import { isRadioBlackout, radiativeHeatFlux, stagnationHeatFlux } from './heating'
import { createParachuteSystemState, stepParachuteSystem, type ParachuteSystemState } from './parachute'
import { reentryAtmosphereAt, reentryWindAt } from './reentryAtmosphere'

type Orbit = Pick<SkipReentryState, 'r' | 'v'>

function shift(a: Vec3, b: Vec3, dt: number): Vec3 {
  return { x: a.x + dt * b.x, y: a.y + dt * b.y, z: a.z + dt * b.z }
}

function integrate(a: Vec3, k1: Vec3, k2: Vec3, k3: Vec3, k4: Vec3, dt: number): Vec3 {
  return {
    x: a.x + dt / 6 * (k1.x + 2 * (k2.x + k3.x) + k4.x),
    y: a.y + dt / 6 * (k1.y + 2 * (k2.y + k3.y) + k4.y),
    z: a.z + dt / 6 * (k1.z + 2 * (k2.z + k3.z) + k4.z),
  }
}

/** 无气动段也使用同一个 ECI RK4，负步长用于从 EI 恢复分离前的轨道。 */
export function stepSkipOrbit({ r, v }: Orbit, dt: number, acceleration: (r: Vec3, v: Vec3) => Vec3 = gravity): Orbit {
  const a1 = acceleration(r, v)
  const v2 = shift(v, a1, dt / 2)
  const a2 = acceleration(shift(r, v, dt / 2), v2)
  const v3 = shift(v, a2, dt / 2)
  const a3 = acceleration(shift(r, v2, dt / 2), v3)
  const v4 = shift(v, a3, dt)
  const a4 = acceleration(shift(r, v3, dt), v4)
  return { r: integrate(r, v, v2, v3, v4, dt), v: integrate(v, a1, a2, a3, a4, dt) }
}

function gravity(r: Vec3): Vec3 {
  return gravityAcceleration(r, true)
}

export function buildSkipReentryInitialState(config: SkipReentryConfig) {
  // 从着陆场沿西南方向在球面回推 EI，惯性航向瞄准飞行期间随地球东移的目标。
  const lat = site.latitude * DEG
  const back = 221 * DEG
  const arc = 6650 / 6371
  const phi = Math.asin(Math.sin(lat) * Math.cos(arc) + Math.cos(lat) * Math.sin(arc) * Math.cos(back))
  const dLon = Math.atan2(Math.sin(back) * Math.sin(arc) * Math.cos(lat), Math.cos(arc) - Math.sin(lat) * Math.sin(phi))
  const entry = { name: 'EI', latitude: phi * RAD, longitude: site.longitude + dLon * RAD, elevation: 120_000 }
  // 850 s 为高速段的等效飞行时间，初始向左预偏 6.45° 抵消首次右倾的横向升力。
  const lead = EARTH.rotationRate * 850 - dLon
  const heading = Math.atan2(Math.sin(lead), Math.cos(phi) * Math.tan(lat) - Math.sin(phi) * Math.cos(lead)) - 6.45 * DEG
  const gamma = (-5.85 + config.entryFpaOffsetDeg) * DEG
  const speed = 10_880, horizontal = speed * Math.cos(gamma)
  let orbit = {
    r: siteEciPosition(entry, 0),
    v: enuVectorToEci({ x: horizontal * Math.sin(heading), y: horizontal * Math.cos(heading), z: speed * Math.sin(gamma) }, entry, 0),
  }
  let entryTimeS = 15
  const full = config.startMode === 'SEPARATION_5000KM'
  if (full) {
    let next = stepSkipOrbit(orbit, -5)
    while (altitudeOf(next.r) < 5_000_000) {
      orbit = next
      entryTimeS += 5
      next = stepSkipOrbit(orbit, -5)
    }
    let lo = 0, hi = 5
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2
      if (altitudeOf(stepSkipOrbit(orbit, -mid).r) < 5_000_000) lo = mid
      else hi = mid
    }
    entryTimeS += hi
    orbit = stepSkipOrbit(orbit, -hi)
  }
  for (let i = 0; i < 3; i++) orbit = stepSkipOrbit(orbit, -5)
  // J2 绕极轴对称，回推完再将整个轨道转到任务时钟的 EI 经度。
  const rotation = Q.fromAxisAngle({ x: 0, y: 0, z: 1 }, EARTH.rotationRate * entryTimeS)
  const state: SkipReentryState = {
    t: 0, r: Q.rotate(rotation, orbit.r), v: Q.rotate(rotation, orbit.v),
    phase: full ? 'ORBITER_SEPARATION' : 'APPROACH_COAST', bankDeg: 0, bankRateDegS: 0,
    heatLoadJpm2: 0, coverSeparated: false, drogueInflation: 0, mainInflation: 0,
  }
  return { ...state, entryTimeS, entry, parachute: createParachuteSystemState(chutes) }
}

export type SkipDynamicsState = ReturnType<typeof buildSkipReentryInitialState>

// Bowring 椭球法向的代数形式，避免每个 RK 子步重复求经纬度和三角函数。
const a = EARTH.equatorialRadius, b = EARTH.polarRadius
const e2 = 1 - b * b / (a * a)

export function skipGeodetic(r: Vec3) {
  const p = Math.sqrt(r.x * r.x + r.y * r.y)
  const z = r.z * a / b
  const k = 1 / Math.sqrt(p * p + z * z)
  const sin = z * k, cos = p * k
  const y = r.z + e2 * a * a / b * sin * sin * sin
  const x = p - e2 * a * cos * cos * cos
  const inv = 1 / Math.sqrt(x * x + y * y)
  const sinLat = y * inv, cosLat = x * inv
  const up = { x: cosLat * r.x / p, y: cosLat * r.y / p, z: sinLat }
  const altitudeM = p * cosLat + r.z * sinLat - a * Math.sqrt(1 - e2 * sinLat * sinLat)
  return { altitudeM, up, east: { x: -r.y / p, y: r.x / p, z: 0 } }
}

function flowAt(r: Vec3, v: Vec3, config: SkipReentryConfig) {
  const { altitudeM, up, east } = skipGeodetic(r)
  const atmosphere = reentryAtmosphereAt(altitudeM, config.densityScale)
  const wind = V.scale(east, reentryWindAt(altitudeM, config.windSpeedMps).x)
  const air = airRelativeVelocity(r, v, wind)
  const airSpeedMps = V.length(air)
  const mach = airSpeedMps / atmosphere.speedOfSound
  const dynamicPressurePa = 0.5 * atmosphere.density * airSpeedMps * airSpeedMps
  return { altitudeM, up, atmosphere, wind, air, airSpeedMps, mach, dynamicPressurePa }
}

type Flow = ReturnType<typeof flowAt>

function aero(flow: Flow, config: SkipReentryConfig, cosBank: number, sinBank: number, cdArea: number, liftFraction: number) {
  const { air, up, airSpeedMps, mach, dynamicPressurePa } = flow
  const cd = spec.hypersonicCd - 0.3 * (1 - smoothstep(0.5, 1.5, mach))
  const ld = (0.12 + (spec.hypersonicLD - 0.12) * smoothstep(0.8, 4, mach)) * config.ldScale
  const drag = dynamicPressurePa * cd * spec.referenceAreaM2 / spec.massKg
  const totalDrag = drag + dynamicPressurePa * cdArea / spec.massKg
  const lift = drag * ld * liftFraction
  const forward = V.scale(air, 1 / airSpeedMps)
  const right = V.normalize(V.cross(forward, up))
  const normal = V.cross(right, forward)
  const force = shift(shift(V.scale(forward, -totalDrag), normal, lift * cosBank), right, lift * sinBank)
  return { force, gLoad: Math.sqrt(totalDrag * totalDrag + lift * lift) / G0 }
}

export function skipFlightData(state: Orbit, config: SkipReentryConfig) {
  const flow = flowAt(state.r, state.v, config)
  const { airSpeedMps, atmosphere, altitudeM, up } = flow
  const convective = stagnationHeatFlux(atmosphere.density, airSpeedMps, spec.noseRadiusM)
  const heatFluxWpm2 = convective + radiativeHeatFlux(atmosphere.density, airSpeedMps, spec.noseRadiusM)
  const blackout = isRadioBlackout(convective, altitudeM, airSpeedMps)
  const verticalSpeedMps = V.dot(up, state.v)
  const altitudeAglM = altitudeM - site.elevation
  return { ...flow, altitudeAglM, verticalSpeedMps, heatFluxWpm2, blackout }
}

export type SkipFlightData = ReturnType<typeof skipFlightData>

export function stepSkipReentryDynamics(state: SkipDynamicsState, config: SkipReentryConfig, data: SkipFlightData, dt: number) {
  let cdArea = 0
  let parachute: ParachuteSystemState = state.parachute
  if (data.altitudeAglM <= chutes.stages[0].deployAltitudeAgl) {
    const result = stepParachuteSystem(chutes, parachute, {
      altitudeAgl: data.altitudeAglM, verticalSpeed: data.verticalSpeedMps,
      velocity: V.add(data.air, data.wind), wind: data.wind,
      density: data.atmosphere.density, soundSpeed: data.atmosphere.speedOfSound,
    }, dt)
    cdArea = result.cdArea
    parachute = result.state
  }
  const drogueInflation = parachute.stages[0].inflation
  const mainInflation = parachute.stages[1].inflation
  const liftFraction = parachute.stages[0].status === 'CUT' ? 0 : 1 - drogueInflation
  const bank = state.bankDeg * DEG
  const cos = Math.cos(bank), sin = Math.sin(bank)
  const orbit = stepSkipOrbit(state, dt, (r, v) => {
    const flow = r === state.r ? data : flowAt(r, v, config)
    return V.add(gravity(r), aero(flow, config, cos, sin, cdArea, liftFraction).force)
  })
  let next = skipFlightData(orbit, config)
  if (next.altitudeAglM < 0) {
    const u = data.altitudeAglM / (data.altitudeAglM - next.altitudeAglM)
    orbit.r = V.lerp(state.r, orbit.r, u)
    orbit.v = V.lerp(state.v, orbit.v, u)
    dt *= u
    next = skipFlightData(orbit, config)
  }
  const heatLoadJpm2 = state.heatLoadJpm2 + (data.heatFluxWpm2 + next.heatFluxWpm2) * dt / 2
  const gLoad = aero(next, config, cos, sin, cdArea, liftFraction).gLoad
  return { ...orbit, dt, heatLoadJpm2, parachute, drogueInflation, mainInflation, data: next, gLoad }
}

/** 机体 +Z 指向舱盖，+X 对准升力平面。伞绳张紧后转为阻尼摆。 */
export function skipEntryAttitude(state: SkipDynamicsState, data: SkipFlightData, deploymentS: number,
  descentRight?: Vec3): Quat {
  const aft = V.negate(V.normalize(data.air))
  const base = Q.fromVectors({ x: 0, y: 0, z: 1 }, aft)
  const up = Q.rotateInverse(base, descentRight ? V.cross(descentRight, data.air) : data.up)
  const roll = Math.atan2(up.y, up.x) - state.bankDeg * DEG
  const trim = spec.trimAoaDeg * DEG
  const aligned = Q.multiply(base, Q.fromEuler(roll, trim, 0))
  if (state.coverSeparated) {
    const swing = 0.12 * Math.sin(1.4 * deploymentS) * Math.exp(-deploymentS / 12)
    const upright = Q.multiply(Q.fromVectors(aft, data.up), base)
    const hanging = Q.multiply(upright, Q.fromEuler(roll, swing, 0))
    return Q.slerp(aligned, hanging, smoothstep(0, 2, deploymentS))
  }
  if (state.entryTimeS > 15 && state.t < state.entryTimeS) {
    const coast = 1 - smoothstep(15, state.entryTimeS, state.t)
    const elapsed = clamp(state.t - 15, 0, 60)
    return Q.multiply(aligned, Q.fromEuler(0, coast * 0.7, coast * elapsed * 0.01))
  }
  return aligned
}
