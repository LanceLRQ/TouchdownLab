import type { SkipReentryConfig } from './types'

export const SIZIWANG_LZ = {
  name: 'Siziwang', latitude: 42.30, longitude: 111.30, elevation: 1050, biome: 'steppe_snow',
} as const

const diameterM = 1.26

export const CHANGE5_RETURNER_SPEC = {
  profile: 'CE5_SKIP_REENTRY',
  massKg: 300, diameterM, heightM: 1.24, referenceAreaM2: Math.PI * diameterM ** 2 / 4,
  noseRadiusM: 1.15, trimAoaDeg: 19, hypersonicLD: 0.38, hypersonicCd: 1.30,
  maxRollRateDegS: 20, maxRollAccelDegS2: 15, rollLagS: 0.04,
  maxG: 10, maxHeatLoadJpm2: 500e6, // 防热预算 [估算]，非实飞材料极限
  maxTouchdownSpeedMps: 13,
} as const

export const CHANGE5_RETURNER_CHUTES = {
  stages: [
    {
      id: 'drogue', canopyCount: 1, referenceArea: 2, dragCoefficient: 0.62, inflationDuration: 2,
      deployAltitudeAgl: 10_000, maxDeployMach: 0.85, maxDeployDynamicPressure: 12_000, cutOnNextStage: true,
    },
    {
      id: 'main', canopyCount: 1, referenceArea: 50, dragCoefficient: 0.80, inflationDuration: 4.5,
      deployAltitudeAgl: 5000, maxDeployMach: 0.4, maxDeployDynamicPressure: 5000,
    },
  ],
} as const

export function defaultSkipReentryConfig(overrides: Partial<SkipReentryConfig> = {}): SkipReentryConfig {
  return {
    startMode: 'SEPARATION_5000KM', guidanceMode: 'SKIP_REENTRY', entryFpaOffsetDeg: 0,
    ldScale: 1, densityScale: 1, windSpeedMps: 0, seed: 20201217, timeScale: 1, ...overrides,
  }
}
