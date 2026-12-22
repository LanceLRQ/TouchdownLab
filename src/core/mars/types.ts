import type { Quat, Vec3 } from '@/types'
import type { MarsCandidate, MarsCoarseMap, MarsHazardMap, MarsManualSiteAssessment, MarsObstacle } from './hazardTypes'
export type * from './hazardTypes'

export const MARS_LEG_DELAY_S = 10
export const MARS_LEG_DURATION_S = 4 // 展开耗时为动画估计值
export const MARS_IGNITION_DELAY_S = 1
export type MarsNavigationMode = 'INS' | 'RADAR_INS' | 'TERMINAL_INS'

export type MarsProfileId = 'TW1_ORBIT_SEP' | 'TW1_FULL_EDL' | 'TW1_CHUTE_TO_LAND' | 'TW1_HOVER_HDA'
export type MarsTerrainPreset = 'NOMINAL_UTOPIA' | 'BOULDER_FIELD' | 'CRATER_RIM' | 'DUNE_SLOPE' | 'DUST_STORM' | 'FLAT_CALIBRATION'
export type MarsHdaStrategy = 'SAFETY_MARGIN' | 'MINIMUM_FUEL' | 'FOOTPAD_AWARE' | 'CONSERVATIVE_CENTER'
export type MarsManualAvoidanceDir = 'AUTO' | 'UPWIND' | 'EAST' | 'WEST' | 'SOUTH' | 'NORTH'
export type MarsEdlPhase =
  | 'ORBIT_APPROACH' | 'ORBITER_SEPARATION' | 'ENTRY_COAST' | 'HYPERSONIC_ENTRY'
  | 'TRIM_WING_DEPLOY' | 'PARACHUTE_DESCENT' | 'HEATSHIELD_JETTISON'
  | 'POWERED_DESCENT' | 'BACKSHELL_AVOIDANCE' | 'COARSE_AVOIDANCE'
  | 'HOVER_HDA' | 'FINAL_DESCENT' | 'TOUCHDOWN' | 'ROVER_EGRESS' | 'FAILED'
export type MarsOutcome =
  | 'SAFE_TOUCHDOWN' | 'HARD_LANDING' | 'TIP_OVER' | 'NOZZLE_STRIKE' | 'PROPELLANT_EXHAUSTED'
  | 'OVERLOAD_EXCEEDED' | 'THERMAL_EXCEEDED' | 'CHUTE_SHRED' | 'LINE_TANGLE' | 'BACKSHELL_COLLISION' | 'NO_SAFE_SITE'

export interface MarsSimConfig {
  profile: MarsProfileId
  terrainPreset: MarsTerrainPreset
  customObstacles: readonly MarsObstacle[]
  seed: number
  strategy: MarsHdaStrategy
  initialPropellantKg: number
  entryFpaOffsetDeg: number
  densityScale: number
  windSpeedMps: number
  /** 吹向，北为零，顺时针为正。 */
  windDirDeg: number
  dustOpacity: number
  manualEdlGates: boolean
  manualSitePick: boolean
  timeScale: number
}

export interface MarsBackshellExclusion { x: number; y: number; radiusM: number }
export interface MarsPose { positionEnu: Vec3; velocityEnu: Vec3 }
export interface MarsDebrisBody extends MarsPose {
  kind: 'HEATSHIELD' | 'BACKSHELL'
  releasedAtS: number
  releaseAttitudeEnu: Quat
  impactTimeS?: number
  impactEnu?: Vec3
  predictedImpactEnu?: Vec3
  minSeparationM?: number
}
export interface MarsOrbiterState extends MarsPose {
  separated: boolean
  releaseAttitudeEnu?: Quat
  thrustN: number
  burnDirectionEnu: Vec3
}
export interface MarsManualGateState {
  enabled: boolean
  bankBiasDeg: number
  bankReversed: boolean
  machOk: boolean
  qOk: boolean
  aoaOk: boolean
  avoidanceDir: MarsManualAvoidanceDir
  backshellWarning: boolean
}
export interface MarsSiteRunMetrics {
  outcome: MarsOutcome
  target?: MarsCandidate
  slopeDeg: number
  roughnessM: number
  propellantRemainingKg: number
  touchdownVerticalMps?: number
  tiltDeg: number
  score: number
}
export interface MarsManualSiteComparison {
  player: MarsSiteRunMetrics
  ai: MarsSiteRunMetrics
  aiPath: readonly Vec3[]
  verdict: 'PLAYER_WIN' | 'AI_WIN' | 'TIE'
}
export interface MarsManualSiteState {
  enabled: boolean
  status: 'IDLE' | 'AWAITING' | 'LOCKED' | 'AI'
  decisionTimeS?: number
  aiTarget?: MarsCandidate
  preview?: MarsManualSiteAssessment
  showAiHint: boolean
  peekedAi: boolean
  comparison?: MarsManualSiteComparison
}
export type MarsRoverPhase = 'STOWED' | 'RAMP_DEPLOY' | 'ROVER_UNFOLD' | 'RAMP_ROLLOFF' | 'SURFACE_ROAM' | 'SELFIE_CAMERA'
export interface MarsRoverState {
  phase: MarsRoverPhase
  phaseStartedAtS: number
  positionEnu: Vec3
  attitudeEnu: Quat
  yawRad: number
  wheelSpinRad: number
  odometerM: number
  rampDeploy: number
  unfold: number
  rolloff: number
  tracks: (Vec3 & { yawRad: number })[]
  throttle: number
  steer: number
  blocked: boolean
  selfieReady: boolean
  selfieCameraEnu?: Vec3
}

