import { CHANGE5_SPEC } from '@/core/lunar/lunarVehicles'
import type { LunarSimConfig } from '@/core/lunar/types'

export const CHANGE5 = CHANGE5_SPEC

export function defaultChange5Config(): LunarSimConfig {
  return {
    profile: CHANGE5.profile, terrainPreset: CHANGE5.terrainPreset, seed: 42, strategy: 'BASELINE_COST',
    initialPropellantKg: CHANGE5.initialPropellantKg, lidarNoiseSigmaM: CHANGE5.lidar.noiseSigmaM,
    customObstacles: [], timeScale: 1,
  }
}
