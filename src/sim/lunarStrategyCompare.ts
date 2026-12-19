import { lunarVehicleOfProfile } from '@/core/lunar/lunarVehicles'
import { LUNAR_HOVER } from '@/core/lunar/lunarConstants'
import { LUNAR_HDA_STRATEGIES, type LunarCandidate, type LunarSimConfig, type LunarStrategyGhost } from '@/core/lunar/types'
import { RAD } from '@/core/math'
import { createLunarSimulation, lunarMotion } from './lunarSimulation'

interface StrategyResult extends Omit<LunarStrategyGhost, 'active'> {
  readonly target?: LunarCandidate
  readonly divertM: number
  readonly fuelUsedKg: number
  readonly touchdownVerticalSpeed: number
  readonly finalTiltDeg: number
  readonly padTiltDeg?: number
  readonly minNozzleClearanceM: number
  readonly retargeted: boolean
  readonly yawDeg: number
  readonly durationS: number
}

export interface LunarStrategyComparison {
  readonly terrainPreset: LunarSimConfig['terrainPreset']
  readonly seed: number
  readonly customObstacleCount: number
  readonly isHoverBaseline: boolean
  readonly profileNote?: readonly [string, string]
  readonly results: readonly StrategyResult[]
}

export function compareLunarStrategies(config: LunarSimConfig): LunarStrategyComparison {
  const isHoverBaseline = config.profile === 'CE4_HOVER_HDA'
  const initialPropellantKg = isHoverBaseline ? config.initialPropellantKg : LUNAR_HOVER.initialPropellantKg
  const stack = lunarVehicleOfProfile(config.profile) === 'CHANGE5'
  const results = LUNAR_HDA_STRATEGIES.map(strategy => {
    const sim = createLunarSimulation({ ...config, profile: stack ? config.profile : 'CE4_HOVER_HDA', initialPropellantKg, strategy, manualSitePick: false }, stack)
    sim.stepBy(140)
    const { state, telemetry, events } = sim
    const { position, outcome, minNozzleClearanceM } = state
    const { target, padTiltRad } = sim.frame
    const scans = new Set(events.filter(e => e.code === 'SCAN_100' || e.code === 'SCAN_45').map(e => e.t))
    const stride = Math.ceil(telemetry.length / 110)
    const path = telemetry.filter(({ t }, i) => i % stride === 0 || scans.has(t) || t === state.t).map(s => s.position)
    return {
      ...(padTiltRad === undefined ? {} : { padTiltDeg: padTiltRad * RAD }),
      strategy, outcome, landingPosition: position, target, path, minNozzleClearanceM,
      divertM: Math.hypot(position.x, position.y), fuelUsedKg: initialPropellantKg - state.propellantKg,
      touchdownVerticalSpeed: state.touchdown?.verticalSpeed ?? 0, finalTiltDeg: lunarMotion(state, false).tiltRad * RAD,
      retargeted: events.some(e => e.code === 'RETARGET_DIVERT'), yawDeg: (target?.yawRad ?? 0) * RAD, durationS: state.t,
    }
  })
  return {
    terrainPreset: config.terrainPreset, seed: config.seed, customObstacleCount: config.customObstacles.length,
    isHoverBaseline, results, profileNote: isHoverBaseline ? undefined
      : ['基于同地形 200 m 悬停避障末段对比', 'Same terrain · 200 m terminal hover and avoidance'],
  }
}
