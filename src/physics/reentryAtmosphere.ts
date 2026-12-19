import { ATMOSPHERE } from '@/core/constants'
import { smoothstep } from '@/core/math'
import { SIZIWANG_LZ } from '@/core/reentry/change5Returner'
import type { AtmosphereState, Vec3 } from '@/types'
import { atmosphereAt } from './atmosphere'

const base = atmosphereAt(86_000)
// US1976 热层节点 [km, kg/m³, K]，86 km 锚定既有模型。
const h = [86, 95, 105, 115, 125, 140]
const logRho = [base.density, 1.393e-6, 2.332e-7, 4.974e-8, 1.661e-8, 3.831e-9].map(Math.log)
const temps = [base.temperature, 188, 209, 263, 360, 560]
const slopes = h.map((_, i) => {
  const a = Math.max(0, i - 1), b = Math.min(h.length - 1, i + 1)
  return (logRho[b] - logRho[a]) / (h[b] - h[a])
})

export function reentryAtmosphereAt(altitudeM: number, densityScale = 1): AtmosphereState {
  if (altitudeM <= 86_000) return atmosphereAt(altitudeM, densityScale)
  const km = altitudeM / 1000
  let i = 0
  while (i < h.length - 2 && km > h[i + 1]) i++
  const width = h[i + 1] - h[i]
  const u = Math.min(1, (km - h[i]) / width)
  // Hermite 对数密度样条，顶层延拓相同的对数斜率。
  const log = logRho[i] + (logRho[i + 1] - logRho[i]) * u * u * (3 - 2 * u)
    + width * u * (1 - u) * ((1 - u) * slopes[i] - u * slopes[i + 1])
    + Math.max(0, km - 140) * slopes[i + 1]
  const density = Math.exp(log) * densityScale
  const temperature = temps[i] + (temps[i + 1] - temps[i]) * u
  const rt = ATMOSPHERE.gasConstant * temperature
  return { density, temperature, pressure: density * rt, speedOfSound: Math.sqrt(ATMOSPHERE.gamma * rt) }
}

/** 四子王旗西风，近地面风速按场高标定，11 km 对流层顶急流向上衰减。 */
export function reentryWindAt(altitudeM: number, windSpeedMps: number): Vec3 {
  const jet = 1 + 1.5 * smoothstep(SIZIWANG_LZ.elevation, 11_000, altitudeM)
  const speed = windSpeedMps * jet * (1 - smoothstep(11_000, 45_000, altitudeM))
  return { x: speed, y: 0, z: 0 }
}
