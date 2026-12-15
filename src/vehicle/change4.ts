import { LUNAR_FULL_DESCENT, LUNAR_HOVER, LUNAR_ORBIT } from '@/core/lunar/lunarConstants'
import { CHANGE4_SPEC } from '@/core/lunar/lunarVehicles'
import type { LunarProfileId, LunarSimConfig } from '@/core/lunar/types'
import { defaultChange5Config } from './change5'

export const CHANGE4 = CHANGE4_SPEC

export function defaultLunarSimConfig(profile: LunarProfileId = CHANGE4.profile): LunarSimConfig {
  if (profile === 'CE5_FULL_MISSION' || profile === 'CE5_ORBITAL_RENDEZVOUS' || profile === 'CE5_LUNAR_DESCENT' || profile === 'CE5_SURFACE_ASCENT') return defaultChange5Config(profile)
  return {
    profile,
    terrainPreset: 'VON_KARMAN_NOMINAL',
    seed: 42,
    strategy: 'BASELINE_COST',
    initialPropellantKg: {
      CE4_ORBITAL_DESCENT: CHANGE4.initialPropellantKg,
      CE4_ELLIPTICAL_APPROACH: LUNAR_ORBIT.approachPropellantKg,
      CE4_FULL_DESCENT: LUNAR_FULL_DESCENT.initialPropellantKg,
      CE4_HOVER_HDA: LUNAR_HOVER.initialPropellantKg,
    }[profile],
    lidarNoiseSigmaM: CHANGE4.lidar.noiseSigmaM,
    customObstacles: [],
    timeScale: 1,
  }
}
