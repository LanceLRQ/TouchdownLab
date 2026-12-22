import type { MarsRenderFrame } from '@/core/mars'

/** 独立于仿真器的渲染测试帧。默认大底朝下，尚未弹伞。 */
export function marsFrame(overrides: Partial<MarsRenderFrame> = {}): MarsRenderFrame {
  const zero = { x: 0, y: 0, z: 0 }, identity = { w: 1, ...zero }
  const positionEnu = overrides.positionEnu ?? { ...zero, z: 125000 }
  return {
    profile: 'TW1_FULL_EDL', phase: 'HYPERSONIC_ENTRY', t: 15, phaseStartedAtS: 15,
    positionEnu, velocityEnu: { ...zero, z: -4750 }, attitudeEnu: identity, omegaBody: zero,
    altitudeM: positionEnu.z, altitudeAglM: positionEnu.z, remainingM: 0, speedMps: 4750,
    verticalSpeedMps: -4750, horizontalSpeedMps: 0, tiltDeg: 0, massKg: 1285, propellantKg: 250,
    thrustN: 0, throttle: 0, rcsTorqueBody: zero, nozzleClearanceM: positionEnu.z - .8,
    legStrokes: [0, 0, 0, 0], legPlasticM: [0, 0, 0, 0], legDeployRatio: 0,
    heatFluxWpm2: 0, wallTempK: 230, heatLoadJpm2: 0, charProgress: 0, blackout: false, plasmaActive: false,
    navigationMode: 'INS', navPositionErrorM: zero, navVelocityErrorMps: zero, entryRcsUsedKg: 0,
    chuteSwingRateRadS: 0, chuteDeltaVMps: 0,
    airflowDirectionEnu: { ...zero, z: -1 }, windEnu: zero, dustOpacity: .25,
    gLoad: 0, airSpeedMps: 4750, mach: 22, dynamicPressurePa: 0, aoaDeg: 0,
    bankDeg: 0, bankCmdDeg: 0, bankRateDegS: 0, trimWingDeploy: 0, chuteInflation: 0,
    openingLoadN: 0, chuteAttached: false, chuteSwingRad: 0, mortarCapEjected: false,
    heatshieldAttached: true, backshellAttached: true, recoveringApproach: false, scanProgress: 0,
    manualGates: { enabled: false, bankBiasDeg: 0, bankReversed: false, avoidanceDir: 'AUTO',
      machOk: false, qOk: false, aoaOk: false, backshellWarning: false },
    manualSite: { enabled: false, status: 'IDLE', showAiHint: false, peekedAi: false },
    rover: { phase: 'STOWED', phaseStartedAtS: 0, positionEnu: { ...positionEnu, z: positionEnu.z + .65 },
      attitudeEnu: identity, yawRad: 0, wheelSpinRad: 0, rampDeploy: 0, unfold: 0, rolloff: 0,
      tracks: [], throttle: 0, steer: 0, blocked: false, odometerM: 0, selfieReady: false },
    predictedProfile: [], extrema: { peakGLoad: 0, peakAeroG: 0, peakHeatFluxWpm2: 0, peakOpeningLoadN: 0 },
    ...overrides,
  }
}
