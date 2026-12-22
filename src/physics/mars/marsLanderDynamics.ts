import { G0 } from '@/core/constants'
import { marsRcsOutput } from '@/core/mars/tianwen1Rcs'
import { rk4Step } from '@/core/integrator'
import { marsFootpadGeometry, TIANWEN1_SPEC as spec } from '@/core/mars/tianwen1Spec'
import type { MarsLanderState, MarsOutcome } from '@/core/mars/types'
import { clamp, Q, RAD, V } from '@/core/math'
import type { TerrainField } from '@/core/terrain'
import type { VehicleState } from '@/types'
import { marsGravity } from './marsEntryDynamics'

const { chute, mainEngine, inertiaKgM2: inertia } = spec

export function marsChuteFailure(mach: number, qPa: number, aoaDeg: number) {
  if (mach > chute.maxMach || qPa > chute.maxQPa) return 'CHUTE_SHRED'
  if (Math.abs(aoaDeg) > chute.maxAoaDeg) return 'LINE_TANGLE'
}

const UP = V.create(0, 0, 1)
const NOZZLE = V.create(0, 0, -0.8)
const radials = Array.from({ length: spec.legCount }, (_, i) => {
  const angle = (i + 0.5) * Math.PI / 2
  return V.create(Math.cos(angle), Math.sin(angle))
})

