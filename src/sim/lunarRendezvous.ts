import { computeManualRendezvousControl, NEUTRAL_MANUAL_DOCKING_INPUT } from '@/control/lunarManualRcs'
import { CHANGE5_SPEC } from '@/core/lunar/lunarVehicles'
import type { LunarDecision, LunarRendezvous, LunarSimConfig, LunarState, ManualDockingInput } from '@/core/lunar/types'
import { DEG, Q, V } from '@/core/math'
import { approachPlan, captureVerdict, diagnoseCapture, guideRendezvous, rendezvousSensor } from '@/guidance/lunar/rendezvousGuidance'
import {
  clawSequence, inertialPose, integrateRendezvous, LOR_MEAN_MOTION, measureRelative, orbitalPose, planPhasing, type RelativeState,
} from '@/physics/lunar/rendezvousDynamics'
import { rendezvousPhase } from '@/vehicle/lunarStateMachine'
import type { Vec3 } from '@/types'

const { rendezvous: spec } = CHANGE5_SPEC

export interface Encounter {
  startTick: number
  far?: ReturnType<typeof planPhasing>
  plan: ReturnType<typeof approachPlan>
  planOffsetS?: number
  manualControl?: boolean
  manualTakenOver?: boolean
  manualInput?: ManualDockingInput
  relative: RelativeState
  frame: LunarRendezvous
  grip?: { tick: number; contact: RelativeState }
  acceleration: Vec3
  torque: Vec3
}

export function beginEncounter(config: LunarSimConfig, startTick: number, inserted?: LunarState): Encounter {
  const start = inserted ? 100 : config.rendezvousStartM ?? 100
  const far = inserted && planPhasing(inserted)
  const initial = far?.at(0)
  const orbit = initial?.orbit ?? orbitalPose(0)
  const relative = {
    position: initial?.p ?? V.create(start, config.rendezvousLateralOffsetM ?? 1.5, 0),
    velocity: initial?.v ?? V.zero(), omega: V.zero(),
    attitude: inserted ? Q.multiply(Q.conjugate(orbit.orbiterAttitude), inserted.attitude)
      : Q.fromAxisAngle(V.create(0, 0, 1), (config.rendezvousAttitudeOffsetDeg ?? 4) * DEG),
    propellantKg: inserted?.propellantKg ?? config.initialPropellantKg,
  }
  const frame: LunarRendezvous = {
    ...readout(orbit, relative), stage: far ? 'FAR_PHASING' : 'APPROACH', sensor: rendezvousSensor(V.length(relative.position)),
    holdPointM: far ? undefined : start, clawProgress: 0, transferMm: 0, docked: false, manualControl: false,
    ...(far && { burnIndex: 0, burnTotal: spec.farPhasingBurns, burnPositions: far.burnPositions }),
  }
  return { startTick, far, relative, frame, plan: approachPlan(start), manualControl: false, acceleration: V.zero(), torque: V.zero() }
}

function readout(orbit: ReturnType<typeof orbitalPose>, s: RelativeState) {
  const { position: p, velocity: v } = s
  const rangeM = V.length(p)
  return {
    orbiterPosition: orbit.orbiterPosition, orbiterAttitude: orbit.orbiterAttitude,
    relativeAttitude: s.attitude, relativeOmega: s.omega,
    relativePosition: p, relativeVelocity: v, rangeM, closingRateMps: rangeM > 0 ? -V.dot(p, v) / rangeM : 0,
    lateralErrorM: Math.hypot(p.y, p.z), attitudeErrorRad: Q.angle(s.attitude),
  }
}

export function encounterEvents(events: LunarDecision[], state: LunarState, frame: LunarRendezvous, previous?: LunarRendezvous) {
  const { t, position, phase } = state
  function log(code: LunarDecision['code'], reason: LunarDecision['reason']) {
    events.push({ t, position, code, reason })
  }
  if (frame.burnIndex && frame.burnIndex !== previous?.burnIndex) {
    log('LOR_BURN', [`远程导引变轨 B${frame.burnIndex}`, `Phasing burn B${frame.burnIndex}`])
  }
  if (frame.sensor !== previous?.sensor) {
    const name = { MICROWAVE: '微波雷达', LIDAR: '激光雷达', OPTICAL: '光学敏感器', MECHANICAL: '机械接触' }[frame.sensor]
    log('SENSOR_HANDOVER', [`轨返${name}锁定`, `Orbiter · ${frame.sensor}`])
  }
  if (frame.holdPointM && frame.holdPointM !== previous?.holdPointM) {
    log('HOLD_POINT', [`${frame.holdPointM} m 停泊`, `${frame.holdPointM} m hold`])
  }
  if (frame.stage === previous?.stage) return
  if (frame.stage === 'CAPTURE') log('CLAW_CAPTURE', ['三抱爪捕获连杆', 'Three claws engaged'])
  if (frame.stage === 'LOCK') log('CLAW_ALIGNED', ['偏心与姿角已校正', 'Ports aligned'])
  if (frame.stage === 'SAMPLE_TRANSFER') log('CLAW_LOCKED', ['21 s 刚性锁紧', 'Hard dock · 21 s'])
  if (phase === 'MISSION_COMPLETE') {
    log('SAMPLE_TRANSFERRED', ['1,731 g 已送入返回器 · 626 mm', '1,731 g transferred · 626 mm'])
    log('MISSION_COMPLETE', ['对接与样品转移完成', 'Docking and transfer complete'])
  }
}

