import { MARS_BODY } from '@/core/bodies'
import { LANDER_BANKS, LANDER_OUTPUTS, marsRcsOutput, SHELL_PORTS } from '@/core/mars/tianwen1Rcs'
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
  const torque = -spec.inertiaKgM2.z * DEG * delta / dt
  const rcsDuty = SHELL_PORTS.map(port => port.ratedN === 250 ? clamp(torque / (3 * port.torque.z), 0, 1) : 0)
  const output = marsRcsOutput(rcsDuty, SHELL_PORTS)
  return { bankDeg: (angle + 540) % 360 - 180, bankRateDegS, rcsTorqueBody: output.torque, rcsDuty, totalN: output.totalN }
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
  if (state.engineCutoffS !== undefined || state.propellantKg <= 0) {
    return { thrustN: 0, rcsTorqueBody: V.zero(), rcsDuty: [], attitudeCmd: attitudeEnu }
  }
  const { mode, altitudeM, target, avoidanceVelocityEnu } = input
  const final = mode === 'FINAL'
  const mass = spec.dryMassKg + state.propellantKg
  const offset = V.create(target.x - p.x, target.y - p.y)
  const translate = mode === 'TRANSLATE'
  const aligned = V.length(offset) < .5 && Math.hypot(v.x, v.y) < .35
  // 主减速先定推制动，再在可调区间跟踪速度包络。20 m 前完成横移并接入 1.5 m/s 缓降。
  const height = altitudeM - (mode === 'RECOVER' ? 800 : translate ? 20 : 100)
  const cruise = mode === 'APPROACH' ? 18.1 : mode === 'HOVER' ? 9.5 : 4.5
  const endSpeed = translate && aligned ? 1.5 : 0
  const braking = mode === 'HOVER' ? 2.2 : 1.65
  const brake = Math.sqrt(2 * braking * Math.max(0, height) + endSpeed ** 2)
  const descent = final ? 1.5 : clamp(Math.min(brake, endSpeed + 1.15 * height), -2, cruise)
  const feedForward = final || descent === cruise || descent === -2 ? 0
    : descent === brake && brake > 0 ? -braking * v.z / brake : -1.15 * v.z
  const vertical = clamp(MARS_BODY.surfaceGravityApprox + feedForward - 1.6 * (descent + v.z),
    spec.mainEngine.minN / mass, spec.mainEngine.maxN / mass)

  // 精避障后主机保持竖直，水平力分给八台 250 N 平移推力器。
  const level = translate || final
  const speedLimit = Math.min(16, Math.sqrt((level ? .85 : 2.4) * V.length(offset)))
  const desired = avoidanceVelocityEnu ?? V.clampMagnitude(V.scale(offset, .32), speedLimit)
  const maxLateral = level ? 500 / mass : vertical * Math.tan((avoidanceVelocityEnu ? 34 : 24) * DEG)
  const lateral = V.clampMagnitude(V.create(desired.x - v.x, desired.y - v.y), maxLateral)
  const acceleration = level ? V.create(0, 0, vertical) : V.create(lateral.x, lateral.y, vertical)
  const attitudeCmd = Q.multiply(Q.fromVectors(UP, acceleration), Q.fromAxisAngle(UP, input.yawRad ?? 0))
  const { throttleMaxN, maxN } = spec.mainEngine
  const request = mass * V.length(acceleration)
  const thrustN = request > (maxN + throttleMaxN) / 2 ? maxN : Math.min(throttleMaxN, request)

  const error = Q.error(attitudeCmd, attitudeEnu)
  const pd = V.sub(V.scale(error, 2 * 18), V.scale(omegaBody, 7))
  const moment = V.mulComponents(spec.inertiaKgM2, pd)
  const force = level ? Q.rotateInverse(attitudeEnu, V.scale(lateral, mass)) : V.zero()
  const rcsDuty: number[] = []
  for (let i = 0; i < LANDER_BANKS.length; i++) {
    const bank = LANDER_BANKS[i], { force: f, torque: m } = LANDER_OUTPUTS[i]
    const linear = V.lengthSq(f) > 1
    // 同轴精调与大推力互斥，避免小修正点亮整组喷口。
    const trim = Math.abs(moment.z) <= 75
    const fraction = linear ? V.dot(force, f) / V.lengthSq(f)
      : Math.abs(m.z) > 1 && trim !== (bank[0].ratedN === 25) ? 0 : V.dot(moment, m) / V.lengthSq(m)
    const duty = fraction < 1e-12 ? 0 : Math.min(fraction, 1)
    for (let j = 0; j < bank.length; j++) rcsDuty.push(duty)
  }
  const { torque: rcsTorqueBody } = marsRcsOutput(rcsDuty)
  return { thrustN, rcsTorqueBody, rcsDuty, attitudeCmd }
}
