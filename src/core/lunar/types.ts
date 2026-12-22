import type { LunarVehicleId } from './lunarVehicles'
import type { Quat, Vec3 } from '@/types'

export const LUNAR_PROFILES = ['CE4_ORBITAL_DESCENT', 'CE4_ELLIPTICAL_APPROACH', 'CE4_FULL_DESCENT', 'CE4_HOVER_HDA', 'CE5_FULL_MISSION', 'CE5_LUNAR_DESCENT', 'CE5_SURFACE_ASCENT', 'CE5_ORBITAL_RENDEZVOUS'] as const
export type LunarProfileId = typeof LUNAR_PROFILES[number]
export function isOrbitalLunarProfile(profile?: LunarProfileId): boolean {
  return profile !== undefined && profile !== 'CE4_HOVER_HDA'
}
export const LUNAR_TERRAIN_PRESETS = [
  'VON_KARMAN_NOMINAL', 'MARE_IMBRIUM_BOULDERS', 'CRATER_LABYRINTH', 'STEEP_SLOPE_TRAP', 'EXTREME_SURVIVAL', 'MONS_RUMKER_MARE',
] as const
export type LunarTerrainPreset = typeof LUNAR_TERRAIN_PRESETS[number]
export const LUNAR_HDA_STRATEGIES = ['BASELINE_COST', 'FUEL_REACHABLE', 'DUAL_SCAN_DIVERT', 'FOOTPAD_AWARE'] as const
export type LunarHdaStrategy = typeof LUNAR_HDA_STRATEGIES[number]
export type CustomObstacleKind = 'BOULDER' | 'CRATER' | 'SLOPE_PATCH'
export interface LunarCustomObstacle {
  readonly id: string
  readonly kind: CustomObstacleKind
  readonly x: number
  readonly y: number
  readonly radiusM: number
  readonly heightM: number
  readonly azimuthRad: number
}

export type LunarAscentGuidanceMode = 'EXPLICIT_ADAPTIVE' | 'OPEN_LOOP_PITCH'

export interface LunarSimConfig {
  readonly manualSitePick?: boolean
  readonly rendezvousStartM?: 100 | 5000
  readonly rendezvousLateralOffsetM?: number
  readonly rendezvousAttitudeOffsetDeg?: number
  readonly ascentGuidance?: LunarAscentGuidanceMode
  readonly padTiltDeg?: number
  readonly ascentThrustBiasPct?: number
  readonly launchAzimuthDeg?: number
  readonly profile: LunarProfileId
  readonly terrainPreset: LunarTerrainPreset
  readonly seed: number
  readonly strategy: LunarHdaStrategy
  readonly initialPropellantKg: number
  readonly lidarNoiseSigmaM: number
  readonly customObstacles: readonly LunarCustomObstacle[]
  readonly timeScale: number
}

export type LunarPhase = 'ORBIT_COAST' | 'DEORBIT_BURN' | 'TRANSFER_COAST'
  | 'MAIN_BRAKING' | 'PITCH_UP' | 'COARSE_AVOIDANCE'
  | 'APPROACH_DESCENT' | 'HOVER_SCAN' | 'AVOIDANCE_TRANSLATE' | 'SLOW_DESCENT'
  | 'FREE_FALL_TOUCHDOWN' | 'SURFACE_SAMPLING' | 'TOUCHDOWN' | 'FAILED'
  | 'ASCENT_PREFLIGHT' | 'ASCENT_VERTICAL' | 'ASCENT_PITCH_TURN' | 'ASCENT_ORBIT_INSERT' | 'ASCENT_COAST'
  | 'LOR_FAR_PHASING' | 'LOR_APPROACH' | 'LOR_FINAL_CAPTURE' | 'LOR_CLAW_LOCK' | 'LOR_SAMPLE_TRANSFER' | 'MISSION_COMPLETE'
export type LunarOutcome = 'SAFE_TOUCHDOWN' | 'HARD_LANDING' | 'NOZZLE_STRIKE' | 'TIP_OVER' | 'PROPELLANT_EXHAUSTED' | 'PAD_TILT_EXCEEDED'
  | 'DOCKING_COMPLETE' | 'CAPTURE_MISSED' | 'RENDEZVOUS_COLLISION'
  | 'ASCENT_INSERTION_OK' | 'ASCENT_INSERTION_FAILED'