export interface MarsLanderState extends MarsPose {
  attitudeEnu: Quat
  omegaBody: Vec3
  propellantKg: number
  legDeployRatio: number
  legStrokes: number[]
  legPlasticM: number[]
  nozzleClearanceM: number
  thrustN: number
  rcsTorqueBody: Vec3
  rcsDuty?: readonly number[]
  engineIgnitionS?: number
  engineCutoffS?: number
  engineCutoffThrottle?: number
  contactForceN?: number
  contactCount?: number
  touchdown?: { t: number; verticalSpeedMps: number; horizontalSpeedMps: number; tiltDeg: number }
}

export interface MarsState extends MarsLanderState {
  t: number
  phase: MarsEdlPhase
  phaseStartedAtS: number
  outcome?: MarsOutcome
  massKg: number
  bankDeg: number
  bankRateDegS: number
  bankCmdDeg: number
  entryRcsUsedKg: number
  navigationMode: MarsNavigationMode
  navPositionErrorM: Vec3
  navVelocityErrorMps: Vec3
  heatLoadJpm2: number
  charProgress: number
  trimWingDeploy: number
  chuteInflation: number
  chuteAttached: boolean
  chuteSwingRad: number
  chuteSwingRateRadS: number
  chuteDeltaVMps: number
  mortarCapEjected: boolean
  chuteTimeS?: number
  heatshieldAttached: boolean
  backshellAttached: boolean
  orbiter?: MarsOrbiterState
  heatshieldDebris?: MarsDebrisBody
  backshellDebris?: MarsDebrisBody
  backshellExclusion?: MarsBackshellExclusion
  recoveringApproach: boolean
  coarseMap?: MarsCoarseMap
  coarseTarget?: Vec3
  hazardMap?: MarsHazardMap
  target?: MarsCandidate
  scanProgress: number
  manualGates: MarsManualGateState
  manualSite: MarsManualSiteState
  rover: MarsRoverState
}

export interface MarsPredictedProfilePoint {
  t: number
  altitudeM: number
  speedMps: number
  remainingM: number
}
export interface MarsTelemetrySample extends MarsPredictedProfilePoint, MarsPose {
  phase: MarsEdlPhase
  altitudeAglM: number
  verticalSpeedMps: number
  horizontalSpeedMps: number
  tiltDeg: number
  massKg: number
  propellantKg: number
  thrustN: number
  throttle: number
  gLoad: number
  heatFluxWpm2: number
  wallTempK: number
  heatLoadJpm2: number
  charProgress: number
  blackout: boolean
  plasmaActive: boolean
  navigationMode: MarsNavigationMode
  legDeployRatio: number
  entryRcsUsedKg: number
  airSpeedMps: number
  mach: number
  dynamicPressurePa: number
  aoaDeg: number
  bankDeg: number
  bankCmdDeg: number
  trimWingDeploy: number
  chuteInflation: number
  openingLoadN: number
}
export interface MarsDecisionEntry {
  t: number
  phase: MarsEdlPhase
  bankCmdDeg: number
  reversalActive: boolean
  predictedRangeErrorM: number
  iterations: number
}
export interface MarsFlightEvent {
  t: number
  phase: MarsEdlPhase
  code: MarsEdlPhase | MarsOutcome | 'AVOIDANCE_BURN' | 'ENTRY_INTERFACE' | 'BLACKOUT_START' | 'BLACKOUT_END'
    | 'LEGS_DEPLOY' | 'LEGS_LOCKED' | 'ENGINE_IGNITION' | 'PLASMA_START' | 'PLASMA_END'
    | 'BANK_REVERSAL' | 'HEATSHIELD_IMPACT' | 'BACKSHELL_IMPACT' | 'HOVER_DECISION' | 'ENGINE_CUTOFF'
    | 'MANUAL_SITE_SELECTED' | 'AI_SITE_SELECTED' | MarsRoverPhase
  altitudeAglM: number
  mach: number
  dynamicPressurePa: number
  aoaDeg: number
  positionEnu: Vec3
}
export interface MarsExtrema {
  peakGLoad: number
  peakAeroG: number
  peakHeatFluxWpm2: number
  peakOpeningLoadN: number
}
export interface MarsRenderFrame extends MarsState, MarsTelemetrySample {
  profile: MarsProfileId
  airflowDirectionEnu: Vec3
  windEnu: Vec3
  densityKgM3?: number
  dustOpacity: number
  predictedProfile: readonly MarsPredictedProfilePoint[]
  extrema: MarsExtrema
}
export type MarsEstimatedSchedule = Partial<Record<MarsFlightEvent['code'], number>>
