import type { GeodeticSite } from '@/types'
import { clamp, lerp, smoothstep } from '@/core/math'
import type { MarsProfileId, MarsSimConfig, MarsTerrainPreset } from './types'

export const UTOPIA_LZ = {
  name: 'Utopia Planitia', latitude: 25.066, longitude: 109.925, elevation: -4099.4,
} as const satisfies GeodeticSite

const diameterM = 3.4
const landerDryMassKg = 360, roverMassKg = 240, propellantKg = 250
const heatshieldMassKg = 195, backshellMassKg = 240
const dryMassKg = landerDryMassKg + roverMassKg

/** 质量拆分、惯量、热防护预算和机构尺寸采用工程估算，见 docs/24 §2。 */
export const TIANWEN1_SPEC = {
  entryMassKg: dryMassKg + propellantKg + heatshieldMassKg + backshellMassKg,
  heatshieldMassKg, backshellMassKg, dryMassKg, landerDryMassKg, roverMassKg, propellantKg,
  diameterM, halfConeDeg: 70, noseRadiusM: 0.85, referenceAreaM2: Math.PI * diameterM ** 2 / 4,
  trimAoaDeg: -10, hypersonicLD: 0.15, hypersonicCd: 1.48, deployedCd: 1.56, supersonicCdRise: 0.53,
  trimWingDurationS: 2.5, trimWingAngleDeg: 35, maxRollRateDegS: 22, maxRollAccelDegS2: 18,
  maxG: 15, maxHeatLoadJpm2: 100e6,
  // 轨道剖面采用压缩时间，分离、点火和关机均从剖面起点计时。
  orbiter: { separationS: 15, separationSpeedMps: .65, ignitionS: 45, cutoffS: 295, thrustN: 3000, massKg: 2000 },
  chute: {
    type: 'SAWTOOTH_DGB', areaM2: 200, diameterM: 15.96, lines: 48, riserM: 28, lengthM: 34,
    // 充满时刻含拉直时间。瞬态开伞力系数按实飞峰值反标，与稳降 Cd 分开。
    mortarSpeedMps: 35, cd: 0.51, inflationS: 1.49, openingLoadFactor: 2.28,
    minDeployEllipsoidM: 4000, minDeployMach: 1.4, deployMach: 1.8,
    maxMach: 1.98, maxQPa: 480, maxAoaDeg: 3.5,
  },
  mainEngine: { minN: 1500, throttleMaxN: 5000, maxN: 7500, ispS: 308 },
  inertiaKgM2: { x: 780, y: 780, z: 960 },
  legCount: 4, footpadRadiusM: 2.35, legStrokeM: 0.30, legHeightM: 1.25,
  rover: {
    stowedSizeM: [1.65, 2, 0.8], deployedSizeM: [2.6, 3, 1.85],
    wheelCount: 6, wheelRadiusM: 0.15, trackWidthM: 1.28, roamRadiusM: 15,
    deckHeightM: 0.65, rampStartM: 0.92, rampEndM: 5,
  },
} as const

/** 展腿几何由接触模型和三维机构共用，锁定后才计入足垫压缩。 */
export function marsFootpadGeometry(deploy: number) {
  return {
    radiusM: lerp(1.26, TIANWEN1_SPEC.footpadRadiusM, smoothstep(.25, 1, deploy)),
    heightM: lerp(.394, TIANWEN1_SPEC.legHeightM, smoothstep(0, .85, deploy)),
  }
}

/** 稳态等效伞阻力。低速段按稳降速度拟合，瞬态充气和喘振另计。 */
export function marsChuteCd(mach: number) {
  return lerp(TIANWEN1_SPEC.chute.cd, 0.70, smoothstep(0.25, 0.29, mach)) - 0.15 * smoothstep(1.5, 2, mach)
}

/** 首次过充气后伞衣的阻尼喘振。力和投影半径共用相位，幅值分别标定。 */
export function marsChuteBreathing(elapsedS: number, inflation: number) {
  const age = elapsedS - TIANWEN1_SPEC.chute.inflationS
  return age < 0 ? inflation ** 2 : Math.exp(-5 * age) * Math.cos(11 * age)
}

export const MARS_PROFILES = [
  'TW1_ORBIT_SEP', 'TW1_FULL_EDL', 'TW1_CHUTE_TO_LAND', 'TW1_HOVER_HDA',
] as const satisfies readonly MarsProfileId[]

export const MARS_TERRAIN_PRESETS = [
  'NOMINAL_UTOPIA', 'BOULDER_FIELD', 'CRATER_RIM', 'DUNE_SLOPE', 'DUST_STORM', 'FLAT_CALIBRATION',
] as const satisfies readonly MarsTerrainPreset[]

export function defaultMarsConfig(overrides: Partial<MarsSimConfig> = {}): MarsSimConfig {
  const profile = overrides.profile ?? 'TW1_FULL_EDL'
  const storm = overrides.terrainPreset === 'DUST_STORM'
  return {
    profile, terrainPreset: 'NOMINAL_UTOPIA', seed: 20210515, strategy: 'SAFETY_MARGIN',
    entryFpaOffsetDeg: 0, manualEdlGates: false, manualSitePick: false, ...overrides,
    // 悬停切片继承完整标称轨迹下降至 200 m 时的推进剂余量。
    initialPropellantKg: clamp(overrides.initialPropellantKg ?? (profile === 'TW1_HOVER_HDA' ? 185.5 : propellantKg), 0, propellantKg),
    timeScale: clamp(overrides.timeScale ?? 1, 0.25, 64),
    densityScale: clamp(overrides.densityScale ?? 1, 0.75, 1.25),
    windSpeedMps: clamp(overrides.windSpeedMps ?? (storm ? 20 : 5), 0, 28),
    windDirDeg: overrides.windDirDeg ?? 90, dustOpacity: clamp(overrides.dustOpacity ?? (storm ? 1 : 0.25), 0.1, 1),
    customObstacles: overrides.customObstacles?.map(obstacle => ({ ...obstacle })) ?? [],
  }
}