export type LidarFlag = 'VALID' | 'OCCLUDED' | 'OUT_OF_RANGE'
export interface LidarReturn {
  readonly flag: LidarFlag
  /** De-skewed ENU echo, when returned. */
  readonly point?: Vec3
  /** ENU position of an unobserved bin, inferred by projecting onto the rangefinder reference plane. */
  readonly projected?: { readonly x: number; readonly y: number }
}
export interface LunarNavigation {
  readonly t: number
  readonly position: Vec3
  readonly velocity: Vec3
  readonly attitude: Quat
  readonly angularVelocity: Vec3
  readonly propellantKg: number
  /** Nadir radar range from the navigation origin to the surface. */
  readonly altitudeM: number
  /** Independent gamma cutoff observation. */
  readonly gammaCutoff: boolean
}
export interface LidarScanObservation {
  readonly t: number
  readonly position: Vec3
  readonly attitude: Quat
  readonly altitudeM: number
  readonly resolution: number
  readonly spacingM: number
  readonly durationS: number
  readonly returns: readonly LidarReturn[]
}

/** Rectified nadir image in ENU, row-major from the south-west pixel center. */
export interface OpticalCoarseObservation {
  readonly t: number
  readonly position: Vec3
  readonly altitudeM: number
  readonly resolution: number
  readonly originX: number
  readonly originY: number
  readonly spacingM: number
  readonly grayscale: Float32Array
}

export interface CoarseHazardMap {
  readonly width: number
  readonly height: number
  readonly originX: number
  readonly originY: number
  readonly spacingM: number
  readonly risk: Float32Array
  readonly safe: Uint8Array
  readonly marginM: Float64Array
}

export interface HazardMapGrid {
  readonly width: number
  readonly height: number
  readonly originX: number
  readonly originY: number
  readonly spacingM: number
  readonly elevation: Float64Array
  readonly slopeRad: Float64Array
  readonly roughnessM: Float64Array
  readonly occlusion: Float64Array
  readonly marginM: Float64Array
  readonly safe: Uint8Array
}

export interface LunarCandidate {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly yawRad: number
  readonly cost: number
  readonly slopeRad: number
  readonly roughnessM: number
  readonly marginM: number
  readonly fuelKg: number
  readonly safe: boolean
  readonly padResidualM?: number
  readonly nozzleObstacleM?: number
}

export type ManualSiteFlag = 'SAFE' | 'OUT_OF_REACH' | 'STEEP_SLOPE' | 'ROUGH_TERRAIN' | 'OCCLUDED' | 'NOZZLE_RISK' | 'PAD_SPREAD'

export interface ManualSiteAssessment {
  readonly candidate: LunarCandidate
  readonly reachable: boolean
  readonly reachableRadiusM?: number
  readonly distanceM: number
  readonly inMap: boolean
  readonly flags: readonly ManualSiteFlag[]
}

export interface ManualSiteRunMetrics {
  readonly target?: LunarCandidate
  readonly outcome: LunarOutcome
  readonly finalTiltDeg: number
  readonly minNozzleClearanceM: number
  readonly peakLegStrokeCm: number
  readonly propellantRemainingKg: number
  readonly divertDistanceM: number
  readonly touchdownVerticalMps?: number
  readonly siteSlopeDeg?: number
  readonly siteMarginM?: number
}

export interface LunarManualSiteComparison {
  readonly strategy: LunarHdaStrategy
  readonly player: ManualSiteRunMetrics
  readonly ai: ManualSiteRunMetrics
  readonly aiPath: readonly Vec3[]
  readonly aiLandingPosition: Vec3
  readonly peekedAi: boolean
  readonly verdict: 'PLAYER_WIN' | 'AI_WIN' | 'TIE'
}

export interface LunarManualSiteState {
  readonly enabled: boolean
  readonly status: 'IDLE' | 'AWAITING' | 'LOCKED'
  readonly decisionTimeS?: number
  readonly preview?: ManualSiteAssessment
  readonly showAiHint: boolean
  readonly peekedAi: boolean
  readonly aiTarget?: LunarCandidate
  readonly comparison?: LunarManualSiteComparison
}

