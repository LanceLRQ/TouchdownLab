import { G0 } from '@/core/constants'
import { rk4Step } from '@/core/integrator'
import { TIANWEN1_SPEC as spec } from '@/core/mars/tianwen1Spec'
import type { MarsLanderState, MarsOutcome } from '@/core/mars/types'
import { clamp, Q, RAD, smoothstep, V } from '@/core/math'
import type { TerrainField } from '@/core/terrain'
import type { VehicleState } from '@/types'
import { marsGravity } from './marsEntryDynamics'

const { chute, mainEngine, inertiaKgM2: inertia } = spec

export function marsChuteFailure(mach: number, qPa: number, aoaDeg: number) {
  if (mach > chute.maxMach || qPa > chute.maxQPa) return 'CHUTE_SHRED'
  if (Math.abs(aoaDeg) > chute.maxAoaDeg) return 'LINE_TANGLE'
}

/** DGB 抽直后充气，开伞冲击仅在伞裙扩张阶段叠加。 */
export function marsChute(elapsedS: number, mach: number, qPa: number) {
  const inflation = smoothstep(chute.lengthM / chute.mortarSpeedMps, chute.inflationS, elapsedS)
  const cd = chute.cd + 0.065 * smoothstep(0.5, 1, mach) - 0.12 * smoothstep(1, 1.9, mach)
  const opening = 1 + (chute.openingLoadFactor - 1) * 4 * inflation * (1 - inflation)
  const cdAreaM2 = chute.areaM2 * cd * inflation * opening
  return { inflation, cdAreaM2, openingLoadN: qPa * cdAreaM2 }
}

const UP = V.create(0, 0, 1)
const NOZZLE = V.create(0, 0, -0.8)
const feet = Array.from({ length: spec.legCount }, (_, i) => {
  const angle = (i + 0.5) * Math.PI / 2
  return V.create(spec.footpadRadiusM * Math.cos(angle), spec.footpadRadiusM * Math.sin(angle), -spec.legHeightM)
})

/** 四个独立等效连杆。超过屈服点后塑性缩短保留，卸载仅恢复弹性行程。 */
function legContact({ r, v, q, w }: VehicleState, terrain: TerrainField, plastic: number[]) {
  let gap = Infinity, force = V.zero(), torque = V.zero()
  const legPlasticM = plastic.slice()
  const legStrokes = feet.map((foot, i) => {
    const arm = Q.rotate(q, foot)
    const penetration = terrain.heightAt(r.x + arm.x, r.y + arm.y) - (r.z + arm.z)
    gap = Math.min(gap, plastic[i] - penetration)
    if (penetration < plastic[i]) return plastic[i]
    const stroke = Math.min(penetration, spec.legStrokeM)
    legPlasticM[i] = Math.max(plastic[i], stroke - 0.065)
    const velocity = V.add(v, Q.rotate(q, V.cross(w, foot)))
    const support = Math.max(0, 52_000 * (stroke - legPlasticM[i]) - 2100 * velocity.z)
    const friction = V.clampMagnitude(V.create(-1400 * velocity.x, -1400 * velocity.y), 0.55 * support)
    const reaction = V.create(friction.x, friction.y, support)
    force = V.add(force, reaction)
    torque = V.add(torque, V.cross(arm, reaction))
    return stroke
  })
  return { gap, force, torqueBody: Q.rotateInverse(q, torque), legStrokes, legPlasticM }
}

