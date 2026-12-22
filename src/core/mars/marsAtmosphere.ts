import { clamp, DEG, interpolateTable } from '@/core/math'
import type { AtmosphereState, Vec3 } from '@/types'

// 乌托邦低空等效剖面，以开伞动压、伞降初期比力积分、伞降时长和背罩分离速度联合标定，并非逐层实测值。
const heightM = [0, 9_000, 11_000, 13_000, 34_000, 60_000, 90_000, 125_000, 140_000]
const logDensity = [0.02055, 0.014, 0.0074, 0.00456, 8.75e-4, 3.1e-5, 1.2e-6, 2.6e-8, 5e-9].map(Math.log)
const temperatureK = [228, 204, 205, 200, 164, 145, 130, 154, 174]

/** 高度相对乌托邦低地。表顶以上按真空处理，保留声速以便滑行段显示。 */
export function marsAtmosphereAt(altitudeAglM: number, densityScale = 1): AtmosphereState {
  const density = altitudeAglM > 140_000 ? 0 :
    Math.exp(interpolateTable(heightM, logDensity, altitudeAglM)) * clamp(densityScale, 0.75, 1.25)
  const temperature = interpolateTable(heightM, temperatureK, altitudeAglM)
  const rt = 188.92 * temperature
  return { density, temperature, pressure: density * rt, speedOfSound: Math.sqrt(1.294 * rt) }
}

/** 风矢量在当地切平面内，吹向按北 0°、东 90° 计。 */
export function marsWindAt(altitudeAglM: number, windSpeedMps: number, windDirDeg: number): Vec3 {
  const h = Math.max(0, altitudeAglM)
  const shear = h < 1000 ? 0.45 + 0.55 * Math.log1p(h) / Math.log1p(1000)
    : interpolateTable([1000, 5000, 12_000, 35_000, 80_000], [1, 1, 1.6, 0.8, 0], h)
  const speed = clamp(windSpeedMps, 0, 28) * shear
  return { x: speed * Math.sin(windDirDeg * DEG), y: speed * Math.cos(windDirDeg * DEG), z: 0 }
}
