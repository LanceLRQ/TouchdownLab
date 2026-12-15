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
