import type { Vec3 } from '@/types'
import type { MarsBackshellExclusion } from './types'

export interface MarsObstacle {
  readonly id: string
  readonly kind: 'BOULDER' | 'CRATER' | 'SLOPE_PATCH'
  readonly x: number
  readonly y: number
  readonly radiusM: number
  /** 凹坑使用正的深度。 */
  readonly heightM: number
  readonly azimuthRad?: number
}

export interface MarsNavigation {
  readonly t: number
  readonly position: Vec3
  readonly velocity: Vec3
  readonly altitudeM: number
  readonly propellantKg: number
}

/** ENU 米制栅格，按行从西南角起存储。 */
interface MarsGrid {
  readonly width: number
  readonly height: number
  readonly originX: number
  readonly originY: number
  readonly spacingM: number
  readonly elevation: Float64Array
  readonly slopeRad: Float64Array
  readonly safe: Uint8Array
  readonly dustOpacity: number
  readonly backshellExclusion?: MarsBackshellExclusion
}

export interface MarsCoarseMap extends MarsGrid {
  readonly opticalNoise: Float64Array
  readonly cost: Float64Array
}

export interface MarsHazardMap extends MarsGrid {
  readonly binocularBackup: boolean
  readonly roughnessM: Float64Array
  readonly marginM: Float64Array
}

export interface MarsCandidate extends Vec3 {
  readonly yawRad: number
  readonly slopeRad: number
  readonly roughnessM: number
  readonly padResidualM: number
  readonly marginM: number
  readonly fuelKg: number
  readonly cost: number
  readonly safe: boolean
}

export type MarsManualSiteFlag = 'SAFE' | 'OUTSIDE_MAP' | 'BACKSHELL_EXCLUSION' | 'OUT_OF_REACH'
  | 'STEEP_SLOPE' | 'ROUGH_TERRAIN' | 'PAD_SPREAD' | 'NOZZLE_RISK'

export interface MarsManualSiteAssessment {
  readonly candidate: MarsCandidate
  readonly flags: readonly MarsManualSiteFlag[]
  readonly inMap: boolean
  readonly inExclusion: boolean
  readonly highDust: boolean
  readonly distanceM: number
  readonly reachable: boolean
  readonly reachableRadiusM: number
}
