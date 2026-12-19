import { expect, it, vi } from 'vitest'
import { defaultSkipReentryConfig } from '@/core/reentry/change5Returner'
import {
  runSkipReentryMonteCarlo, runSkipReentryTrial, skipReentryBatchTrials, startSkipReentryMonteCarlo,
  summarizeSkipReentryTrials, type SkipReentryTrial, type SkipReentryTrialResult,
} from './skipReentryMonteCarlo'

const request = {
  baseConfig: defaultSkipReentryConfig({ startMode: 'ENTRY_120KM' }),
  seeds: Array.from({ length: 12 }, (_, i) => i + 1),
}

it('12 发独立扰动闭环，模拟多 Worker 乱序回传仍逐位一致', () => {
  const trials = skipReentryBatchTrials(request)
  for (const { config } of trials) {
    expect(Math.abs(config.entryFpaOffsetDeg)).toBeLessThanOrEqual(0.2)
    expect(Math.abs(config.ldScale - 1)).toBeLessThanOrEqual(0.1)
    expect(Math.abs(config.densityScale - 1)).toBeLessThanOrEqual(0.15)
    expect(config.windSpeedMps).toBeGreaterThanOrEqual(0)
    expect(config.windSpeedMps).toBeLessThanOrEqual(15)
  }
  const { runs, summary } = runSkipReentryMonteCarlo(request)
  expect(summary.successRate).toBeGreaterThanOrEqual(0.9)
  expect(summary.cep50Km).toBeLessThan(3)
  expect(summary.cep90Km).toBeLessThan(10)
  expect(summary.peakGMax).toBeGreaterThan(summary.peakGMean)
  expect(runs.every(r => r.landingErrorKm !== null && r.landingErrorKm < 10)).toBe(true)

  const results: SkipReentryTrialResult[] = []
  const pending: (() => void)[] = []
  const terminate = vi.fn()
  function workerFactory() {
    const worker = {
      terminate,
      onmessage: (_event: { data: SkipReentryTrialResult }) => {},
      postMessage(trial: SkipReentryTrial) {
        pending.push(() => worker.onmessage({ data: runSkipReentryTrial(structuredClone(trial)) }))
      },
    }
    return worker as unknown as Worker
  }
  vi.stubGlobal('navigator', { hardwareConcurrency: 4 })
  startSkipReentryMonteCarlo(trials, workerFactory, r => results.push(r), () => { throw new Error('Worker 调度失败 / Dispatch failed') })
  vi.unstubAllGlobals()
  expect(pending).toHaveLength(3)
  while (pending.length) pending.pop()!()
  expect(terminate).toHaveBeenCalledTimes(3)
  expect(summarizeSkipReentryTrials(results)).toStrictEqual(summary)
  expect(results.sort((a, b) => a.index - b.index)).toStrictEqual(runs)
}, 15_000)

it('超限样本按原因计数，不把空中失败位置纳入 CEP', () => {
  const fail = runSkipReentryTrial({ index: 1, config: defaultSkipReentryConfig({ entryFpaOffsetDeg: -1.6 }) })
  const summary = summarizeSkipReentryTrials([fail])
  expect(summary.counts.OVERLOAD_EXCEEDED).toBe(1)
  expect(summary.successRate).toBe(0)
  expect(summary.cep90Km).toBeNull()
})
