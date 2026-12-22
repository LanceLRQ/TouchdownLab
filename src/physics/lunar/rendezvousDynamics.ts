import { G0 } from '@/core/constants'
import { lunarRandom } from '@/core/lunar/lunarTerrain'
import { CHANGE5_SPEC } from '@/core/lunar/lunarVehicles'
import { moonGravity, moonRadialUp } from '@/core/lunar/moonGeometry'
import type { LunarRendezvous, LunarState } from '@/core/lunar/types'
import { clamp, Q, smoothstep, V } from '@/core/math'
import type { Quat, Vec3 } from '@/types'

const { ascender, body, rendezvous: spec } = CHANGE5_SPEC
const { mu, equatorialRadius: radius } = body
const r0 = radius + spec.orbitAltitudeM
export const LOR_MEAN_MOTION = Math.sqrt(mu / r0 ** 3)
const n = LOR_MEAN_MOTION
const center = V.create(0, 0, -radius)
const north = V.create(0, 1, 0)
const up = V.create(0, 0, 1)
const exhaust = ascender.rcs.ispS * G0

/** x along track, y orbit normal, z outward. */
export function hillAcceleration(p: Vec3, v: Vec3): Vec3 {
  return V.create(-2 * n * v.z, -n * n * p.y, 2 * n * v.x + 3 * n * n * p.z)
}

export interface RelativeState {
  position: Vec3
  velocity: Vec3
  attitude: Quat
  omega: Vec3
  propellantKg: number
}

export function integrateRendezvous(s: RelativeState, acceleration: Vec3, torque: Vec3, dt: number): RelativeState {
  const mass = ascender.dryMassKg + s.propellantKg
  const used = dt * (mass * V.length(acceleration) + V.length(torque) / .8) / exhaust
  const inertia = V.scale(ascender.inertiaDry, mass / ascender.dryMassKg)
  const gyro = V.cross(s.omega, V.mulComponents(inertia, s.omega))
  const omega = V.add(s.omega, V.scale(V.divComponents(V.sub(torque, gyro), inertia), dt))
  const q = s.attitude, dq = Q.derivative(q, V.lerp(s.omega, omega, .5))
  const attitude = Q.normalize(Q.create(q.w + dt * dq.w, q.x + dt * dq.x, q.y + dt * dq.y, q.z + dt * dq.z))
  const halfV = V.add(s.velocity, V.scale(V.add(acceleration, hillAcceleration(s.position, s.velocity)), dt / 2))
  const halfP = V.add(s.position, V.scale(s.velocity, dt / 2))
  return {
    position: V.add(s.position, V.scale(halfV, dt)),
    velocity: V.add(s.velocity, V.scale(V.add(acceleration, hillAcceleration(halfP, halfV)), dt)),
    attitude, omega, propellantKg: Math.max(0, s.propellantKg - used),
  }
}

/** Counter-seeded errors allow restoring a checkpoint without retaining a mutable PRNG. */
export function measureRelative(s: RelativeState, sensor: LunarRendezvous['sensor'], seed: number) {
  const random = lunarRandom(seed)
  const sigma = sensor === 'MICROWAVE' ? .18 : sensor === 'LIDAR' ? .012 : .001
  const noise = () => (random() + random() + random() - 1.5) * 2
  const scatter = (v: Vec3, scale: number) => V.add(v, V.scale(V.create(noise(), noise(), noise()), scale))
  return { position: scatter(s.position, sigma), velocity: scatter(s.velocity, sigma * .1) }
}

export function clawSequence(contact: RelativeState, seconds: number) {
  const aligned = spec.clawCaptureS + spec.clawAlignS
  const locked = aligned + spec.clawLockS
  const stage: LunarRendezvous['stage'] = seconds < spec.clawCaptureS ? 'CAPTURE' : seconds < aligned ? 'ALIGN'
    : seconds < locked ? 'LOCK' : seconds < locked + spec.transferDurationS ? 'SAMPLE_TRANSFER' : 'COMPLETE'
  const align = smoothstep(spec.clawCaptureS, aligned, seconds)
  return {
    stage, clawProgress: clamp(seconds / locked, 0, 1), docked: seconds >= locked,
    transferMm: spec.transferStrokeMm * smoothstep(locked, locked + spec.transferDurationS, seconds),
    relative: { ...contact, position: V.scale(contact.position, 1 - align),
      attitude: Q.slerp(contact.attitude, Q.identity(), align), velocity: V.zero(), omega: V.zero() },
  }
}

// The common body +Z points back along track. Body +X is radial out.
export function orbitalPose(angle: number, plane = Q.identity()) {
  const basis = Q.multiply(plane, Q.fromAxisAngle(north, angle))
  const radial = Q.rotate(basis, up)
  return {
    basis, orbiterPosition: V.add(center, V.scale(radial, r0)),
    orbiterAttitude: Q.multiply(basis, Q.fromAxisAngle(north, -Math.PI / 2)),
  }
}

export function inertialPose(orbit: ReturnType<typeof orbitalPose>, p: Vec3, v: Vec3) {
  return {
    position: V.add(orbit.orbiterPosition, Q.rotate(orbit.basis, p)),
    velocity: Q.rotate(orbit.basis, V.add(v, V.create(n * (r0 + p.z), 0, -n * p.x))),
  }
}

export const PHASING_BURNS_S = [26, 56, 86, 116] as const
const handoverS = 120
const lead = 50_000, height = 10_000
const handoverRadius = Math.hypot(r0 + height, lead)

type OrbitState = Pick<LunarState, 'position' | 'velocity' | 'propellantKg'>

/** Propagate the measured insertion state, stretching each finite pulse to four
 * display seconds. Solve the waiting orbiter's initial phase backwards from B4.
 * Only the sampled ephemeris is cached, never a mutable integration cursor. */
