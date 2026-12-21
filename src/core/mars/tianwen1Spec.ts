import type { GeodeticSite } from '@/types'
import { clamp } from '@/core/math'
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
  trimAoaDeg: -10, hypersonicLD: 0.135, hypersonicCd: 1.48, deployedCd: 1.56,
  trimWingDurationS: 2.5, trimWingAngleDeg: 35, maxRollRateDegS: 22, maxRollAccelDegS2: 18,
  maxG: 15, maxHeatLoadJpm2: 100e6,
  chute: {
    type: 'SAWTOOTH_DGB', areaM2: 200, diameterM: 15.96, lines: 48, riserM: 28, lengthM: 34,
    mortarSpeedMps: 35, cd: 0.56, inflationS: 3.2, openingLoadFactor: 1.35,
    maxMach: 1.98, maxQPa: 480, maxAoaDeg: 3.5,
  },
  mainEngine: { minN: 1500, maxN: 7500, ispS: 308 },
  inertiaKgM2: { x: 780, y: 780, z: 960 },
  legCount: 4, footpadRadiusM: 2.35, legStrokeM: 0.30, legHeightM: 1.25,
  rover: {
    stowedSizeM: [1.65, 2, 0.8], deployedSizeM: [2.6, 3, 1.85],
    wheelCount: 6, wheelRadiusM: 0.15, trackWidthM: 1.28, roamRadiusM: 15,
    deckHeightM: 0.65, rampStartM: 0.92, rampEndM: 5,
  },
} as const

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
    // 完整标称轨迹下降至 200 m 时余量约 209.5 kg。
    initialPropellantKg: clamp(overrides.initialPropellantKg ?? (profile === 'TW1_HOVER_HDA' ? 209.5 : propellantKg), 0, propellantKg),
    timeScale: clamp(overrides.timeScale ?? 1, 0.25, 64),
    densityScale: clamp(overrides.densityScale ?? 1, 0.75, 1.25),
    windSpeedMps: clamp(overrides.windSpeedMps ?? (storm ? 20 : 5), 0, 28),
    windDirDeg: overrides.windDirDeg ?? 90, dustOpacity: clamp(overrides.dustOpacity ?? (storm ? 1 : 0.25), 0.1, 1),
    customObstacles: overrides.customObstacles?.map(obstacle => ({ ...obstacle })) ?? [],
  }
}
