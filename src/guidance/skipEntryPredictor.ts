import { ATMOSPHERE, EARTH, G0 } from '@/core/constants'
import { DEG, RAD, smoothstep, V } from '@/core/math'
import { CHANGE5_RETURNER_SPEC as spec, SIZIWANG_LZ as site } from '@/core/reentry/change5Returner'
import type { SkipReentryConfig, SkipReentryPredictionPoint, SkipReentryState } from '@/core/reentry/types'

const a = EARTH.equatorialRadius, omega = EARTH.rotationRate
const e2 = 1 - (EARTH.polarRadius / a) ** 2
const chuteHeight = site.elevation + 10_000
const radiusKm = (2 * a + EARTH.polarRadius) / 3000

// 机载表由 US1976 基准层独立生成，热层按标高对数插值。积分内只做等距查表。
const density = new Float64Array(701)
const sound = new Float64Array(701)
const upperH = [86, 95, 105, 115, 125, 140]
const upperRho = [6.95778e-6, 1.393e-6, 2.332e-7, 4.974e-8, 1.661e-8, 3.831e-9]
for (let i = 0; i < density.length; i++) {
  const h = i * 200
  if (h > 86_000) {
    let j = 0
    while (upperH[j + 1] < h / 1000) j++
    const f = (h / 1000 - upperH[j]) / (upperH[j + 1] - upperH[j])
    density[i] = upperRho[j] * (upperRho[j + 1] / upperRho[j]) ** f
    sound[i] = 280
    continue
  }
  const z = h * ATMOSPHERE.geopotentialRadius / (h + ATMOSPHERE.geopotentialRadius)
  let layer: typeof ATMOSPHERE.layers[number] = ATMOSPHERE.layers[0]
  for (const l of ATMOSPHERE.layers) if (l.baseAltitude <= z) layer = l
  const dz = z - layer.baseAltitude
  const temp = layer.baseTemperature + layer.lapseRate * dz
  const k = G0 / ATMOSPHERE.gasConstant
  const p = layer.basePressure * (layer.lapseRate === 0 ? Math.exp(-k * dz / temp)
    : (temp / layer.baseTemperature) ** (-k / layer.lapseRate))
  density[i] = p / (ATMOSPHERE.gasConstant * temp)
  sound[i] = Math.sqrt(ATMOSPHERE.gamma * ATMOSPHERE.gasConstant * temp)
}

export function greatCircleKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const d = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2
  return 2 * radiusKm * Math.asin(Math.min(1, Math.sqrt(d)))
}

interface SphericalState {
  lat: number
  lon: number
  h: number
  east: number
  north: number
  up: number
}

export function skipEntryNavigation({ r, v, t, phase }: Pick<SkipReentryState, 'r' | 'v' | 't' | 'phase'>, config: SkipReentryConfig) {
  const p = Math.hypot(r.x, r.y)
  let lat = Math.atan2(r.z, p * (1 - e2))
  for (let i = 0; i < 3; i++) {
    const s = Math.sin(lat)
    lat = Math.atan2(r.z + a * e2 * s / Math.sqrt(1 - e2 * s * s), p)
  }
  const lon = Math.atan2(r.y, r.x) - omega * t
  const s = Math.sin(lat), c = Math.cos(lat)
  const h = p * c + r.z * s - a * Math.sqrt(1 - e2 * s * s)
  const radial = (r.x * v.x + r.y * v.y) / p
  const east = (r.x * v.y - r.y * v.x) / p - omega * p
  const north = v.z * c - radial * s, up = radial * c + v.z * s
  // 两级伞按终速积分的等效风漂时间，终速与密度平方根成反比。
  const targetLat = site.latitude * DEG
  const driftM = 650 * Math.sqrt(config.densityScale) * config.windSpeedMps
  const targetLon = site.longitude * DEG - driftM / (a * Math.cos(targetLat))
  const dl = targetLon - lon
  const bearing = Math.atan2(Math.sin(dl), c * Math.tan(targetLat) - s * Math.cos(dl))
  const headingErrorDeg = (Math.atan2(east, north) * RAD - bearing * RAD + 540) % 360 - 180
  return {
    t, phase, lat, lon, h, east, north, up, speedMps: V.length(v), headingErrorDeg,
    remainingKm: greatCircleKm(lat, lon, targetLat, targetLon),
  }
}

