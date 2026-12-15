import { CHANGE4_SPEC, CHANGE5_SPEC, type LunarVehicleSpec } from '@/core/lunar/lunarVehicles'
import { LUNAR_ASCENT, LUNAR_FULL_DESCENT, LUNAR_LIMITS } from '@/core/lunar/lunarConstants'
import type { LunarRendezvous, LunarNavigation, LunarOutcome, LunarPhase, LunarState } from '@/core/lunar/types'
import { DEG } from '@/core/math'
import { lunarTiltRad } from '@/physics/lunar/lunarDynamics'

export function rendezvousPhase(stage: LunarRendezvous['stage']): LunarPhase {
  switch (stage) {
    case 'FAR_PHASING': return 'LOR_FAR_PHASING'
    case 'APPROACH': return 'LOR_APPROACH'
    case 'FINAL_CAPTURE': return 'LOR_FINAL_CAPTURE'
    case 'CAPTURE': case 'ALIGN': case 'LOCK': return 'LOR_CLAW_LOCK'
    case 'SAMPLE_TRANSFER': return 'LOR_SAMPLE_TRANSFER'
    case 'COMPLETE': return 'MISSION_COMPLETE'
  }
}

export function ascentPhase(t: number, cutoff: boolean): LunarPhase {
  if (cutoff) return 'ASCENT_COAST'
  if (t < LUNAR_ASCENT.ignitionS) return 'ASCENT_PREFLIGHT'
  if (t < LUNAR_ASCENT.turnS) return 'ASCENT_VERTICAL'
  if (t < LUNAR_ASCENT.insertionS) return 'ASCENT_PITCH_TURN'
  return 'ASCENT_ORBIT_INSERT'
}

export function insertionOutcome(periluneM: number, apoluneM: number, inclinationErrRad: number): LunarOutcome {
  const spec = CHANGE5_SPEC.ascender
  return Math.abs(periluneM - spec.targetPeriluneM) <= spec.periluneTolM
    && Math.abs(apoluneM - spec.targetApoluneM) <= spec.apoluneTolM
    && inclinationErrRad <= spec.inclinationTolRad ? 'ASCENT_INSERTION_OK' : 'ASCENT_INSERTION_FAILED'
}

export function nextOrbitalPhase(state: LunarState, periluneM: number, radialSpeed: number, pdiAtS: number, spec: LunarVehicleSpec = CHANGE4_SPEC): LunarPhase {
  switch (state.phase) {
    case 'ORBIT_COAST': return state.t >= spec.orbit.deorbitAtS ? 'DEORBIT_BURN' : state.phase
    case 'DEORBIT_BURN': return periluneM <= LUNAR_FULL_DESCENT.initialAltitudeM ? 'TRANSFER_COAST' : state.phase
    case 'TRANSFER_COAST': return state.t > pdiAtS - 1 && radialSpeed >= -1e-8 ? 'MAIN_BRAKING' : state.phase
    default: return state.phase
  }
}

export function nextLunarPhase(
  phase: LunarPhase, nav: LunarNavigation, readyToTranslate: boolean, readyToDescend: boolean,
  fullDescent?: { pitchUpAtS: number; phaseSince: number; readyForHandover: boolean },
): LunarPhase {
  switch (phase) {
    case 'MAIN_BRAKING': return fullDescent && nav.t + 1e-8 >= fullDescent.pitchUpAtS ? 'PITCH_UP' : phase
    case 'PITCH_UP': return fullDescent && fullDescent.phaseSince + 1e-8 >= LUNAR_FULL_DESCENT.pitchDurationS ? 'COARSE_AVOIDANCE' : phase
    case 'COARSE_AVOIDANCE':
      return fullDescent?.readyForHandover && nav.altitudeM <= LUNAR_FULL_DESCENT.handoverAltitudeM ? 'APPROACH_DESCENT' : phase
    case 'APPROACH_DESCENT':
      return Math.abs(nav.altitudeM - 100) <= 1.6 && Math.abs(nav.velocity.z) < 0.9 ? 'HOVER_SCAN' : phase
    case 'HOVER_SCAN': return readyToTranslate ? 'AVOIDANCE_TRANSLATE' : phase
    case 'AVOIDANCE_TRANSLATE': return readyToDescend ? 'SLOW_DESCENT' : phase
    default: return phase
  }
}

export function lunarTerminalOutcome(state: LunarState, fullDescent = false, spec: LunarVehicleSpec = CHANGE4_SPEC): LunarOutcome | undefined {
  if (state.nozzleClearanceM <= 0) return 'NOZZLE_STRIKE'
  if (state.propellantKg <= 0 && !state.gammaLatched && !state.touchdown) return 'PROPELLANT_EXHAUSTED'
  if (!state.touchdown) return undefined
  const tilt = lunarTiltRad(state)
  if (tilt > Math.PI / 4) return 'TIP_OVER'
  if (state.stableForS < LUNAR_LIMITS.settlingS && state.t - state.touchdown.t < 8) return undefined
  if (tilt > (spec.id === 'CHANGE5' ? LUNAR_LIMITS.staticTiltRad + 1e-12 : fullDescent ? 8 * DEG : LUNAR_LIMITS.staticTiltRad)) return 'TIP_OVER'
  if (state.touchdown.verticalSpeed > LUNAR_LIMITS.touchdownVerticalMps
    || state.touchdown.horizontalSpeed > (fullDescent ? 0.8 : LUNAR_LIMITS.touchdownHorizontalMps)
    || fullDescent && state.nozzleClearanceM <= 0.25
    || state.stableForS < LUNAR_LIMITS.settlingS
    || state.legs.some(leg => leg.maxCompressionM > spec.legStrokeM)) return 'HARD_LANDING'
  if (spec.id === 'CHANGE5' && tilt > spec.padTiltLimitRad + 1e-12) return 'PAD_TILT_EXCEEDED'
  return 'SAFE_TOUCHDOWN'
}
