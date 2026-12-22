import { MARS_BODY } from '@/core/bodies'
import { marsAtmosphereAt, marsWindAt } from '@/core/mars/marsAtmosphere'
import { marsChuteCd, TIANWEN1_SPEC as spec } from '@/core/mars/tianwen1Spec'
import type { MarsManualGateState, MarsPredictedProfilePoint, MarsSimConfig } from '@/core/mars/types'
import { clamp, DEG, smoothstep } from '@/core/math'
import { marsJettisonHeatshield, MARS_BACKSHELL_ALTITUDE_M } from './marsChuteSequencer'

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
  // 低速段保留较窄的航向走廊，减小展翼后无法再修正的横向偏差。
  return 0.25 + 1.1 * clamp(speed / 4750, 0, 1)
}

/** 机载三自由度预报。推进切向速度、垂速和相对目标方位角，保留曲率与西向入射自转项。 */
function predict(nav: MarsEntryNavigation, config: MarsSimConfig, bankDeg: number, record: boolean) {
  const profile: MarsPredictedProfilePoint[] = []
  const entryMassKg = spec.entryMassKg - spec.propellantKg + config.initialPropellantKg
  const radius = MARS_BODY.equatorialRadius
  const normalLD = spec.hypersonicLD * Math.cos(bankDeg * DEG)
  const lateralLD = spec.hypersonicLD * Math.sin(Math.abs(bankDeg) * DEG)
  const coriolis = -2 * MARS_BODY.rotationRate * 0.91
  const dt = 2
  let h = nav.altitudeAglM, w = nav.verticalSpeedMps, remainingM = nav.remainingM
  let crossrangeM = 0, heading = nav.headingErrorDeg * DEG, sign = Math.sign(bankDeg)
  let u = Math.sqrt(Math.max(0, nav.airSpeedMps ** 2 - w ** 2))
  for (let i = 0; i < 240; i++) {
    const speed = Math.sqrt(u * u + w * w)
    if (record) profile.push({ t: nav.t + i * dt, speedMps: speed, altitudeM: h, remainingM })
    const sound = marsAtmosphereAt(h).speedOfSound
    const mach = speed / sound
    if (h <= 0 || mach <= spec.chute.deployMach) break
    // 与动力学共用分层大气。以中点高度修正密度和风速，二阶外推速度和航程。
    const mid = h + w * dt / 2
    const rho = marsAtmosphereAt(mid, config.densityScale).density
    const alongWind = -marsWindAt(mid, config.windSpeedMps, config.windDirDeg).x
    const liftFraction = smoothstep(2.77, 2.85, mach)
    const cd = spec.deployedCd + (spec.hypersonicCd - spec.deployedCd) * liftFraction + spec.supersonicCdRise * (1 - smoothstep(4, 7, mach))
    const d = 0.5 * rho * spec.referenceAreaM2 * cd * speed / entryMassKg
    const dragRate = d / (1 + d * dt)
    const liftRate = dragRate * normalLD * liftFraction
    const r = radius + mid
    const curvature = u / r + coriolis
    const ax = -dragRate * u - (liftRate + curvature) * w
    const az = -dragRate * w + (liftRate + curvature) * u - MARS_BODY.mu / (r * r)
    // 最后一格按速度穿越开伞面插值，避免 2 s 网格给割线残差引入数百米跳变。
    const closing = -(ax * u + az * w) / speed
    const step = closing > 0 ? Math.min(dt, (speed - spec.chute.deployMach * sound) / closing) : dt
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
  // 用稳态伞阻力近似预报至抛背罩。重力分两半步，步内按二次阻力解析衰减空速。
  let dv = 0, elapsed = 0
  for (let i = 0; h > MARS_BACKSHELL_ALTITUDE_M && i < 240; i++) {
    const { density, speedOfSound } = marsAtmosphereAt(h, config.densityScale)
    const shield = !marsJettisonHeatshield(elapsed, dv)
    const mass = entryMassKg - (shield ? 0 : spec.heatshieldMassKg)
    const cd = marsChuteCd(Math.hypot(u, w) / speedOfSound)
    const area = spec.referenceAreaM2 * (shield ? spec.deployedCd : 1) + spec.chute.areaM2 * cd
    const step = Math.min(dt, (h - MARS_BACKSHELL_ALTITUDE_M) / Math.max(1, -w))
    const gravityStep = MARS_BODY.mu * step / (radius + h) ** 2
    const speed = Math.hypot(u, w - gravityStep / 2)
    const d = 0.5 * density * area * speed / mass
    const decay = d * step / (1 + d * step)
    const dw = -(w - gravityStep / 2) * decay - gravityStep
    remainingM -= (u * (1 - decay / 2) - marsWindAt(h, config.windSpeedMps, config.windDirDeg).x) * step
    u *= 1 - decay
    h += (w + dw / 2) * step
    w += dw
    dv += speed * decay
    elapsed += step
  }
  return { profile, residual: -remainingM }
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
