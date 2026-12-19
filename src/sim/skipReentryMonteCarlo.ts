import type { SkipReentryConfig, SkipReentryOutcome } from '@/core/reentry/types'
import { createSkipReentrySimulation } from './skipReentrySimulation'

export interface SkipReentryBatchRequest {
  readonly baseConfig: SkipReentryConfig
  readonly seeds: readonly number[]
}

export interface SkipReentryTrial {
  readonly index: number
  readonly config: SkipReentryConfig
}

export interface SkipReentryTrialResult extends SkipReentryTrial {
  readonly outcome: SkipReentryOutcome | 'TIMEOUT'
  readonly durationS: number
  readonly landing: { latDeg: number; lonDeg: number } | null
  readonly landingErrorKm: number | null
  readonly peakGLoad: number
}

export function skipReentryBatchTrials({ baseConfig, seeds }: SkipReentryBatchRequest): SkipReentryTrial[] {
  return seeds.map((seed, i) => {
    // 每发独立的 Mulberry32 流，与 Worker 数量及完成顺序无关。
    let state = seed
    function draw() {
      state = (state + 0x6D2B79F5) | 0
      let bits = Math.imul(state ^ (state >>> 15), state | 1)
      bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61)
      return ((bits ^ (bits >>> 14)) >>> 0) / 0x100000000
    }
    return {
      index: i + 1,
      config: {
        ...baseConfig, seed, timeScale: 1, entryFpaOffsetDeg: 0.4 * draw() - 0.2,
        ldScale: 0.9 + 0.2 * draw(), densityScale: 0.85 + 0.3 * draw(), windSpeedMps: 15 * draw(),
      },
    }
  })
}

export function runSkipReentryTrial(trial: SkipReentryTrial): SkipReentryTrialResult {
  const flight = createSkipReentrySimulation(trial.config)
  flight.stepBy(4000)
  const outcome = flight.outcome ?? 'TIMEOUT'
  const landed = outcome === 'SAFE_TOUCHDOWN' || outcome === 'HARD_LANDING'
  const { latDeg, lonDeg, distanceToTargetKm } = flight.derived
  return {
    ...trial, outcome, durationS: flight.state.t, peakGLoad: flight.extrema.peakGLoad,
    landing: landed ? { latDeg, lonDeg } : null, landingErrorKm: landed ? distanceToTargetKm : null,
  }
}

export function summarizeSkipReentryTrials(runs: readonly SkipReentryTrialResult[]) {
  const counts = { SAFE_TOUCHDOWN: 0, HARD_LANDING: 0, SKIP_ESCAPE: 0, OVERLOAD_EXCEEDED: 0, THERMAL_EXCEEDED: 0, TIMEOUT: 0 }
  let sum = 0, peakGMax = 0
  const errors: number[] = []
  // 固定归约次序，浮点加法不受消息抵达先后影响。CEP 只统计已触地样本。
  for (const run of [...runs].sort((a, b) => a.index - b.index)) {
    counts[run.outcome]++
    if (run.landingErrorKm !== null) errors.push(run.landingErrorKm)
    sum += run.peakGLoad
    peakGMax = Math.max(peakGMax, run.peakGLoad)
  }
  errors.sort((a, b) => a - b)
  const percentile = (p: number) => errors[Math.ceil(errors.length * p) - 1] ?? null
  return {
    total: runs.length, counts, successRate: runs.length ? counts.SAFE_TOUCHDOWN / runs.length : 0,
    cep50Km: percentile(0.5), cep90Km: percentile(0.9), peakGMean: runs.length ? sum / runs.length : 0, peakGMax,
  }
}

export function runSkipReentryMonteCarlo(request: SkipReentryBatchRequest) {
  const runs = skipReentryBatchTrials(request).map(runSkipReentryTrial)
  return { runs, summary: summarizeSkipReentryTrials(runs) }
}

export function startSkipReentryMonteCarlo(
  trials: readonly SkipReentryTrial[], createWorker: () => Worker,
  onResult: (run: SkipReentryTrialResult) => void, onError: () => void,
): (() => void) | undefined {
  let next = 0
  const workers = new Set<Worker>()
  function cancel() {
    for (const worker of workers) worker.terminate()
    workers.clear()
  }
  function dispatch(worker: Worker) {
    const trial = trials[next++]
    if (trial) worker.postMessage(trial)
    else { worker.terminate(); workers.delete(worker) }
  }
  const count = Math.min(4, Math.max(1, (globalThis.navigator?.hardwareConcurrency || 2) - 1), trials.length)
  try {
    for (let i = 0; i < count; i++) {
      const worker = createWorker()
      workers.add(worker)
      worker.onmessage = (event: MessageEvent<SkipReentryTrialResult>) => {
        if (!workers.has(worker)) return
        onResult(event.data)
        if (workers.has(worker)) dispatch(worker)
      }
      worker.onerror = () => {
        if (!workers.has(worker)) return
        cancel()
        onError()
      }
      dispatch(worker)
    }
  } catch {
    cancel()
    onError()
    return undefined
  }
  return cancel
}
