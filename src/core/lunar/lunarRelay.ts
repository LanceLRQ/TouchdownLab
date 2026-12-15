import { lunarVehicleSpec, type LunarVehicleId } from './lunarVehicles'
import { clamp } from '@/core/math'
import type { LunarRenderFrame, LunarState } from './types'

/** Effective station-to-Moon range plus slant range to a representative L2 halo position. */
export function computeQueqiaoLink(frame: Pick<LunarRenderFrame, 'mainThrottle' | 'altitudeM'>, state: Pick<LunarState, 'position'>) {
  const { x, y, z } = state.position
  const slantKm = Math.hypot(x / 1000, y / 1000, 65_000 - z / 1000)
  const oneWayS = (384_400 - 6371 + slantKm) / 299_792.458
  const dust = clamp((20 - frame.altitudeM) / 15, 0, 1) * clamp(frame.mainThrottle / 0.4, 0, 1)
  return {
    status: dust > 0.05 ? 'PLUME_ATTEN' : 'LOCKED', band: 'X/S',
    oneWayS, rttS: 2 * oneWayS, signalDbm: -94 - 3 * dust,
  } as const
}

type LinkFrame = Pick<LunarRenderFrame, 'mainThrottle' | 'altitudeM'>

export function computeDirectDsnLink(frame: LinkFrame) {
  const dust = clamp((20 - frame.altitudeM) / 15, 0, 1) * clamp(frame.mainThrottle / 0.4, 0, 1)
  const oneWayS = 384_400 / 299_792.458
  return {
    mode: 'DIRECT_DSN', station: ['喀什/佳木斯深空站', 'Kashgar / Jiamusi DSN'],
    status: dust > 0.05 ? 'PLUME_ATTEN' : 'LOCKED', band: 'X',
    oneWayS, rttS: 2 * oneWayS, signalDbm: -91 - 3 * dust,
  } as const
}

export function computeLunarCommLink(vehicle: LunarVehicleId, frame: LinkFrame, state: Pick<LunarState, 'position'>) {
  return lunarVehicleSpec(vehicle).commMode === 'DIRECT_DSN' ? computeDirectDsnLink(frame)
    : { ...computeQueqiaoLink(frame, state), mode: 'QUEQIAO', station: ['鹊桥 L2', 'Queqiao L2'] } as const
}