export function planPhasing(initial: OrbitState) {
  let { position, velocity, propellantKg } = initial
  let seconds = 0
  const samples = [{ position, velocity, propellantKg, seconds, thrustA: V.zero() }]
  const burnPositions: Vec3[] = []
  const apsides = [radius + 90_000, handoverRadius, radius + 190_000, handoverRadius]
  for (const [index, start] of PHASING_BURNS_S.entries()) {
    const r = V.sub(position, center)
    const a = 1 / (2 / V.length(r) - V.lengthSq(velocity) / mu)
    const cos = 1 - V.length(r) / a, sin = V.dot(r, velocity) / Math.sqrt(mu * a)
    const e = Math.hypot(cos, sin)
    const mean = Math.atan2(sin, cos) - sin
    const toApsis = ((index === 1 ? 2 : index === 3 ? 3 : 1) * Math.PI - mean)
    const coast = (toApsis > 2 * Math.PI + .1 ? toApsis - 2 * Math.PI : toApsis) * Math.sqrt(a ** 3 / mu)
    const at = a * (1 + (index === 1 ? -e : e))
    const dv = Math.sqrt(mu * (2 / at - 2 / (at + apsides[index]))) - Math.sqrt(mu * (2 / at - 1 / a))
    const normal = V.normalize(V.cross(r, velocity))
    const trim = index === 3 ? -V.dot(velocity, north) : 0
    const delta = Math.hypot(dv, trim)
    const thrust = 300
    const duration = (ascender.dryMassKg + propellantKg) * (1 - Math.exp(-delta / exhaust)) * exhaust / thrust
    for (const burning of [false, true]) {
      if (burning) burnPositions.push(position)
      const count = (burning ? 4 : start - (samples.length - 1) / 20) * 20
      const dt = (burning ? duration : coast - duration / 2) / count
      for (let i = 0; i < count; i++) {
        // Velocity Verlet, physical substeps below 0.125 s even during compressed coast.
        const steps = Math.ceil(dt / .125), h = dt / steps
        let thrustA = V.zero()
        for (let k = 0; k < steps; k++) {
          if (burning) {
            const direction = V.add(V.scale(V.cross(normal, moonRadialUp(position)), dv), V.scale(normal, trim))
            const used = thrust * h / exhaust
            thrustA = V.scale(direction, thrust / (delta * (ascender.dryMassKg + propellantKg - used / 2)))
            propellantKg -= used
          }
          const half = V.add(velocity, V.scale(V.add(moonGravity(position), thrustA), h / 2))
          position = V.add(position, V.scale(half, h))
          velocity = V.add(half, V.scale(V.add(moonGravity(position), thrustA), h / 2))
        }
        seconds += dt
        samples.push({ position, velocity, propellantKg, seconds, thrustA })
      }
    }
  }

  const radial = moonRadialUp(position)
  const plane = Q.fromVectors(north, V.normalize(V.cross(radial, velocity)))
  const local = Q.rotateInverse(plane, radial)
  const angle = Math.atan2(local.x, local.z) - Math.atan2(lead, r0 + height)
  const handover = orbitalPose(angle, plane)
  const p0 = Q.rotateInverse(handover.basis, V.sub(position, handover.orbiterPosition))
  const v0 = V.sub(Q.rotateInverse(handover.basis, velocity), V.create(n * (r0 + p0.z), 0, -n * p0.x))
  // Compressed guided leg from the handover to the 100 m station. Hermite
  // boundary conditions match both vehicles' physical position and velocity.
  const bridgeS = 3600
  const finalAngle = angle + n * bridgeS
  const delta = V.sub(V.create(100, 0, 0), p0)
  function at(t: number) {
    const burnIndex = PHASING_BURNS_S.filter(time => time <= t).length
    if (t < handoverS) {
      const f = t * 20, i = Math.floor(f), a = samples[i], b = samples[i + 1], u = f - i
      const elapsedS = a.seconds + u * (b.seconds - a.seconds)
      const orbit = orbitalPose(angle + n * (elapsedS - seconds), plane)
      const position = V.lerp(a.position, b.position, u), velocity = V.lerp(a.velocity, b.velocity, u)
      const p = Q.rotateInverse(orbit.basis, V.sub(position, orbit.orbiterPosition))
      const v = V.sub(Q.rotateInverse(orbit.basis, velocity), V.create(n * (r0 + p.z), 0, -n * p.x))
      // b 保存从 a 到 b 这段采用的推进加速度，起止时刻与燃料变化一致。
      return { orbit, p, v, burnIndex, elapsedS, acceleration: Q.rotateInverse(orbit.basis, b.thrustA),
        propellantKg: a.propellantKg + (b.propellantKg - a.propellantKg) * u }
    }
    const u = (t - handoverS) / (spec.farDurationS - handoverS)
    const orbit = orbitalPose(angle + n * u * bridgeS, plane)
    const p = V.add(p0, V.add(V.scale(delta, u * u * (3 - 2 * u)), V.scale(v0, bridgeS * u * (1 - u) ** 2)))
    const v = V.add(V.scale(delta, 6 * u * (1 - u) / bridgeS), V.scale(v0, (1 - u) * (1 - 3 * u)))
    const a = V.add(V.scale(delta, (6 - 12 * u) / bridgeS ** 2), V.scale(v0, (6 * u - 4) / bridgeS))
    const force = V.sub(a, hillAcceleration(p, v))
    return { orbit, p, v, burnIndex, propellantKg, elapsedS: seconds + u * bridgeS, acceleration: force,
      flow: (ascender.dryMassKg + propellantKg) * V.length(force) / exhaust * bridgeS / (spec.farDurationS - handoverS) }
  }
  return { at, burnPositions, plane, finalAngle }
}
