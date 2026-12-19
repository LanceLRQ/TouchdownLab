import { CHANGE5_SPEC } from '@/core/lunar/lunarVehicles'
import type { DockingCaptureDiagnostic, LunarRendezvous } from '@/core/lunar/types'
import { clamp, DEG, Q, V } from '@/core/math'
import type { Quat, Vec3 } from '@/types'

const { rendezvous: spec, body } = CHANGE5_SPEC
const n = Math.sqrt(body.mu / (body.equatorialRadius + spec.orbitAltitudeM) ** 3)

interface ApproachLeg {
  point: number
  arriveS: number
  departS: number
  travelS: number
  target: number
}

/** Nominal station times shared by the guidance clock and Auto-Warp. */
export function approachPlan(startM: 5000 | 100) {
  let arrival = 0
  const holds: ApproachLeg[] = spec.holdPointsM.map((point, i) => {
    const arriveS = arrival
    const departS = arrival + [5, 5, 10, 10, 8][i]
    const travelS = [260, 130, 45, 25, 18 / spec.approachSpeedMps + .5][i]
    if (point <= startM) arrival = departS + travelS
    return { point, arriveS, departS, travelS, target: spec.holdPointsM[i + 1] ?? 0 }
  }).filter(h => h.point <= startM)
  return { holds, contactS: arrival }
}

/** Reacquire the current station, then visit only the holds still ahead. */
export function resumeApproachPlan(rangeM: number) {
  const points = [rangeM, ...spec.holdPointsM.filter(point => point < rangeM)]
  let contactS = 0
  const holds = points.map((point, i) => {
    const target = points[i + 1] ?? 0
    const arriveS = contactS, departS = arriveS + (target ? 10 : 8)
    // Quintic peak acceleration is 5.774 * distance / travelS². Leave room for feedback.
    const travelS = target ? Math.max(5, 5 * Math.sqrt(point - target)) : point / spec.approachSpeedMps + .5
    contactS = departS + travelS
    return { point, arriveS, departS, travelS, target }
  })
  return { holds, contactS }
}

/** Invert the Hill accelerations at the measured state, then track a zero-velocity
 * station-to-station quintic. Outside the optical cone, arrest axial motion first. */
export function guideRendezvous(leg: ApproachLeg, elapsedS: number,
  p: Vec3, v: Vec3, q: Quat, omega: Vec3, reacquiring = false) {
  const { point, target, departS, travelS } = leg
  const t = clamp(elapsedS - departS, 0, travelS)
  const s = t / travelS, delta = target - point
  let x = point + delta * s ** 3 * (10 - 15 * s + 6 * s ** 2)
  let speed = delta * 30 * s ** 2 * (1 - s) ** 2 / travelS
  let accel = delta * 60 * s * (1 - s) * (1 - 2 * s) / travelS ** 2
  // A few centimetres of positive stand-off at the sensor boundary keep
  // measurement noise from repeatedly switching the active instrument.
  if (point === 100 && !t) x += .04
  if (!target) {
    const rate = spec.approachSpeedMps
    x = point - rate * (t < 1 ? t * t / 2 : t - .5)
    speed = -rate * Math.min(1, t)
    accel = t > 0 && t < 1 ? -rate : 0
  }
  const outside = Math.hypot(p.y, p.z) > .1 + .08 * p.x
  const axial = outside ? -1.2 * v.x : accel + .36 * (x - p.x) + 1.2 * (speed - v.x)
  // Inside twice the stopping distance plus 0.5 m, don't spend the braking budget on lateral drift.
  const brake = reacquiring && v.x < 0 && p.x < .5 + v.x ** 2 / .55
  const acceleration = brake ? V.create(.55) : V.clampMagnitude(V.create(
    axial + 2 * n * v.z, (n * n - .36) * p.y - 1.2 * v.y,
    -2 * n * v.x - (3 * n * n + .36) * p.z - 1.2 * v.z,
  ), .55)
  const torque = V.clampMagnitude(V.sub(V.scale(V.create(q.x, q.y, q.z), q.w < 0 ? 520 : -520),
    V.scale(omega, 420)), CHANGE5_SPEC.ascender.rcs.maxTorqueNm)
  return { acceleration, torque }
}

export function diagnoseCapture(position: Vec3, velocity: Vec3, attitude: Quat): readonly DockingCaptureDiagnostic[] {
  const tol = spec.captureTol
  const issues: DockingCaptureDiagnostic[] = []
  if (Math.hypot(position.y, position.z) > tol.lateralM) issues.push('LATERAL_OFFSET')
  if (-velocity.x > tol.axialMaxMps) issues.push('AXIAL_TOO_FAST')
  if (-velocity.x < tol.axialMinMps) issues.push('AXIAL_TOO_SLOW')
  if (Math.hypot(velocity.y, velocity.z) > tol.lateralSpeedMps) issues.push('LATERAL_SPEED')
  if (Q.angle(attitude) > tol.attitudeRad + 1e-12) issues.push('ATTITUDE_ERROR')
  return issues
}

export function captureVerdict(position: Vec3, velocity: Vec3, attitude: Quat) {
  if (-velocity.x > .45 || Q.angle(attitude) > 15 * DEG) return 'RENDEZVOUS_COLLISION'
  return diagnoseCapture(position, velocity, attitude).length ? 'CAPTURE_MISSED' : 'DOCKING_COMPLETE'
}

export function rendezvousSensor(rangeM: number): LunarRendezvous['sensor'] {
  return rangeM > 1000 ? 'MICROWAVE' : rangeM >= 100 ? 'LIDAR' : 'OPTICAL'
}
