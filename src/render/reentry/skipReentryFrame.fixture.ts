import type { SkipReentryRenderFrame } from '@/core/reentry/types'

export function frame(values: Partial<SkipReentryRenderFrame> = {}): SkipReentryRenderFrame {
  const zero = { x: 0, y: 0, z: 0 }
  const identity = { w: 1, ...zero }
  return {
    t: 120, phase: 'INITIAL_CAPTURE', positionEci: zero, velocityEci: zero, attitudeEci: identity,
    positionEnu: { ...zero, z: 60000 }, velocityEnu: { ...zero, x: 9300 }, attitudeEnu: identity,
    airflowDirectionEci: { ...zero, x: 1 }, airflowDirectionEnu: { ...zero, x: 1 },
    bankDeg: 0, bankRateDegS: 0, bankCmdDeg: 0, rcsThrottle: 0, altitudeM: 61050, altitudeAglM: 60000,
    distanceToTargetKm: 0, downrangeKm: 0, latDeg: 42.3, lonDeg: 111.3, speedMps: 9300,
    verticalSpeedMps: -60, airSpeedMps: 9300, dynamicPressurePa: 7200, mach: 29, gLoad: 4,
    heatFluxWpm2: 1500000, wallTemperatureK: 2500, heatLoadJpm2: 2e8, blackout: true, charProgress: .4,
    drogueInflation: 0, mainInflation: 0, coverSeparated: false, deploymentS: 0, orbiter: null, outcome: null,
    predictedProfile: [], nominalProfile: [],
    extrema: { firstDipAltM: 0, skipApogeeAltM: 0, firstPeakG: 0, secondPeakG: 0, peakGLoad: 0,
      peakHeatFluxWpm2: 0, blackoutSegments: [] },
    ...values,
  }
}

export const separation = frame({
  t: 35, phase: 'APPROACH_COAST', altitudeM: 5e6, altitudeAglM: 5e6 - 1050,
  positionEnu: { x: -4991387, y: -7149946, z: -13631055 }, heatFluxWpm2: 0, charProgress: 0,
  airflowDirectionEnu: { x: 0, y: .05, z: Math.sqrt(.9975) }, dynamicPressurePa: 0, blackout: false,
  orbiter: { separated: true, thrustN: 3000, relativePositionEnu: { x: -5.26, y: -7.58, z: -7.68 },
    relativeVelocityEnu: { x: -.26, y: -.38, z: -.38 }, relativeVelocityEci: { x: 0, y: 0, z: 0 },
    relativePositionEci: { x: 0, y: 0, z: 0 } },
})
