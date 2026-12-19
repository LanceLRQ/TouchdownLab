import { smoothstep } from '@/core/math'

/** Sutton–Graves 驻点热流 (W/m²)，火箭默认迎风曲率半径 4.5 m。 */
export function stagnationHeatFlux(density: number, airSpeed: number, noseRadius = 4.5): number {
  return 1.7415e-4 * Math.sqrt(Math.max(0, density) / noseRadius) * Math.max(0, airSpeed) ** 3
}

// Tauber–Sutton (1991) 地球速度函数，9–11 km/s 间隔 250 m/s，之后 500 m/s。
const EARTH_F = [1.5, 4.3, 9.7, 19.5, 35, 55, 81, 115, 151, 238, 359, 495, 660, 850, 1065, 1313, 1550, 1780, 2040]

export function radiativeHeatFlux(density: number, airSpeed: number, noseRadius: number): number {
  if (airSpeed <= 9000 || density <= 0) return 0
  const v = Math.min(airSpeed, 16_000)
  const index = v <= 11_000 ? (v - 9000) / 250 : 8 + (v - 11_000) / 500
  const i = Math.min(Math.floor(index), EARTH_F.length - 2)
  const f = EARTH_F[i] + (index - i) * (EARTH_F[i + 1] - EARTH_F[i])
  const a = Math.min(1, 1.072e6 * v ** -1.88 * density ** -0.325)
  // 原式 W/cm² → W/m²，低速外推在首个表格区间平滑接入。
  return 4.736e8 * noseRadius ** a * density ** 1.22 * f * smoothstep(9000, 9250, v)
}

export function wallRadiationTemperature(totalHeatFlux: number, emissivity = 0.85): number {
  return (Math.max(0, totalHeatFlux) / (emissivity * 5.670374419e-8)) ** 0.25
}

export function isRadioBlackout(convectiveHeatFlux: number, altitudeM: number, airSpeedMps: number): boolean {
  return convectiveHeatFlux > 180_000 && altitudeM >= 38_000 && altitudeM <= 92_000 && airSpeedMps > 3500
}
