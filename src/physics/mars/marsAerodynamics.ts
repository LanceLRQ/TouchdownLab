import { clamp, lerp, smoothstep, V } from '@/core/math'
import { marsChuteBreathing, marsChuteCd, TIANWEN1_SPEC as spec } from '@/core/mars/tianwen1Spec'
import type { Vec3 } from '@/types'
import { wallRadiationTemperature } from '../heating'

/** 70° 球锥的低超声速阻力隆起，配平翼展开使压心回中。 */
export function marsAeroCoefficients(mach: number, trimWingDeploy: number) {
  const deployed = smoothstep(0, 1, trimWingDeploy)
  const base = lerp(spec.hypersonicCd, spec.deployedCd, deployed)
  const cd = lerp(1.04, base + spec.supersonicCdRise * (1 - smoothstep(4, 7, mach)), smoothstep(0.55, 1.8, mach))
  return { cd, ld: spec.hypersonicLD * (1 - deployed), aoaDeg: lerp(spec.trimAoaDeg, 0, deployed) }
}

export function marsHeating(density: number, airSpeedMps: number, altitudeAglM: number) {
  const convectiveWpm2 = 1.9027e-4 * Math.sqrt(density / spec.noseRadiusM) * airSpeedMps ** 3
  // CO₂ 带辐射的等效灰气体近似。有效热容、解离温度上限和吸收系数均为仿真标定值。
  const shockTempK = Math.min(3800, airSpeedMps ** 2 / (2 * 2725))
  const emissivity = -Math.expm1(-225 * density * spec.noseRadiusM)
  const radiativeWpm2 = emissivity * 5.670374419e-8 * shockTempK ** 4
  const heatFluxWpm2 = convectiveWpm2 + radiativeWpm2
  const wallTempK = Math.max(228, wallRadiationTemperature(heatFluxWpm2))
  const plasmaActive = convectiveWpm2 > 120_000 && altitudeAglM >= 32_000 && altitudeAglM <= 88_000 && airSpeedMps > 2600
  // 受热发光不能推断中继链路失锁。未模拟电子密度和链路余量时保持实飞通信状态。
  return { convectiveWpm2, radiativeWpm2, heatFluxWpm2, wallTempK, plasmaActive, blackout: false }
}

/** 盘缝带伞拉直后充气，首峰后投影面积阻尼振荡。瞬时受力随当地动压和马赫数变化。 */
export function marsChute(elapsedS: number, mach: number, qPa: number) {
  const { chute } = spec
  const inflation = smoothstep(chute.lengthM / chute.mortarSpeedMps, chute.inflationS, elapsedS)
  const cd = marsChuteCd(mach)
  const breathing = marsChuteBreathing(elapsedS, inflation)
  const cdAreaM2 = chute.areaM2 * cd * inflation * (1 + (chute.openingLoadFactor - 1) * breathing)
  return { inflation, cdAreaM2, openingLoadN: qPa * cdAreaM2 }
}

/** 纵向单摆近似。伞绳张力决定固有频率，以来流在伞盘上的横向投影估计偏载力矩。 */
export function stepMarsChuteSwing(angle: number, rate: number, tensionPerKg: number,
  airflow: Vec3, up: Vec3, right: Vec3 | undefined, dt: number) {
  const { riserM, diameterM } = spec.chute
  const transverse = right ? V.dot(V.cross(airflow, up), right) : 0
  const omega2 = tensionPerKg / riserM
  const acceleration = omega2 * (transverse * diameterM / (2 * riserM) - Math.sin(angle)) - 0.5 * Math.sqrt(omega2) * rate
  const chuteSwingRateRadS = rate + acceleration * dt
  return { chuteSwingRad: angle + chuteSwingRateRadS * dt, chuteSwingRateRadS }
}

export function integrateMarsHeating(heatLoadJpm2: number, heatFluxWpm2: number, nextFluxWpm2: number, dt: number) {
  heatLoadJpm2 += (heatFluxWpm2 + nextFluxWpm2) * dt / 2
  return { heatLoadJpm2, charProgress: clamp(heatLoadJpm2 / spec.maxHeatLoadJpm2, 0, 1) }
}