/** t 为步末任务时刻。复用六自由度 RK4 的向量槽，平动在乌托邦固连 ENU 中积分。 */
export function stepMarsLander(state: MarsLanderState, command: Pick<MarsLanderState, 'thrustN' | 'rcsTorqueBody'>,
  terrain: TerrainField, t: number, dt: number, windEnu = V.zero(), density = 0.0205): MarsLanderState {
  const initial: VehicleState = {
    t: t - dt, r: state.positionEnu, v: state.velocityEnu, q: state.attitudeEnu, w: state.omegaBody,
    mProp: state.propellantKg, mRcs: 0, phase: 'LANDING_BURN',
  }
  let touchdown = state.touchdown
  const thrust = command.thrustN > 0 ? clamp(command.thrustN, mainEngine.minN, mainEngine.maxN) : 0
  const rcs = command.rcsTorqueBody
  // 姿控同用双组元推进剂，等效力臂取 1.1 m。
  const flow = (thrust + (Math.abs(rcs.x) + Math.abs(rcs.y) + Math.abs(rcs.z)) / 1.1) / (G0 * mainEngine.ispS)
  const duty = touchdown ? 0 : flow > 0 ? Math.min(1, state.propellantKg / (dt * flow)) : 1
  const thrustN = thrust * duty, rcsTorqueBody = V.scale(rcs, duty)
  function advance(start: VehicleState, interval: number, grounded: boolean) {
    return rk4Step(start, interval, s => {
      const { r, v, q, w } = s
      const contact = grounded && legContact(s, terrain, state.legPlasticM)
      const force = contact ? contact.force : Q.rotate(q, V.scale(UP, thrustN))
      const air = V.sub(v, windEnu)
      const drag = V.scale(air, -0.5 * density * 3.5 * V.length(air))
      const dv = V.add(marsGravity(r, v), V.scale(V.add(force, drag), 1 / (spec.dryMassKg + s.mProp)))
      const torque = contact ? contact.torqueBody : rcsTorqueBody
      const dw = V.divComponents(V.sub(torque, V.cross(w, V.mulComponents(inertia, w))), inertia)
      return { dr: v, dv, dq: Q.derivative(q, w), dw, dmProp: grounded ? 0 : -flow * duty, dmRcs: 0 }
    })
  }

  let next = advance(initial, dt, !!touchdown)
  if (!touchdown && state.nozzleClearanceM < 6) {
    const gap = legContact(next, terrain, state.legPlasticM).gap
    if (gap <= 0) {
      // 用步首、步末最小足垫间隙定位首触地，余下子步立即断推并计入缓冲力。
      const before = legContact(initial, terrain, state.legPlasticM).gap
      const elapsed = before <= 0 ? 0 : dt * before / (before - gap)
      const impact = advance(initial, elapsed, false)
      touchdown = { t: impact.t, verticalSpeedMps: Math.max(0, -impact.v.z),
        horizontalSpeedMps: Math.hypot(impact.v.x, impact.v.y), tiltDeg: V.angleBetween(UP, Q.rotate(impact.q, UP)) * RAD }
      next = advance(impact, dt - elapsed, true)
    }
  }
  const legs = touchdown ? legContact(next, terrain, state.legPlasticM) : state
  const nozzle = V.add(next.r, Q.rotate(next.q, NOZZLE))
  const propellantKg = !touchdown && flow * dt >= state.propellantKg ? 0 : next.mProp
  const cutoff = touchdown || propellantKg === 0
  return {
    positionEnu: next.r, velocityEnu: next.v, attitudeEnu: next.q, omegaBody: next.w, propellantKg,
    legStrokes: legs.legStrokes, legPlasticM: legs.legPlasticM, touchdown,
    nozzleClearanceM: nozzle.z - terrain.heightAt(nozzle.x, nozzle.y),
    thrustN: cutoff ? 0 : thrustN, rcsTorqueBody: cutoff ? V.zero() : rcsTorqueBody,
  }
}

export function marsLandingOutcome(state: MarsLanderState, t: number): MarsOutcome | undefined {
  const impact = state.touchdown
  if (state.nozzleClearanceM <= 0) return 'NOZZLE_STRIKE'
  if (!impact) return state.propellantKg <= 0 ? 'PROPELLANT_EXHAUSTED' : undefined
  if (impact.verticalSpeedMps > 3.8 || impact.horizontalSpeedMps > 1.2 ||
    state.legStrokes.some(stroke => stroke >= spec.legStrokeM)) return 'HARD_LANDING'
  if (impact.tiltDeg > 12 || V.angleBetween(UP, Q.rotate(state.attitudeEnu, UP)) * RAD > 12) return 'TIP_OVER'
  if (t - impact.t >= 1 && V.length(state.velocityEnu) < 0.06 && V.length(state.omegaBody) < 0.04) return 'SAFE_TOUCHDOWN'
}
