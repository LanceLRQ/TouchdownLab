import { MOON_BODY } from '@/core/bodies'
import { G0 } from '@/core/constants'
import { LUNAR_ASCENT } from '@/core/lunar/lunarConstants'
import { CHANGE5_SPEC } from '@/core/lunar/lunarVehicles'
import { moonRadialUp, moonSphericalAltitudeM } from '@/core/lunar/moonGeometry'
import type { LunarAscentGuidanceMode, LunarCommand, LunarReferenceOrbits, LunarState } from '@/core/lunar/types'
import { clamp, DEG, interpolateTable, Q, smoothstep, V } from '@/core/math'
import type { Vec3 } from '@/types'

const { mu, equatorialRadius: radius } = MOON_BODY
const { engine, dryMassKg, targetPeriluneM, targetApoluneM } = CHANGE5_SPEC.ascender
const ve = engine.ispS * G0
const rp = radius + targetPeriluneM
const axis = radius + (targetPeriluneM + targetApoluneM) / 2
const targetSpeed = Math.sqrt(mu * (2 / rp - 1 / axis))
const up = V.create(0, 0, 1)
export const NOMINAL_MECO_S = 357.011
// Nominal 760 kg, level pad, no thrust bias. Pitch above the local horizon, sampled every 20 s.
const pitchDeg = [20.814, 19.478, 18.129, 16.760, 15.371, 13.964, 12.540, 11.101,
  9.649, 8.185, 6.712, 5.232, 3.749, 2.269, .806, -.564, -1.5]
const pitchTime = pitchDeg.map((_, i) => LUNAR_ASCENT.insertionS + i * 20)

export function ascentPlan(azimuthDeg: number) {
  const heading = V.create(Math.sin(azimuthDeg * DEG), Math.cos(azimuthDeg * DEG), 0)
  const normal = V.cross(up, heading)
  const e = 1 - rp / axis
  const angles = Array.from({ length: 1024 }, (_, i) => 2 * Math.PI * i / 1024)
  const orbit = (a: number, eccentricity: number) => angles.map(angle => {
    const x = a * Math.sqrt(1 - eccentricity ** 2) * Math.sin(angle)
    return V.create(heading.x * x, heading.y * x, a * (Math.cos(angle) - eccentricity) - radius)
  })
  const ascentTarget = orbit(axis, e)
  const orbiterWait = orbit(radius + CHANGE5_SPEC.orbit.altitudeM, 0)
  const referenceOrbits: LunarReferenceOrbits = { ascentTarget, orbiterWait, transfer: ascentTarget, circular: orbiterWait }
  return { heading, normal, referenceOrbits }
}

type Navigation = Pick<LunarState, 'position' | 'velocity' | 't' | 'phase' | 'thrustN' | 'propellantKg'>

export function ascentCutoff(nav: Navigation, mode: LunarAscentGuidanceMode): boolean {
  if (mode === 'OPEN_LOOP_PITCH') return nav.t >= NOMINAL_MECO_S
  const r = radius + moonSphericalAltitudeM(nav.position)
  return V.lengthSq(nav.velocity) >= mu * (2 / r - 1 / axis)
}

/** Solve the linear tangent law in the moving radial/tangential frame.
 * Iterate on velocity-to-go and the zeroth/first moments of thrust for
 * radial and out-of-plane constraints. No knowledge of injected engine bias.
 */
function explicitInsertion(nav: Navigation, radial: Vec3, tangent: Vec3, normal: Vec3) {
  const aT = nav.thrustN / (dryMassKg + nav.propellantKg)
  const tau = ve / aT
  const vt = V.dot(nav.velocity, tangent)
  const vr = V.dot(nav.velocity, radial)
  const h = moonSphericalAltitudeM(nav.position)
  const vn = V.dot(nav.velocity, normal)
  const offset = V.dot(nav.position, normal)
  let time = Math.max(.01, tau * (1 - Math.exp((vt - targetSpeed) / ve)))
  let a = 0, b = 0, c = 0, d = 0
  for (let pass = 0; pass < 6; pass++) {
    let r = radius + h, u = vr, v = vt, z = offset, w = vn
    let m0 = 0, m1 = 0, m2 = 0
    const dt = time / 24
    for (let i = 0; i < 24; i++) {
      const s = (i + .5) / 24
      const y = a + b * s, n = c + d * s
      const dv = dt * aT / (1 - s * time / tau) / Math.sqrt(1 + y * y + n * n)
      const g = mu / (r * r)
      const du = y * dv + dt * ((v + dv / 2) ** 2 / r - g)
      const dw = n * dv - dt * g * z / r
      v += dv - dt * (u + du / 2) * (v + dv / 2) / r
      r += (u + du / 2) * dt
      z += (w + dw / 2) * dt
      u += du
      w += dw
      m0 += dv
      m1 += dv * s
      m2 += dv * s * s
    }
    // ∫dv·(A+B s) corrects velocity, ∫(1-s)dv·(A+B s) corrects position/time.
    const det = m0 * m2 - m1 * m1
    const radialMoment = -u - (rp - r) / time
    const normalMoment = -w + z / time
    a += (-u * m2 - radialMoment * m1) / det
    b += (radialMoment * m0 + u * m1) / det
    c += (-w * m2 - normalMoment * m1) / det
    d += (normalMoment * m0 + w * m1) / det
    time = clamp(time + (targetSpeed - v) * (1 - time / tau) / aT, .01, .9 * tau)
    if (time < 4) break
  }
  return { time, direction: V.add(tangent, V.add(V.scale(radial, a), V.scale(normal, c))) }
}

export function guideLunarAscent(nav: Navigation, normal: Vec3, mode: LunarAscentGuidanceMode,
  previous: LunarCommand): LunarCommand & { tGoS?: number } {
  if (nav.phase === 'ASCENT_PREFLIGHT' || nav.phase === 'ASCENT_COAST') {
    return { attitude: previous.attitude, thrustN: 0, cutoff: true }
  }
  const radial = moonRadialUp(nav.position)
  const tangent = V.normalize(V.cross(normal, radial))
  let direction = radial
  let tGoS: number | undefined
  if (nav.phase === 'ASCENT_PITCH_TURN') {
    const angle = 68 * DEG * smoothstep(LUNAR_ASCENT.turnS, LUNAR_ASCENT.insertionS, nav.t)
    direction = V.add(V.scale(radial, Math.cos(angle)), V.scale(tangent, Math.sin(angle)))
  } else if (nav.phase === 'ASCENT_ORBIT_INSERT') {
    if (mode === 'OPEN_LOOP_PITCH') {
      const pitch = DEG * interpolateTable(pitchTime, pitchDeg, nav.t)
      direction = V.add(tangent, V.scale(radial, Math.tan(pitch)))
      tGoS = Math.max(0, NOMINAL_MECO_S - nav.t)
    } else {
      const solution = explicitInsertion(nav, radial, tangent, normal)
      tGoS = solution.time
      // Freeze steering over the last few attitude time constants. Energy cutoff stays live.
      if (tGoS < 4) return { ...previous, tGoS }
      direction = solution.direction
    }
  }
  return { attitude: Q.fromVectors(up, direction), thrustN: engine.thrustN, cutoff: false, tGoS }
}
