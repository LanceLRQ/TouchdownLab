import { MARS_BODY } from '@/core/bodies'
import { TIANWEN1_SPEC as spec } from '@/core/mars/tianwen1Spec'
import type { MarsLanderState } from '@/core/mars/types'
import { clamp, DEG, Q, V } from '@/core/math'
import type { Vec3 } from '@/types'

/** 沿最短弧滚转，以剩余制动距离限速。正倾侧绕舱体 -Z 轴。 */
export function stepMarsEntryRcs(state: { bankDeg: number; bankRateDegS: number }, bankCmdDeg: number, dt: number) {
  const error = (bankCmdDeg - state.bankDeg + 540) % 360 - 180
  const limit = spec.maxRollAccelDegS2
  const rate = Math.sign(error) * Math.min(spec.maxRollRateDegS, Math.sqrt(2 * limit * Math.abs(error)), 5 * Math.abs(error))
  const delta = clamp(rate - state.bankRateDegS, -limit * dt, limit * dt)
  const bankRateDegS = state.bankRateDegS + delta
  const angle = state.bankDeg + (state.bankRateDegS + bankRateDegS) * dt / 2
  const rcsTorqueBody = V.create(0, 0, -spec.inertiaKgM2.z * DEG * delta / dt)
  return { bankDeg: (angle + 540) % 360 - 180, bankRateDegS, rcsTorqueBody }
}

interface MarsDescentReference {
  altitudeM: number
  target: Vec3
  mode: 'APPROACH' | 'RECOVER' | 'HOVER' | 'TRANSLATE' | 'FINAL'
  yawRad?: number
  avoidanceVelocityEnu?: Vec3
}

const UP = V.create(0, 0, 1)

/** 高度、平移外环分配推力矢量，角速度内环输出体系 RCS 力矩 (N·m)。 */
export function marsPoweredControl(state: MarsLanderState, input: MarsDescentReference) {
  const { positionEnu: p, velocityEnu: v, attitudeEnu, omegaBody } = state
  if (state.touchdown || state.propellantKg <= 0) {
    return { thrustN: 0, rcsTorqueBody: V.zero(), attitudeCmd: attitudeEnu }
  }
  const { mode, altitudeM, target, avoidanceVelocityEnu } = input
  const final = mode === 'FINAL'
  const mass = spec.dryMassKg + state.propellantKg
  // 先按制动距离减速，在悬停点用线性速度环收敛；末段维持 1.5 m/s 直至触地。
  const height = altitudeM - (mode === 'RECOVER' ? 800 : mode === 'TRANSLATE' ? 30 : 100)
  const cruise = mode === 'APPROACH' ? 68 : mode === 'HOVER' ? 9.5 : 6
  const brake = Math.sqrt(2 * 2.2 * Math.max(0, height))
  const descent = final ? 1.5 : Math.max(-2, Math.min(cruise, brake, 1.15 * height))
  const feedForward = final || descent === cruise || descent === -2 ? 0
    : descent === brake && brake > 0 ? -2.2 * v.z / brake : -1.15 * v.z
  const vertical = clamp(MARS_BODY.surfaceGravityApprox + feedForward - 1.6 * (descent + v.z),
    spec.mainEngine.minN / mass, spec.mainEngine.maxN / mass)

  const offset = V.create(target.x - p.x, target.y - p.y)
  const speedLimit = Math.min(16, Math.sqrt(2.4 * V.length(offset)))
  const desired = avoidanceVelocityEnu ?? V.clampMagnitude(V.scale(offset, 0.32), speedLimit)
  const tiltLimit = (avoidanceVelocityEnu ? 34 : final ? 5 : 24) * DEG
  const lateral = V.clampMagnitude(V.create(desired.x - v.x, desired.y - v.y), vertical * Math.tan(tiltLimit))
  const acceleration = V.create(lateral.x, lateral.y, vertical)
  const attitudeCmd = Q.multiply(Q.fromVectors(UP, acceleration), Q.fromAxisAngle(UP, input.yawRad ?? 0))
  const thrustN = Math.min(spec.mainEngine.maxN, mass * V.length(acceleration))

  const error = Q.error(attitudeCmd, attitudeEnu)
  const pd = V.sub(V.scale(error, 2 * 18), V.scale(omegaBody, 7))
  const rcsTorqueBody = V.clampMagnitude(V.mulComponents(spec.inertiaKgM2, pd), 1250)
  return { thrustN, rcsTorqueBody, attitudeCmd }
}
