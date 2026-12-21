import { marsHash } from '@/core/mars/marsTerrain'
import type { MarsOutcome, MarsSimConfig } from '@/core/mars/types'
import { createMarsSimulation } from './marsSimulation'

export interface MarsBatchRequest {
  readonly baseConfig: MarsSimConfig
  readonly count: number
  readonly seed: number
}

function stats(values: number[]) {
  return {
    min: Math.min(...values), mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    max: Math.max(...values),
  }
}

/** 每发按序号和扰动通道独立取样。增大批次不会改变已有样本。 */
export function runMarsMonteCarlo({ baseConfig, count, seed }: MarsBatchRequest) {
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError('火星打靶次数须为正整数')
  const runs = Array.from({ length: count }, (_, i) => {
    const draw = (channel: number) => marsHash(seed, i + 1, channel)
    const config: MarsSimConfig = {
      ...baseConfig, manualEdlGates: false, manualSitePick: false, timeScale: 1,
      seed: Math.floor(draw(0) * 0x100000000), densityScale: 0.75 + 0.5 * draw(1),
      windSpeedMps: 28 * draw(2), windDirDeg: 360 * draw(3),
      entryFpaOffsetDeg: baseConfig.entryFpaOffsetDeg + 0.4 * (draw(4) - 0.5),
    }
    const flight = createMarsSimulation(config)
    flight.stepBy(2000)
    const { state, extrema } = flight
    const outcome: MarsOutcome | 'TIMEOUT' = flight.outcome ?? 'TIMEOUT'
    const landingEnu = state.touchdown ? state.positionEnu : null
    return {
      index: i + 1, config, outcome, durationS: state.t, landingEnu,
      peakGLoad: extrema.peakGLoad, peakHeatFluxWpm2: extrema.peakHeatFluxWpm2,
      propellantRemainingKg: state.propellantKg,
    }
  })
  // 与再入打靶一致，CEP 取实际触地样本相对目标点的径向误差 P50。
  const errors = runs.flatMap(({ landingEnu: p }) => p ? [Math.hypot(p.x, p.y)] : []).sort((a, b) => a - b)
  const summary = {
    total: count, successRate: runs.filter(run => run.outcome === 'SAFE_TOUCHDOWN').length / count,
    cep50M: errors.length ? errors[Math.ceil(errors.length / 2) - 1] : null,
    peakGLoad: stats(runs.map(run => run.peakGLoad)),
    peakHeatFluxWpm2: stats(runs.map(run => run.peakHeatFluxWpm2)),
    propellantRemainingKg: stats(runs.map(run => run.propellantRemainingKg)),
  }
  return { runs, summary }
}