export type SkipNavigation = ReturnType<typeof skipEntryNavigation>

function advance(x: SphericalState, k: SphericalState, dt: number): SphericalState {
  return {
    lat: x.lat + dt * k.lat, lon: x.lon + dt * k.lon, h: x.h + dt * k.h,
    east: x.east + dt * k.east, north: x.north + dt * k.north, up: x.up + dt * k.up,
  }
}

// 接近谷底时减小向上升力以延长制动时间。预报和实际指令使用同一切换面。
export function captureBankAt(verticalSpeedMps: number, initialBankDeg: number): number {
  return verticalSpeedMps > -130 ? 85 : initialBankDeg
}

export function predictSkipTrajectory(nav: SkipNavigation, config: SkipReentryConfig, bankMagnitudeDeg: number,
  sign: number, record = true, secondBankDeg = bankMagnitudeDeg, captureBankDeg?: number) {
  let cosBank = Math.cos(bankMagnitudeDeg * DEG), sinBank = sign * Math.sin(bankMagnitudeDeg * DEG)
  let peakG = 0, airSpeed = 0, rho = 0
  // 旋转地球球面导航方程，使用 WGS-84 子午/卯酉曲率半径，J2 投影到北天平面。
  function rates({ lat, h, east, north, up }: SphericalState): SphericalState {
    const s = Math.sin(lat), c = Math.cos(lat), d = 1 - e2 * s * s
    const n = a / Math.sqrt(d), re = n + h, rn = n * (1 - e2) / d + h
    const p = re * c, z = (re - n * e2) * s
    const r2 = p * p + z * z
    const g = -EARTH.mu / (r2 * Math.sqrt(r2))
    const j = 1.5 * EARTH.j2 * a * a / r2
    const radial = 1 + j * (1 - 5 * z * z / r2)
    const gp = (g * radial + omega * omega) * p, gz = g * (radial + 2 * j) * z
    const i = Math.max(0, Math.min(699, Math.floor(h / 200)))
    const f = h / 200 - i
    rho = config.densityScale * (h > 140_000 ? density[700] * Math.exp((140_000 - h) / 10_000)
      : density[i] + f * (density[i + 1] - density[i]))
    const wind = h < 45_000 ? 2.5 * config.windSpeedMps * (1 - smoothstep(11_000, 45_000, h)) : 0
    const u = east - wind
    const horizontal = Math.sqrt(u * u + north * north)
    airSpeed = Math.sqrt(horizontal * horizontal + up * up)
    const mach = airSpeed / (sound[i] + f * (sound[i + 1] - sound[i]))
    const cd = spec.hypersonicCd - 0.3 * (1 - smoothstep(0.5, 1.5, mach))
    const ld = config.ldScale * (0.12 + (spec.hypersonicLD - 0.12) * smoothstep(0.8, 4, mach))
    const drag = 0.5 * rho * airSpeed * cd * spec.referenceAreaM2 / spec.massKg
    peakG = Math.max(peakG, drag * airSpeed * Math.sqrt(1 + ld * ld) / G0)
    const lift = drag * ld
    const axial = -drag - lift * cosBank * up / horizontal
    const side = lift * sinBank * airSpeed / horizontal
    const rotation = 2 * omega + east / p
    return {
      lat: north / rn, lon: east / p, h: up,
      east: axial * u + side * north + rotation * (s * north - c * up),
      north: axial * north - side * u - rotation * s * east - north * up / rn + gz * c - gp * s,
      up: lift * cosBank * horizontal - drag * up + rotation * c * east + north * north / rn + gp * c + gz * s,
    }
  }

  let x: SphericalState = nav, t = nav.t
  let firstDipAltM = 0, skipApogeeAltM = 0
  let rising = nav.up > 0, second = nav.phase === 'SECOND_ENTRY' || (nav.phase === 'KEPLER_ARC' && !rising)
  const points: SkipReentryPredictionPoint[] = []
  function sample() {
    const spin = omega * (a / Math.sqrt(1 - e2 * Math.sin(x.lat) ** 2) + x.h) * Math.cos(x.lat)
    const flux = 1.7415e-4 * Math.sqrt(rho / spec.noseRadiusM) * airSpeed ** 3
    points.push({
      t, altitudeM: x.h, speedMps: Math.hypot(x.east + spin, x.north, x.up),
      latDeg: x.lat * RAD, lonDeg: x.lon * RAD, downrangeKm: greatCircleKm(nav.lat, nav.lon, x.lat, x.lon),
      blackout: flux > 180_000 && x.h >= 38_000 && x.h <= 92_000 && airSpeed > 3500,
    })
  }
  while (x.h > chuteHeight && x.h < 300_000 && t - nav.t < 1800) {
    // 捕获段预演首峰限载、谷底卸升力与跃出调程。候选角仅作用于待求解段。
    if (captureBankDeg !== undefined && !rising && !second) {
      const angle = captureBankAt(x.up, captureBankDeg)
      cosBank = Math.cos(angle * DEG)
      sinBank = sign * Math.sin(angle * DEG)
    }
    const dt = captureBankDeg !== undefined && !rising && !second && x.up > -210 ? 1
      : x.h > 85_000 ? 10 : x.h > 30_000 ? 5 : x.h > 16_000 ? 3 : 2
    const k1 = rates(x)
    if (record) sample()
    const k2 = rates(advance(x, k1, dt / 2))
    const k3 = rates(advance(x, k2, dt / 2))
    const k4 = rates(advance(x, k3, dt))
    const step = dt / 6
    const y = {
      lat: x.lat + step * (k1.lat + 2 * (k2.lat + k3.lat) + k4.lat),
      lon: x.lon + step * (k1.lon + 2 * (k2.lon + k3.lon) + k4.lon),
      h: x.h + step * (k1.h + 2 * (k2.h + k3.h) + k4.h),
      east: x.east + step * (k1.east + 2 * (k2.east + k3.east) + k4.east),
      north: x.north + step * (k1.north + 2 * (k2.north + k3.north) + k4.north),
      up: x.up + step * (k1.up + 2 * (k2.up + k3.up) + k4.up),
    }
    if (y.h < chuteHeight) {
      const u = (x.h - chuteHeight) / (x.h - y.h)
      for (const key of Object.keys(y) as (keyof SphericalState)[]) y[key] = x[key] + u * (y[key] - x[key])
      t += u * dt
    } else t += dt
    if (!second && !rising && y.up > 0) {
      firstDipAltM = Math.min(x.h, y.h)
      rising = true
      cosBank = Math.cos(bankMagnitudeDeg * DEG)
      sinBank = sign * Math.sin(bankMagnitudeDeg * DEG)
    }
    if (rising) {
      skipApogeeAltM = Math.max(skipApogeeAltM, y.h, x.h)
      if (y.up < 0 && x.h > 90_000) {
        rising = false
        second = true
        cosBank = Math.cos(secondBankDeg * DEG)
        sinBank = sign * Math.sin(secondBankDeg * DEG)
      }
    }
    x = y
  }
  const predictedProfile: SkipReentryPredictionPoint[] = []
  if (record) {
    rates(x)
    sample()
    // 预报末段只剩少量积分节点时，按相邻节点插值供曲线使用。
    if (points.length === 1) predictedProfile.push(points[0])
    else for (let i = 0; i < 80; i++) {
      const index = i * (points.length - 1) / 79
      const j = Math.floor(index), u = index - j
      const point = points[j]
      if (u === 0 || points.length >= 80) predictedProfile.push(points[Math.round(index)])
      else {
        const next = points[j + 1]
        predictedProfile.push({
          t: point.t + u * (next.t - point.t), altitudeM: point.altitudeM + u * (next.altitudeM - point.altitudeM),
          downrangeKm: point.downrangeKm + u * (next.downrangeKm - point.downrangeKm),
          speedMps: point.speedMps + u * (next.speedMps - point.speedMps),
          latDeg: point.latDeg + u * (next.latDeg - point.latDeg), lonDeg: point.lonDeg + u * (next.lonDeg - point.lonDeg),
          blackout: u < 0.5 ? point.blackout : next.blackout,
        })
      }
    }
  }
  const rangeKm = greatCircleKm(nav.lat, nav.lon, x.lat, x.lon)
  const escaped = x.h > chuteHeight + 1
  return {
    terminalLatDeg: x.lat * RAD, terminalLonDeg: x.lon * RAD, rangeKm, headingErrorDeg: nav.headingErrorDeg,
    firstDipAltM, skipApogeeAltM, peakG, escaped, predictedProfile,
  }
}
