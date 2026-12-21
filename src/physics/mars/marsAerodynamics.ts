import { clamp, lerp, smoothstep } from '@/core/math'
import { TIANWEN1_SPEC as spec } from '@/core/mars/tianwen1Spec'
import { wallRadiationTemperature } from '../heating'

/** 70° 球锥的低超声速阻力隆起，配平翼展开使压心回中。 */
export function marsAeroCoefficients(mach: number, trimWingDeploy: number) {
  const deployed = smoothstep(0, 1, trimWingDeploy)
  const base = lerp(spec.hypersonicCd, spec.deployedCd, deployed)
  const cd = lerp(1.04, base + 0.23 * (1 - smoothstep(4, 7, mach)), smoothstep(0.55, 1.8, mach))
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
  const blackout = convectiveWpm2 > 120_000 && altitudeAglM >= 32_000 && altitudeAglM <= 88_000 && airSpeedMps > 2600
  return { convectiveWpm2, radiativeWpm2, heatFluxWpm2, wallTempK, blackout }
}

export function integrateMarsHeating(heatLoadJpm2: number, heatFluxWpm2: number, nextFluxWpm2: number, dt: number) {
  heatLoadJpm2 += (heatFluxWpm2 + nextFluxWpm2) * dt / 2
  return { heatLoadJpm2, charProgress: clamp(heatLoadJpm2 / spec.maxHeatLoadJpm2, 0, 1) }
}
