import { LUNAR_ASCENT, LUNAR_FULL_DESCENT, LUNAR_LIMITS } from '@/core/lunar/lunarConstants'
import type { LunarPhase } from '@/core/lunar/types'
import { lunarPhaseLabel, LUNAR_PHASE_LABELS, type LunarSimulation } from '@/sim/lunarSimulation'
import { lunarApproachTiming } from '@/sim/lunarWarp'
import { bi, type BilingualText } from '@/i18n'
import { createBroadcastEventArc } from './broadcastEventArc'

// Each profile enters the same ordered descent at a different phase.
const DESCENT: readonly LunarPhase[] = ['ORBIT_COAST', 'DEORBIT_BURN', 'TRANSFER_COAST', 'MAIN_BRAKING',
  'PITCH_UP', 'COARSE_AVOIDANCE', 'APPROACH_DESCENT', 'HOVER_SCAN', 'AVOIDANCE_TRANSLATE',
  'SLOW_DESCENT', 'FREE_FALL_TOUCHDOWN', 'TOUCHDOWN']
const STACK_DESCENT: readonly LunarPhase[] = [...DESCENT.slice(0, -1), 'SURFACE_SAMPLING', 'TOUCHDOWN']
const ASCENT: readonly LunarPhase[] = ['ASCENT_PREFLIGHT', 'ASCENT_VERTICAL', 'ASCENT_PITCH_TURN', 'ASCENT_ORBIT_INSERT', 'ASCENT_COAST']
const LOR: readonly LunarPhase[] = ['LOR_APPROACH', 'LOR_FINAL_CAPTURE', 'LOR_CLAW_LOCK', 'LOR_SAMPLE_TRANSFER', 'MISSION_COMPLETE']
const FULL: readonly LunarPhase[] = [...STACK_DESCENT.slice(0, -1), ...ASCENT, 'LOR_FAR_PHASING', ...LOR]
const ENTRY = { CE5_FULL_MISSION: 0, CE5_ORBITAL_RENDEZVOUS: 0, CE5_SURFACE_ASCENT: 0, CE5_LUNAR_DESCENT: 0, CE4_ORBITAL_DESCENT: 0, CE4_ELLIPTICAL_APPROACH: 2, CE4_FULL_DESCENT: 3, CE4_HOVER_HDA: 6 }

type Flight = Pick<LunarSimulation, 'config' | 'events' | 'state' | 'estimatedSchedule'>

export function lunarDecisions({ config, events, state }: Omit<Flight, 'estimatedSchedule'>) {
  let stage = ENTRY[config.profile] - 1
  const phases = config.profile === 'CE5_FULL_MISSION' ? FULL : config.profile === 'CE5_ORBITAL_RENDEZVOUS' ? LOR
    : config.profile === 'CE5_SURFACE_ASCENT' ? ASCENT : STACK_DESCENT
  return events.map(event => {
    if (event.code === 'PHASE') stage++
    if (event.code === 'GAMMA_CUTOFF') stage = phases.indexOf('FREE_FALL_TOUCHDOWN')
    if (event.code === 'SAMPLING_START') stage = phases.indexOf('SURFACE_SAMPLING')
    const phase = event.code === 'OUTCOME' ? state.phase : phases[stage]
    return { ...event, phase }
  })
}

