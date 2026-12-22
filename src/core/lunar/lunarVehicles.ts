import { MOON_BODY } from '@/core/bodies'
import { clamp, DEG, V } from '@/core/math'
import {
  LUNAR_FULL_DESCENT, LUNAR_LANDER, LUNAR_LIDAR, LUNAR_MAIN_ENGINE, LUNAR_ORBIT, LUNAR_RCS, VON_KARMAN_SITE,
} from './lunarConstants'
import type { LunarProfileId, LunarRenderFrame } from './types'

export type LunarVehicleId = 'CHANGE4' | 'CHANGE5'

export const CHANGE4_SPEC = {
  id: 'CHANGE4', profile: 'CE4_ORBITAL_DESCENT', body: MOON_BODY, site: VON_KARMAN_SITE,
  terrainPreset: 'VON_KARMAN_NOMINAL', commMode: 'QUEQIAO_RELAY',
  ...LUNAR_LANDER,
  mainEngine: LUNAR_MAIN_ENGINE, rcs: LUNAR_RCS, lidar: LUNAR_LIDAR,
  orbit: LUNAR_ORBIT, initialSpeedMps: LUNAR_FULL_DESCENT.initialSpeedMps,
  initialPropellantKg: LUNAR_ORBIT.initialPropellantKg, initialAltitudeM: LUNAR_ORBIT.altitudeM,
} as const

const orbit = {
  altitudeM: 200_000, initialPropellantKg: 2000, deorbitAtS: 45, approachDurationS: 240, alignBeforeS: 45,
} as const
const rp = MOON_BODY.equatorialRadius + LUNAR_FULL_DESCENT.initialAltitudeM
const a = (rp + MOON_BODY.equatorialRadius + orbit.altitudeM) / 2

export const CHANGE5_SPEC = {
  id: 'CHANGE5', profile: 'CE5_FULL_MISSION', body: MOON_BODY,
  site: { latitudeDeg: 43.058, longitudeDeg: -51.916 },
  terrainPreset: 'MONS_RUMKER_MARE', commMode: 'DIRECT_DSN',
  rendezvous: {
    orbitAltitudeM: 200_000, farPhasingBurns: 4, farDurationS: 140, holdPointsM: [5000, 1000, 100, 30, 18],
    approachSpeedMps: .15, clawCaptureS: 1, clawAlignS: 10, clawLockS: 10, transferDurationS: 12, transferStrokeMm: 626,
    captureTol: { lateralM: .12, axialMinMps: .05, axialMaxMps: .25, lateralSpeedMps: .05, attitudeRad: 3.5 * DEG },
  },
  ascenderOffsetM: 1.31,
  ascender: {
    dryMassKg: 360, initialPropellantKg: 400,
    engine: { thrustN: 3000, ispS: 312, lagS: 0.06 },
    rcs: { maxTorqueNm: 220, ispS: 290, lagS: 0.03 },
    inertiaDry: { x: 185, y: 185, z: 210 },
    targetPeriluneM: 15_000, targetApoluneM: 180_000,
    periluneTolM: 1500, apoluneTolM: 8000, inclinationTolRad: 0.35 * DEG,
  },
  dryMassKg: 1780, bodySizeM: { x: 2.4, y: 2.4, z: 3.2 }, inertiaDry: { x: 1850, y: 1850, z: 2100 },
  footpadRadiusM: 2.25, footpadZ: -1.22, nozzleClearanceM: 0.62, nozzleRadiusM: 0.24, legStrokeM: 0.28,
  mainEngine: LUNAR_MAIN_ENGINE, rcs: { ...LUNAR_RCS, maxTorqueNm: 780 }, lidar: LUNAR_LIDAR,
  orbit, initialSpeedMps: Math.sqrt(MOON_BODY.mu * (2 / rp - 1 / a)),
  initialPropellantKg: orbit.initialPropellantKg, initialAltitudeM: orbit.altitudeM, padTiltLimitRad: 8 * DEG,
} as const

/** 上升器四个斜置推进舱。每舱轴向两口、切向两口、径向一口，机体系 +Z 朝上。 */
export const ASCENDER_PODS = Array.from({ length: 4 }, (_, pod) => {
  const azimuth = Math.PI * (.25 + pod / 2)
  const arm = V.create(Math.sin(azimuth), -Math.cos(azimuth))
  const tangent = V.create(-arm.y, arm.x)
  const down = V.create(0, 0, -1)
  return [down, tangent, V.negate(down), V.negate(tangent), arm].map(exhaust => {
    const moment = V.cross(exhaust, arm)
    return {
      arm, exhaust,
      duty({ rcsThrottle, rcsTranslation }: Pick<LunarRenderFrame, 'rcsThrottle' | 'rcsTranslation'>) {
        const translation = rcsTranslation ? -V.dot(rcsTranslation, exhaust) : 0
        return clamp(V.dot(rcsThrottle, moment) + translation, 0, 1)
      },
    }
  })
})

export type LunarVehicleSpec = typeof CHANGE4_SPEC | typeof CHANGE5_SPEC

export function lunarVehicleOfProfile(profile: LunarProfileId): LunarVehicleId {
  return profile.startsWith('CE5_') ? 'CHANGE5' : 'CHANGE4'
}

export function lunarVehicleSpec(id: LunarVehicleId): LunarVehicleSpec {
  return id === 'CHANGE5' ? CHANGE5_SPEC : CHANGE4_SPEC
}
