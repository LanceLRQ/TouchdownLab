import type { Quat, Vec3 } from '@/types'

export type SkipReentryStartMode = 'SEPARATION_5000KM' | 'ENTRY_120KM'
export type SkipReentryGuidanceMode = 'SKIP_REENTRY' | 'DIRECT_BALLISTIC'
export type SkipReentryPhase =
  | 'ORBITER_SEPARATION' | 'APPROACH_COAST' | 'INITIAL_CAPTURE' | 'SKIP_EXIT'
  | 'KEPLER_ARC' | 'SECOND_ENTRY' | 'DROGUE_DESCENT' | 'MAIN_CHUTE_DESCENT' | 'TOUCHDOWN' | 'FAILED'
export type SkipReentryOutcome =
  | 'SAFE_TOUCHDOWN' | 'SKIP_ESCAPE' | 'OVERLOAD_EXCEEDED' | 'THERMAL_EXCEEDED' | 'HARD_LANDING'

export interface SkipReentryConfig {
  startMode: SkipReentryStartMode
  guidanceMode: SkipReentryGuidanceMode
  entryFpaOffsetDeg: number
  ldScale: number
  densityScale: number
  windSpeedMps: number
  seed: number
  timeScale: number
}

export interface SkipEntryRoll {
  bankDeg: number
  bankRateDegS: number
}

export interface SkipReentryState extends SkipEntryRoll {
  t: number
  /** ECI 位置 (m) 和速度 (m/s)。 */
  r: Vec3
  v: Vec3
  phase: SkipReentryPhase
  heatLoadJpm2: number
  coverSeparated: boolean
  drogueInflation: number
  mainInflation: number
}

export interface SkipReentryPredictionPoint {
  t: number
  altitudeM: number
  downrangeKm: number
  speedMps: number
  latDeg: number
  lonDeg: number
  blackout: boolean
}

export interface SkipReentryDerived extends SkipReentryPredictionPoint {
  altitudeAglM: number
  verticalSpeedMps: number
  airSpeedMps: number
  mach: number
  dynamicPressurePa: number
  gLoad: number
  heatFluxWpm2: number
  wallTemperatureK: number
  distanceToTargetKm: number
}

export interface SkipReentryTelemetrySample extends SkipReentryDerived, SkipEntryRoll {
  phase: SkipReentryPhase
  bankCmdDeg: number
  heatLoadJpm2: number
  drogueInflation: number
  mainInflation: number
}

export interface SkipReentryGuidanceDebug {
  reason: string
  reasonEn: string
  iterations: number
  predictedRangeErrorKm: number
  predictedApogeeKm: number
  predictedPeakG: number
  bankCmdDeg: number
  reversalActive: boolean
}

export interface SkipReentryDecision extends SkipReentryGuidanceDebug {
  t: number
  phase: SkipReentryPhase
}

export interface SkipReentryEvent {
  t: number
  code: 'SEPARATION' | 'AVOIDANCE_BURN' | 'ENTRY_INTERFACE' | 'FIRST_DIP' | 'SKIP_EXIT'
    | 'SKIP_APOGEE' | 'SECOND_ENTRY' | 'BLACKOUT_START' | 'BLACKOUT_END' | 'BANK_REVERSAL'
    | 'COVER_SEPARATION' | 'DROGUE_DEPLOY' | 'DROGUE_CUT' | 'MAIN_DEPLOY' | SkipReentryOutcome
  phase: SkipReentryPhase
  altitudeM: number
  label: readonly [string, string]
}

export interface SkipReentryOrbiterState {
  separated: boolean
  relativePositionEci: Vec3
  relativeVelocityEci: Vec3
  relativePositionEnu: Vec3
  relativeVelocityEnu: Vec3
  thrustN: number
}

export interface SkipReentryExtrema {
  firstDipAltM: number
  skipApogeeAltM: number
  firstPeakG: number
  secondPeakG: number
  peakGLoad: number
  peakHeatFluxWpm2: number
  blackoutSegments: { startS: number; endS: number | null }[]
}

export interface SkipReentryRenderFrame extends SkipReentryTelemetrySample {
  positionEci: Vec3
  velocityEci: Vec3
  positionEnu: Vec3
  velocityEnu: Vec3
  attitudeEci: Quat
  attitudeEnu: Quat
  /** 由返回器指向相对气流上游的单位矢量。 */
  airflowDirectionEci: Vec3
  airflowDirectionEnu: Vec3
  /** 垂降时保留最后可靠的横向参考，供机体和镜头共用。 */
  descentRightEnu?: Vec3
  /** 有符号滚转推力，正值增加倾侧角。 */
  rcsThrottle: number
  /** 从伞舱盖分离起算的秒数，分离前为零。 */
  deploymentS: number
  charProgress: number
  coverSeparated: boolean
  orbiter: SkipReentryOrbiterState | null
  predictedProfile: readonly SkipReentryPredictionPoint[]
  nominalProfile: readonly SkipReentryPredictionPoint[]
  extrema: SkipReentryExtrema
  outcome: SkipReentryOutcome | null
}