export function encounterStep(before: LunarState, previous: Encounter, tick: number, dt: number, seed: number) {
  const { far, plan, startTick } = previous
  let { relative, grip, acceleration, torque, frame, manualControl, manualInput, planOffsetS } = previous
  const elapsed = tick - startTick
  const nearTicks = elapsed - (far ? Math.round(spec.farDurationS / dt) : 0)
  const seconds = nearTicks * dt
  let stage = frame.stage
  let outcome: LunarState['outcome']
  let holdPointM: number | undefined
  let orbit: ReturnType<typeof orbitalPose>
  if (far && nearTicks <= 0) {
    const step = far.at(elapsed * dt)
    orbit = step.orbit
    const propellantKg = step.flow !== undefined ? relative.propellantKg - step.flow * dt : step.propellantKg
    const attitude = Q.slerp(relative.attitude, Q.identity(), 1 / (1 - nearTicks))
    relative = { position: step.p, velocity: step.v, attitude, omega: V.zero(), propellantKg }
    acceleration = nearTicks ? step.acceleration : V.zero()
    frame = { ...frame, burnIndex: step.burnIndex, phasingElapsedS: nearTicks ? step.elapsedS : undefined }
    if (!nearTicks) { stage = 'APPROACH'; holdPointM = 100 }
  } else {
    orbit = orbitalPose((far?.finalAngle ?? 0) + LOR_MEAN_MOTION * seconds, far?.plane)
    if (!grip) {
      if (manualControl) {
        const control = computeManualRendezvousControl(manualInput ?? NEUTRAL_MANUAL_DOCKING_INPUT, relative.omega)
        acceleration = control.acceleration
        torque = control.torque
      } else {
        // Keep the orbit clock running while the resumed plan waits for drift and spin to settle.
        const first = plan.holds[0]
        const reacquiring = planOffsetS !== undefined && seconds - planOffsetS <= dt + 1e-9
        if (reacquiring &&
          (Math.abs(relative.position.x - first.point) > .1 || frame.lateralErrorM > .1 ||
            V.length(relative.velocity) > .05 || frame.attitudeErrorRad > DEG || V.length(relative.omega) > DEG)) {
          planOffsetS = seconds
        }
        const elapsedS = seconds - (planOffsetS ?? 0)
        const leg = plan.holds.find(h => elapsedS < h.departS + h.travelS) ?? plan.holds.at(-1)!
        if (elapsedS < leg.departS) {
          if (!reacquiring) holdPointM = Math.round(leg.point * 100) / 100
        } else if (!leg.target) stage = 'FINAL_CAPTURE'
        if (nearTicks % 20 === 1 || reacquiring) {
          const measurement = measureRelative(relative, frame.sensor, seed ^ nearTicks)
          const control = guideRendezvous(leg, elapsedS, measurement.position, measurement.velocity, relative.attitude, relative.omega, reacquiring)
          acceleration = control.acceleration
          torque = control.torque
        }
      }
      relative = integrateRendezvous(relative, acceleration, torque, dt)
      // Crossing the 18 m gate is a mission milestone, even if the pilot backs away again.
      if (manualControl && relative.position.x <= 18) stage = 'FINAL_CAPTURE'
      if (relative.position.x <= 0) {
        const verdict = captureVerdict(relative.position, relative.velocity, relative.attitude)
        const manualContact = !!manualControl
        if (verdict === 'DOCKING_COMPLETE') {
          grip = { tick, contact: { ...relative, position: { ...relative.position, x: 0 } } }
          frame = { ...frame, manualContact, contact: { lateralM: Math.hypot(relative.position.y, relative.position.z), axialMps: -relative.velocity.x } }
        } else {
          outcome = verdict
          frame = { ...frame, manualContact, captureDiagnostics: diagnoseCapture(relative.position, relative.velocity, relative.attitude) }
        }
      }
    }
    if (grip) {
      const sequence = clawSequence(grip.contact, (tick - grip.tick) * dt)
      relative = sequence.relative
      stage = sequence.stage
      frame = { ...frame, clawProgress: sequence.clawProgress, docked: sequence.docked, transferMm: sequence.transferMm }
      if (stage === 'COMPLETE') outcome = 'DOCKING_COMPLETE'
    }
  }
  if (relative.propellantKg <= 0) outcome = 'PROPELLANT_EXHAUSTED'
  if (grip || outcome) acceleration = torque = V.zero()
  if (manualControl && (grip || outcome)) {
    manualControl = false
    manualInput = NEUTRAL_MANUAL_DOCKING_INPUT
    frame = { ...frame, manualControl, fineMode: manualInput.fineMode, sasEnabled: manualInput.sasEnabled }
  }
  const sensor = grip ? 'MECHANICAL' : rendezvousSensor(V.length(relative.position))
  frame = { ...frame, ...readout(orbit, relative), sensor, stage, holdPointM }
  const state: LunarState = {
    ...before, ...inertialPose(orbit, relative.position, relative.velocity), t: tick * dt,
    phase: outcome && outcome !== 'DOCKING_COMPLETE' ? 'FAILED' : rendezvousPhase(stage), outcome,
    attitude: Q.multiply(orbit.orbiterAttitude, relative.attitude), angularVelocity: relative.omega,
    propellantKg: relative.propellantKg, thrustN: 0, rcsTorqueNm: torque,
  }
  return { state, encounter: { ...previous, relative, frame, grip, acceleration, torque, manualControl, manualInput, planOffsetS } }
}