/** 四个独立等效连杆。超过屈服点后塑性缩短保留，卸载仅恢复弹性行程。 */
function legContact({ r, v, q, w }: VehicleState, terrain: TerrainField, { legPlasticM: plastic, legDeployRatio }: MarsLanderState) {
  let gap = Infinity, count = 0, force = V.zero(), torque = V.zero()
  const legPlasticM = plastic.slice()
  const { radiusM, heightM } = marsFootpadGeometry(legDeployRatio)
  const legStrokes = radials.map((radial, i) => {
    const foot = V.create(radial.x * radiusM, radial.y * radiusM, -heightM)
    const arm = Q.rotate(q, foot)
    const penetration = terrain.heightAt(r.x + arm.x, r.y + arm.y) - (r.z + arm.z)
    gap = Math.min(gap, plastic[i] - penetration)
    if (legDeployRatio < 1 || penetration < plastic[i]) return plastic[i]
    count++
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
  return { gap, count, force, torqueBody: Q.rotateInverse(q, torque), legStrokes, legPlasticM }
}

/** t 为步末任务时刻。复用六自由度 RK4 的向量槽，平动在乌托邦固连 ENU 中积分。 */
export function stepMarsLander(state: MarsLanderState, command: Pick<MarsLanderState, 'thrustN' | 'rcsTorqueBody' | 'rcsDuty'>,
  terrain: TerrainField, t: number, dt: number, windEnu = V.zero(), density = 0.0205): MarsLanderState {
  const initial: VehicleState = {
    t: t - dt, r: state.positionEnu, v: state.velocityEnu, q: state.attitudeEnu, w: state.omegaBody,
    mProp: state.propellantKg, mRcs: 0, phase: 'LANDING_BURN',
  }
  let touchdown = state.touchdown
  const thrust = command.thrustN > 0 ? clamp(command.thrustN, mainEngine.minN, mainEngine.maxN) : 0
  const jets = command.rcsDuty ? marsRcsOutput(command.rcsDuty) : undefined
  const rcs = jets?.torque ?? command.rcsTorqueBody
  const flow = (thrust + (jets?.totalN ?? V.length(rcs) / 1.1)) / (G0 * mainEngine.ispS)
  const duty = state.engineCutoffS !== undefined ? 0 : flow > 0 ? Math.min(1, state.propellantKg / (dt * flow)) : 1
  const thrustN = thrust * duty, rcsTorqueBody = V.scale(rcs, duty)
  const thrustBody = V.add(V.scale(UP, thrustN), V.scale(jets?.force ?? V.zero(), duty))
  function advance(start: VehicleState, interval: number, grounded: boolean) {
    return rk4Step(start, interval, s => {
      const { r, v, q, w } = s
      const contact = grounded ? legContact(s, terrain, state) : undefined
      const force = V.add(contact?.force ?? V.zero(), Q.rotate(q, thrustBody))
      const air = V.sub(v, windEnu)
      const drag = V.scale(air, -0.5 * density * 3.5 * V.length(air))
      const dv = V.add(marsGravity(r, v), V.scale(V.add(force, drag), 1 / (spec.dryMassKg + s.mProp)))
      const torque = V.add(contact?.torqueBody ?? V.zero(), rcsTorqueBody)
      const dw = V.divComponents(V.sub(torque, V.cross(w, V.mulComponents(inertia, w))), inertia)
      return { dr: v, dv, dq: Q.derivative(q, w), dw, dmProp: -flow * duty, dmRcs: 0 }
    })
  }

  let next = advance(initial, dt, !!touchdown)
  if (!touchdown && state.nozzleClearanceM < 6) {
    const gap = legContact(next, terrain, state).gap
    if (gap <= 0) {
      // 用步首、步末最小足垫间隙定位首触地，余下子步计入缓冲力，独立判定关机。
      const before = legContact(initial, terrain, state).gap
      const elapsed = before <= 0 ? 0 : dt * before / (before - gap)
      const impact = advance(initial, elapsed, false)
      touchdown = { t: impact.t, verticalSpeedMps: Math.max(0, -impact.v.z),
        horizontalSpeedMps: Math.hypot(impact.v.x, impact.v.y), tiltDeg: V.angleBetween(UP, Q.rotate(impact.q, UP)) * RAD }
      next = advance(impact, dt - elapsed, true)
    }
  }
  const legs = touchdown ? legContact(next, terrain, state) : undefined
  const contactCount = legs?.count ?? 0, contactForceN = legs?.force.z ?? 0
  // 触火开关、反推加速度与首触计时联合判定。具体阈值未公开，按 10 ms 步长作工程估计。
  const confirmed = touchdown && (contactCount >= 2 || contactForceN / (spec.dryMassKg + next.mProp) >= 6 || t - touchdown.t >= .06 - 1e-9)
  const engineCutoffS = state.engineCutoffS ?? (confirmed ? t : undefined)
  const nozzle = V.add(next.r, Q.rotate(next.q, NOZZLE))
  const propellantKg = duty > 0 && flow * dt >= state.propellantKg ? 0 : next.mProp
  const cutoff = engineCutoffS !== undefined || propellantKg === 0
  return {
    positionEnu: next.r, velocityEnu: next.v, attitudeEnu: next.q, omegaBody: next.w, propellantKg,
    legDeployRatio: state.legDeployRatio,
    legStrokes: legs?.legStrokes ?? state.legStrokes, legPlasticM: legs?.legPlasticM ?? state.legPlasticM, touchdown,
    engineCutoffS, contactCount, contactForceN, rcsDuty: cutoff ? [] : command.rcsDuty,
    engineCutoffThrottle: state.engineCutoffThrottle ?? (confirmed ? thrustN / mainEngine.maxN : undefined),
    nozzleClearanceM: nozzle.z - terrain.heightAt(nozzle.x, nozzle.y),
    thrustN: cutoff ? 0 : thrustN, rcsTorqueBody: cutoff ? V.zero() : rcsTorqueBody,
  }
}

export function marsLandingOutcome(state: MarsLanderState, t: number): MarsOutcome | undefined {
  const impact = state.touchdown
  if (state.nozzleClearanceM <= 0) return 'NOZZLE_STRIKE'
  if (!impact) return state.propellantKg <= 0 ? 'PROPELLANT_EXHAUSTED' : undefined
  if (state.legDeployRatio < 1 || impact.verticalSpeedMps > 3.8 || impact.horizontalSpeedMps > 1.2 ||
    state.legStrokes.some(stroke => stroke >= spec.legStrokeM)) return 'HARD_LANDING'
  if (impact.tiltDeg > 12 || V.angleBetween(UP, Q.rotate(state.attitudeEnu, UP)) * RAD > 12) return 'TIP_OVER'
  if (t - impact.t >= 1 && V.length(state.velocityEnu) < 0.06 && V.length(state.omegaBody) < 0.04) return 'SAFE_TOUCHDOWN'
}
