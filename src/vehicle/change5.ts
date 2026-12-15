import { CHANGE5_SPEC } from '@/core/lunar/lunarVehicles'
import type { LunarProfileId, LunarSimConfig } from '@/core/lunar/types'

export const CHANGE5 = CHANGE5_SPEC

export function defaultChange5Config(profile: Extract<LunarProfileId, `CE5_${string}`> = CHANGE5.profile): LunarSimConfig {
  return {
    profile, terrainPreset: CHANGE5.terrainPreset, seed: 42, strategy: 'BASELINE_COST',
    initialPropellantKg: CHANGE5.initialPropellantKg, lidarNoiseSigmaM: CHANGE5.lidar.noiseSigmaM,
    customObstacles: [], timeScale: 1,
    ...(profile === 'CE5_ORBITAL_RENDEZVOUS' ? {
      initialPropellantKg: 25, rendezvousStartM: 100, rendezvousLateralOffsetM: 1.5, rendezvousAttitudeOffsetDeg: 4,
    } : {}),
    ...(profile === 'CE5_SURFACE_ASCENT' ? {
      initialPropellantKg: CHANGE5.ascender.initialPropellantKg, ascentGuidance: 'EXPLICIT_ADAPTIVE',
      padTiltDeg: 2, ascentThrustBiasPct: 0, launchAzimuthDeg: 90,
    } : {}),
  }
}
