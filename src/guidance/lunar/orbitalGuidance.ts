import { MOON_BODY } from '@/core/bodies'
import { G0 } from '@/core/constants'
import { LUNAR_FULL_DESCENT } from '@/core/lunar/lunarConstants'
import { lunarVehicleOfProfile, lunarVehicleSpec } from '@/core/lunar/lunarVehicles'
import { moonRadialUp } from '@/core/lunar/moonGeometry'
import type { LunarReferenceOrbits, LunarSimConfig, LunarState } from '@/core/lunar/types'
import { clamp, Q, V } from '@/core/math'
import type { Vec3 } from '@/types'
import { createFullDescentPlan } from './fullDescentGuidance'

const { mu, equatorialRadius: radius } = MOON_BODY

/** Eccentric anomaly components avoid subtracting nearly equal angular momenta on the circular orbit. */
export function osculatingOrbit({ position, velocity }: Pick<LunarState, 'position' | 'velocity'>) {
  const r = V.create(position.x, position.y, position.z + radius)
  const axis = 1 / (2 / V.length(r) - V.dot(velocity, velocity) / mu)
  const cos = 1 - V.length(r) / axis
  const sin = V.dot(r, velocity) / Math.sqrt(mu * axis)
  const mean = Math.atan2(sin, cos) - sin
  const eccentricity = Math.hypot(sin, cos)
  return {
    apoluneM: axis * (1 + eccentricity) - radius,
    periluneM: axis * (1 - eccentricity) - radius,
    timeToPeriluneS: (mean > 0 ? 2 * Math.PI - mean : -mean) * Math.sqrt(axis ** 3 / mu),
  }
}

export function createOrbitalPlan({ profile, initialPropellantKg }: LunarSimConfig) {
  const spec = lunarVehicleSpec(lunarVehicleOfProfile(profile))
  const { orbit, mainEngine } = spec
  const ra = radius + orbit.altitudeM
  const rp = radius + LUNAR_FULL_DESCENT.initialAltitudeM
  const a = (ra + rp) / 2
  const e = (ra - rp) / (2 * a)
  const b = a * Math.sqrt(1 - e * e)
  const n = Math.sqrt(mu / a ** 3)
  const circularSpeed = Math.sqrt(mu / ra)
  const deltaV = circularSpeed - Math.sqrt(mu * (2 / ra - 1 / a))
  const exhaustVelocity = G0 * mainEngine.ispS
  const circular = profile === spec.profile || profile === 'CE5_LUNAR_DESCENT'
  const burnFuel = circular ? (spec.dryMassKg + initialPropellantKg) * (1 - Math.exp(-deltaV / exhaustVelocity)) : 0
  const burnDuration = burnFuel * exhaustVelocity / mainEngine.maxN
  const descent = createFullDescentPlan(initialPropellantKg - burnFuel, undefined, spec)
  const p = moonRadialUp(descent.entry.position), q = V.normalize(descent.entry.velocity)
  const axis = V.cross(p, q)
  function inPlane(x: number, y: number) { return V.add(V.scale(p, x), V.scale(q, y)) }
  function positionAt(angle: number, circle: boolean) {
    const r = circle ? inPlane(ra * Math.cos(angle), ra * Math.sin(angle))
      : inPlane(a * (Math.cos(angle) - e), b * Math.sin(angle))
    return V.create(r.x, r.y, r.z - radius)
  }
  const angles = Array.from({ length: 1024 }, (_, i) => 2 * Math.PI * i / 1024)
  const referenceOrbits: LunarReferenceOrbits = {
    circular: angles.map(angle => positionAt(angle, true)),
    transfer: angles.map(angle => positionAt(angle, false)),
  }
  const retrograde = Q.fromVectors(V.create(0, 0, 1), V.scale(q, -1))
  function attitudeAt(position: Vec3, timeToPdi: number, sinceCutoff: number, lead = 0) {
    const up = moonRadialUp(position)
    const angle = Math.atan2(V.dot(up, q), V.dot(up, p))
    const align = clamp(1 - timeToPdi / orbit.alignBeforeS, 0, 1)
    const glide = (circular ? clamp(sinceCutoff / orbit.alignBeforeS, 0, 1) : 1) * (1 - align)
    // A quarter turn about p × q takes the retrograde top (+Z) from −q to radial up.
    const rotation = angle + lead + Math.PI / 2 * glide ** 2 * (3 - 2 * glide)
    const base = Q.slerp(retrograde, descent.entry.attitude, align)
    return Q.multiply(Q.fromAxisAngle(axis, rotation), base)
  }

  const { deorbitAtS, approachDurationS } = orbit
  // Centre the finite burn at apolune, including the main engine's rise time.
  const midpoint = burnDuration / 2 + mainEngine.lagS
  const pdiAtS = circular ? deorbitAtS + midpoint + Math.PI / n : approachDurationS
  const mean = -n * approachDurationS
  let E = mean
  for (let i = 0; i < 4; i++) E -= (E - e * Math.sin(E) - mean) / (1 - e * Math.cos(E))
  const angle = circular ? -Math.PI - circularSpeed / ra * (deorbitAtS + midpoint) : E
  const position = positionAt(angle, circular)
  const velocity = circular ? inPlane(-circularSpeed * Math.sin(angle), circularSpeed * Math.cos(angle))
    : V.scale(inPlane(-a * Math.sin(E), b * Math.cos(E)), n / (1 - e * Math.cos(E)))
  return {
    descent, referenceOrbits, attitudeAt, pdiAtS,
    entry: { position, velocity, attitude: attitudeAt(position, pdiAtS, 0), thrustN: 0 },
  }
}