export interface LunarDecision {
  readonly t: number
  readonly code: 'DEORBIT_IGNITION' | 'DEORBIT_CUTOFF' | 'PDI_IGNITION'
    | 'PHASE' | 'SCAN_100' | 'SCAN_45' | 'TARGET_SELECTED' | 'RETARGET_DIVERT' | 'TARGET_CONFIRMED'
    | 'MANUAL_SITE_AWAITING' | 'MANUAL_SITE_SELECTED' | 'MANUAL_SITE_DEFERRED_AI'
    | 'MANUAL_DOCKING_ENGAGED' | 'MANUAL_DOCKING_RELEASED'
    | 'NO_TARGET' | 'GAMMA_CUTOFF' | 'FIRST_CONTACT' | 'OUTCOME' | 'COARSE_SCAN' | 'COARSE_TARGET_SELECTED'
    | 'LOR_BURN' | 'SENSOR_HANDOVER' | 'HOLD_POINT' | 'CLAW_CAPTURE' | 'CLAW_ALIGNED' | 'CLAW_LOCKED'
    | 'SAMPLE_TRANSFERRED' | 'MISSION_COMPLETE'
    | 'UNLOCK_IGNITION' | 'VERTICAL_LEVELED' | 'PITCH_TURN_START' | 'EXPLICIT_GUIDANCE_ENGAGED' | 'OPEN_LOOP_ENGAGED' | 'MECO_ORBIT_INSERT'
    | 'SAMPLING_START' | 'DRILL_DONE' | 'SCOOP_DONE' | 'FLAG_DEPLOYED' | 'SAMPLING_COMPLETE'
  readonly reason: readonly [zh: string, en: string]
  readonly position?: Vec3
  readonly candidates?: readonly LunarCandidate[]
}
export interface LunarTargetSelection {
  readonly target?: LunarCandidate
  readonly candidates: readonly LunarCandidate[]
  readonly reachableRadiusM?: number
  readonly reachableCenter?: { readonly x: number; readonly y: number }
  readonly costGrid?: Float64Array
  readonly reason: LunarDecision['reason']
}

/** Body +z is thrust/up, local ENU +z is up; angular velocity and RCS torque are body-frame. */
export interface LunarCommand {
  readonly thrustN: number
  readonly attitude: Quat
  readonly cutoff: boolean
}
export interface LunarLegState {
  readonly engaged: boolean
  readonly compressionM: number
  readonly plasticM: number
  readonly maxCompressionM: number
}
export interface LunarTouchdown {
  readonly t: number
  readonly verticalSpeed: number
  readonly horizontalSpeed: number
}
export interface LunarState {
  readonly t: number
  readonly phase: LunarPhase
  readonly position: Vec3
  readonly velocity: Vec3
  readonly attitude: Quat
  readonly angularVelocity: Vec3
  readonly propellantKg: number
  readonly thrustN: number
  readonly rcsTorqueNm: Vec3
  readonly legs: readonly LunarLegState[]
  readonly touchdown?: LunarTouchdown
  readonly nozzleClearanceM: number
  readonly minNozzleClearanceM: number
  readonly stableForS: number
  readonly gammaLatched: boolean
  readonly outcome?: LunarOutcome
}

export interface LunarAscentTelemetry {
  readonly tGoS?: number
  readonly periluneM: number
  readonly apoluneM: number
  readonly inclinationErrRad: number
  readonly levelResidualRad?: number
}

export type DockingCaptureDiagnostic = 'LATERAL_OFFSET' | 'AXIAL_TOO_FAST' | 'AXIAL_TOO_SLOW' | 'LATERAL_SPEED' | 'ATTITUDE_ERROR'

export interface ManualDockingInput {
  readonly forward: -1 | 0 | 1
  readonly right: -1 | 0 | 1
  readonly up: -1 | 0 | 1
  readonly pitch: -1 | 0 | 1
  readonly yaw: -1 | 0 | 1
  readonly roll: -1 | 0 | 1
  readonly fineMode: boolean
  readonly sasEnabled: boolean
  readonly killRotation: boolean
}

export interface LunarRendezvous {
  readonly manualControl?: boolean
  readonly manualTakenOver?: boolean
  readonly manualContact?: boolean
  readonly fineMode?: boolean
  readonly sasEnabled?: boolean
  readonly relativeAttitude?: Quat
  readonly relativeOmega?: Vec3
  readonly captureDiagnostics?: readonly DockingCaptureDiagnostic[]
  readonly stage: 'FAR_PHASING' | 'APPROACH' | 'FINAL_CAPTURE' | 'CAPTURE' | 'ALIGN' | 'LOCK' | 'SAMPLE_TRANSFER' | 'COMPLETE'
  readonly sensor: 'MICROWAVE' | 'LIDAR' | 'OPTICAL' | 'MECHANICAL'
  readonly rangeM: number
  readonly closingRateMps: number
  readonly lateralErrorM: number
  readonly attitudeErrorRad: number
  readonly holdPointM?: number
  readonly burnIndex?: number
  readonly phasingElapsedS?: number
  readonly burnTotal?: number
  readonly burnPositions?: readonly Vec3[]
  readonly orbiterPosition: Vec3
  readonly orbiterAttitude: Quat
  /** LVLH: along track, cross track, radial out. Origin at the capture plane. */
  readonly relativePosition: Vec3
  readonly relativeVelocity: Vec3
  readonly clawProgress: number
  readonly transferMm: number
  readonly docked: boolean
  readonly farSkipped?: boolean
  readonly contact?: { readonly lateralM: number; readonly axialMps: number }
}