export function lunarTimeline(flight: Flight) {
  const { config, state, estimatedSchedule: schedule } = flight
  const actual = lunarDecisions(flight).filter(e => e.code === 'PHASE' || e.code === 'GAMMA_CUTOFF'
    || e.code === 'SAMPLING_START' || e.code === 'OUTCOME' && !state.phase.startsWith('ASCENT_') && !state.phase.startsWith('LOR_') && state.phase !== 'MISSION_COMPLETE')
    .map(({ phase, t }) => ({ phase, t, actual: true }))
  if (state.outcome) return actual
  if (schedule.ascentCutoffS !== undefined) {
    const times = [0, LUNAR_ASCENT.ignitionS, LUNAR_ASCENT.turnS, LUNAR_ASCENT.insertionS, schedule.ascentCutoffS]
    return [...actual, ...ASCENT.slice(actual.length).map((phase, i) => ({ phase, t: times[actual.length + i], actual: false }))]
  }
  // Interpolate unscheduled handovers between the simulation's scan and cutoff gates.
  const { deorbitIgnitionS, pdiIgnitionS, pitchUpS, hoverScanS = 0, gammaCutoffS = 0 } = schedule
  const stack = config.profile === 'CE5_LUNAR_DESCENT' || config.profile === 'CE5_FULL_MISSION'
  const settled = actual.find(node => node.phase === 'SURFACE_SAMPLING')?.t ?? gammaCutoffS + 2 + LUNAR_LIMITS.settlingS
  const estimates: Partial<Record<LunarPhase, number>> = {
    DEORBIT_BURN: deorbitIgnitionS, TRANSFER_COAST: (deorbitIgnitionS ?? 0) + (stack ? 20 : 7),
    MAIN_BRAKING: pdiIgnitionS, PITCH_UP: pitchUpS,
    COARSE_AVOIDANCE: (pitchUpS ?? 0) + LUNAR_FULL_DESCENT.pitchDurationS,
    APPROACH_DESCENT: hoverScanS - 13, HOVER_SCAN: hoverScanS - 1,
    AVOIDANCE_TRANSLATE: hoverScanS + 1.5, SLOW_DESCENT: gammaCutoffS - 18,
    FREE_FALL_TOUCHDOWN: gammaCutoffS, SURFACE_SAMPLING: settled, TOUCHDOWN: settled + (stack ? 30 : 0),
  }
  let phases = stack ? STACK_DESCENT : DESCENT
  if (schedule.approachStartS !== undefined) {
    const { approachStartS, launchS = 0, farStartS = 0 } = schedule
    const { finalCapture, contact, sampleTransfer, complete } = lunarApproachTiming(approachStartS, schedule.startM)
    phases = stack ? FULL : LOR
    Object.assign(estimates, {
      ASCENT_PREFLIGHT: launchS, ASCENT_VERTICAL: launchS + LUNAR_ASCENT.ignitionS,
      ASCENT_PITCH_TURN: launchS + LUNAR_ASCENT.turnS, ASCENT_ORBIT_INSERT: launchS + LUNAR_ASCENT.insertionS,
      ASCENT_COAST: farStartS - LUNAR_ASCENT.coastS, LOR_FAR_PHASING: farStartS,
      LOR_APPROACH: approachStartS, LOR_FINAL_CAPTURE: finalCapture,
      LOR_CLAW_LOCK: contact, LOR_SAMPLE_TRANSFER: sampleTransfer, MISSION_COMPLETE: complete,
    })
  }
  let eta = state.t
  const upcoming = phases.slice(ENTRY[config.profile] + actual.length).map(phase => {
    eta = Math.max(eta + 0.5, estimates[phase]!)
    return { phase, t: eta, actual: false }
  })
  return [...actual, ...upcoming]
}

const MARKERS = {
  DRILL_DONE: ['表取送样', 'Scoop'], SCOOP_DONE: ['展旗', 'Flag'], FLAG_DEPLOYED: ['封装自检', 'Seal check'],
  COARSE_SCAN: ['2 km 成像', '2 km optics'], SCAN_100: ['100 m 扫描', '100 m LiDAR'],
  SCAN_45: ['45 m 复扫', '45 m rescan'], FIRST_CONTACT: ['首次触地', 'Contact'],
} as const
type ArcEvent = LunarPhase | keyof typeof MARKERS

export function createLunarEventArc(onRewind: (time: number) => void) {
  const labelsByEvent: Record<ArcEvent, BilingualText> = { ...LUNAR_PHASE_LABELS, ...MARKERS }
  const arc = createBroadcastEventArc(onRewind)
  function update(flight: Flight, timeline = lunarTimeline(flight)) {
    const { phase, t } = flight.state
    labelsByEvent.ORBIT_COAST = lunarPhaseLabel('ORBIT_COAST', flight.config.profile)
    const nodes: { phase: ArcEvent; t: number; actual: boolean }[] = [...timeline]
    const { coarseScanS, hoverScanS } = flight.estimatedSchedule
    for (const code of Object.keys(MARKERS) as (keyof typeof MARKERS)[]) {
      const event = flight.events.find(e => e.code === code)
      const estimate = code === 'COARSE_SCAN' ? coarseScanS : code === 'SCAN_100' ? hoverScanS : undefined
      if (event) nodes.push({ phase: code, t: event.t, actual: true })
      else if (!flight.state.outcome && estimate !== undefined) {
        nodes.push({ phase: code, t: Math.max(t + 0.5, estimate), actual: false })
      }
    }
    nodes.sort((a, b) => a.t - b.t)
    arc.update(t, bi(...labelsByEvent[phase]), nodes.map(node => ({ ...node, label: labelsByEvent[node.phase] })))
  }
  return { element: arc.element, update, closePopover: arc.closePopover, get popoverOpen() { return arc.popoverOpen }, dispose: arc.dispose }
}
