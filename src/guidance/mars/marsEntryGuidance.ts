import { MARS_BODY } from '@/core/bodies'
import { TIANWEN1_SPEC as spec } from '@/core/mars/tianwen1Spec'
import type { MarsManualGateState, MarsPredictedProfilePoint, MarsSimConfig } from '@/core/mars/types'
import { clamp, DEG, smoothstep } from '@/core/math'

interface MarsEntryNavigation {
  t: number
  altitudeAglM: number
  airSpeedMps: number
  verticalSpeedMps: number
  headingErrorDeg: number
  remainingM: number
  mach: number
}

export interface MarsEntryMemory {
  bankMagnitudeDeg: number
  sign: number
  lastReversalS: number
  slope: number
}

function headingCorridorDeg(speed: number) {
  return 0.45 + 1.1 * clamp(speed / 4750, 0, 1)
}

/** 机载三自由度预报。推进切向速度、垂速和相对目标方位角，保留曲率与西向入射自转项。 */
function predict(nav: MarsEntryNavigation, config: MarsSimConfig, bankDeg: number, record: boolean) {
  const profile: MarsPredictedProfilePoint[] = []
  const radius = MARS_BODY.equatorialRadius
  const normalLD = spec.hypersonicLD * Math.cos(bankDeg * DEG)
  const lateralLD = spec.hypersonicLD * Math.sin(Math.abs(bankDeg) * DEG)
  const alongWind = -config.windSpeedMps * Math.sin(config.windDirDeg * DEG)
  const coriolis = -2 * MARS_BODY.rotationRate * 0.91
  const dt = 2
  let h = nav.altitudeAglM, w = nav.verticalSpeedMps, remainingM = nav.remainingM
  let crossrangeM = 0, heading = nav.headingErrorDeg * DEG, sign = Math.sign(bankDeg)
  let u = Math.sqrt(Math.max(0, nav.airSpeedMps ** 2 - w ** 2))
  for (let i = 0; i < 240; i++) {
    const speed = Math.sqrt(u * u + w * w)
    if (record) profile.push({ t: nav.t + i * dt, speedMps: speed, altitudeM: h, remainingM })
    const sound = 212 - 0.00056 * (h - 13_000)
    const mach = speed / sound
    if (h <= 0 || mach <= 1.82) break
    // 对数密度三段拟合。以中点高度修正大气，二阶外推速度和航程。
    const mid = h + w * dt / 2
    const rho = config.densityScale * (mid < 34_000 ? 0.0059 * Math.exp((13_000 - mid) / 11_000)
      : mid < 60_000 ? 8.75e-4 * Math.exp((34_000 - mid) / 7780) : 3.1e-5 * Math.exp((60_000 - mid) / 9200))
    const liftFraction = smoothstep(2.77, 2.85, mach)
    const cd = spec.deployedCd + (spec.hypersonicCd - spec.deployedCd) * liftFraction + 0.23 * (1 - smoothstep(4, 7, mach))
    const d = 0.5 * rho * spec.referenceAreaM2 * cd * speed / spec.entryMassKg
    const dragRate = d / (1 + d * dt)
    const liftRate = dragRate * normalLD * liftFraction
    const r = radius + mid
    const curvature = u / r + coriolis
    const ax = -dragRate * u - (liftRate + curvature) * w
    const az = -dragRate * w + (liftRate + curvature) * u - MARS_BODY.mu / (r * r)
    // 最后一格按速度穿越开伞面插值，避免 2 s 网格给割线残差引入数百米跳变。
    const closing = -(ax * u + az * w) / speed
    const step = closing > 0 ? Math.min(dt, (speed - 1.82 * sound) / closing) : dt
    const travel = (u + ax * step / 2 + alongWind) * radius / r * step
    const headingError = heading + Math.atan2(crossrangeM, remainingM)
    if (sign * headingError > headingCorridorDeg(speed) * DEG) sign = -sign
    const yawRate = sign * dragRate * lateralLD * liftFraction * speed / Math.max(1, u) + 2 * MARS_BODY.rotationRate * 0.42
    remainingM -= travel * Math.cos(heading)
    crossrangeM += travel * Math.sin(heading)
    heading += yawRate * step
    h += (w + az * step / 2) * step
    u += ax * step
    w += az * step
    if (step < dt) {
      if (record) profile.push({ t: nav.t + i * dt + step, speedMps: Math.hypot(u, w), altitudeM: h, remainingM })
      break
    }
  }
  // 伞降的水平拖曳衰减距离和风漂移。
  return { profile, residual: u * 15 + alongWind * 140 - remainingM }
}

export function marsBankCommand(nominalDeg: number, gates?: MarsManualGateState) {
  if (!gates?.enabled) return nominalDeg
  return clamp((gates.bankReversed ? -nominalDeg : nominalDeg) + gates.bankBiasDeg, -165, 165)
}

/** 每 0.5 s 调用。割线斜率与反转滞回全部显式传入，供快照精确续算。 */
export function guideMarsEntry(nav: MarsEntryNavigation, config: MarsSimConfig, previous?: MarsEntryMemory, gates?: MarsManualGateState) {
  let { sign = 1, bankMagnitudeDeg = 30, lastReversalS = -Infinity, slope = 0 } = previous ?? {}
  const deployTrimWing = nav.mach <= 2.85
  const corridor = headingCorridorDeg(nav.airSpeedMps)
  const reversalActive = !deployTrimWing && sign * nav.headingErrorDeg > corridor && nav.t - lastReversalS >= 10
  if (reversalActive) {
    sign = -sign
    lastReversalS = nav.t
  }
  let lo = 0, hi = 165, iterations = 0
  let lastResidual = 0, lastBank = bankMagnitudeDeg
  if (deployTrimWing) bankMagnitudeDeg = 0
  while (!deployTrimWing && iterations < 6) {
    const residual = predict(nav, config, sign * bankMagnitudeDeg, false).residual
    if (Math.abs(residual) < 150) break
    if (residual > 0) lo = bankMagnitudeDeg
    else hi = bankMagnitudeDeg
    if (hi - lo < 0.1) break
    if (iterations) slope = (residual - lastResidual) / (bankMagnitudeDeg - lastBank)
    lastBank = bankMagnitudeDeg
    lastResidual = residual
    const trial = bankMagnitudeDeg - residual / slope
    bankMagnitudeDeg = slope < 0 && trial > lo && trial < hi ? trial : (lo + hi) / 2
    iterations++
  }
  // 保留 NPC 的解用于下次热启动，展示曲线按实际人工指令前推。
  const nominalDeg = sign * bankMagnitudeDeg
  const bankCmdDeg = marsBankCommand(nominalDeg, gates)
  const { profile, residual } = predict(nav, config, bankCmdDeg, true)
  return {
    memory: { sign, bankMagnitudeDeg, lastReversalS, slope }, nominalDeg, bankCmdDeg,
    reversalActive, deployTrimWing, predictedProfile: profile, predictedRangeErrorM: residual, iterations,
  }
}