export interface LunarTelemetrySample {
  readonly rendezvous?: LunarRendezvous
  readonly ascent?: LunarAscentTelemetry
  readonly t: number
  readonly phase: LunarPhase
  readonly position: Vec3
  readonly altitudeM: number
  readonly verticalSpeed: number
  readonly horizontalSpeed: number
  readonly tiltRad: number
  readonly propellantKg: number
  readonly thrustN: number
  readonly rcsTorqueNm: Vec3
  readonly nozzleClearanceM: number
  readonly legCompression: readonly number[]
}

export interface LunarReferenceOrbits {
  readonly ascentTarget?: readonly Vec3[]
  readonly orbiterWait?: readonly Vec3[]
  readonly circular: readonly Vec3[]
  readonly transfer: readonly Vec3[]
}

export interface LunarRenderFrame {
  readonly manualSite?: {
    readonly awaiting: boolean
    readonly preview?: LunarCandidate
    readonly lockedByManual?: boolean
    readonly showAiHint?: boolean
    readonly aiTarget?: LunarCandidate
    readonly aiComparison?: {
      readonly path: readonly Vec3[]
      readonly landingPosition: Vec3
      readonly outcome: LunarOutcome
    }
  }
  readonly rendezvous?: LunarRendezvous
  readonly ascent?: LunarAscentTelemetry & {
    readonly padPosition: Vec3
    readonly padAttitude: Quat
    readonly separated: boolean
    readonly clearanceM: number
    readonly deflectorPlume: number
    readonly padTiltRad: number
    readonly guidanceMode: LunarAscentGuidanceMode
  }
  readonly vehicle?: LunarVehicleId
  readonly padTiltRad?: number
  readonly padTiltOk?: boolean
  readonly sampling?: {
    readonly stage: 'DRILL' | 'SCOOP' | 'FLAG' | 'COMPLETE'
    readonly progress: number
    readonly drillDepthM: number
    readonly armProgress: number
    readonly flagProgress: number
    readonly sampleGrams: number
  }
  readonly trajectory?: readonly Pick<LunarTelemetrySample, 'position' | 'phase' | 't'>[]
  readonly referenceOrbits?: LunarReferenceOrbits
  readonly profile?: LunarProfileId
  readonly t: number
  readonly phase: LunarPhase
  readonly position: Vec3
  readonly attitude: Quat
  readonly altitudeM: number
  readonly sphericalAltitudeM?: number
  readonly opticalScanStartedAt?: number
  readonly opticalScan?: OpticalCoarseObservation
  readonly coarseHazardMap?: CoarseHazardMap
  readonly coarseTarget?: Readonly<Pick<Vec3, 'x' | 'y'>>
  readonly legCompression: readonly number[]
  /** Latched emission state for deterministic dust dispersal after engine cutoff. */
  readonly gammaCutoff?: { readonly t: number; readonly position: Vec3; readonly throttle: number }
  readonly mainThrottle: number
  readonly engineIgnitionS?: number
  readonly engineCutoffS?: number
  readonly nozzleClearanceM?: number
  readonly velocity?: Vec3
  readonly angularVelocity?: Vec3
  /** Normalized translation demand in body coordinates, separate from attitude control. */
  readonly rcsTranslation?: Vec3
  /** Signed, normalized body-axis RCS commands in [-1, 1]. */
  readonly rcsThrottle: Vec3
  readonly scan?: LidarScanObservation
  readonly scanStartedAt?: number
  readonly hazardMap?: HazardMapGrid
  readonly target?: LunarCandidate
  readonly plannedPath: readonly Vec3[]
  /** Indices at which a new independently planned divert segment starts. */
  readonly plannedPathBreaks?: readonly number[]
}

export interface LunarStrategyGhost {
  readonly strategy: LunarHdaStrategy
  readonly path: readonly Vec3[]
  readonly landingPosition: Vec3
  readonly outcome?: LunarOutcome
  readonly active: boolean
}
