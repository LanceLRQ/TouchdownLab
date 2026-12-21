import { describe, expect, it } from 'vitest'
import { defaultMarsConfig } from '@/core/mars/tianwen1Spec'
import { runMarsMonteCarlo } from './marsMonteCarlo'

describe('火星离散打靶', () => {
  it('关闭手动闸门和选址，按序号复现前缀，保留调用者配置', () => {
    const baseConfig = defaultMarsConfig({ profile: 'TW1_HOVER_HDA', manualEdlGates: true, manualSitePick: true })
    const { runs, summary } = runMarsMonteCarlo({ baseConfig, count: 3, seed: 42 })
    expect(runMarsMonteCarlo({ baseConfig, count: 1, seed: 42 }).runs[0]).toEqual(runs[0])
    expect(baseConfig.manualSitePick && baseConfig.manualEdlGates).toBe(true)
    for (const { config } of runs) {
      expect(config.manualSitePick || config.manualEdlGates).toBe(false)
      expect(Math.abs(config.densityScale - 1)).toBeLessThanOrEqual(0.25)
      expect(config.windSpeedMps).toBeGreaterThanOrEqual(0)
      expect(config.windSpeedMps).toBeLessThanOrEqual(28)
      expect(config.windDirDeg).toBeGreaterThanOrEqual(0)
      expect(config.windDirDeg).toBeLessThan(360)
      expect(Math.abs(config.entryFpaOffsetDeg)).toBeLessThanOrEqual(0.2)
    }
    for (const key of ['seed', 'densityScale', 'windSpeedMps', 'windDirDeg', 'entryFpaOffsetDeg'] as const) {
      expect(new Set(runs.map(run => run.config[key])).size).toBe(3)
    }
    expect(summary.successRate).toBe(1)
    const radii = runs.map(({ landingEnu: p }) => Math.hypot(p!.x, p!.y)).sort((a, b) => a - b)
    expect(summary.cep50M).toBe(radii[1])
    expect(summary.propellantRemainingKg.mean).toBeCloseTo(runs.reduce((sum, r) => sum + r.propellantRemainingKg, 0) / 3)
  })

  it('全程统计峰值，未触地样本不计入 CEP', () => {
    const { runs, summary } = runMarsMonteCarlo({ baseConfig: defaultMarsConfig(), count: 2, seed: 17 })
    expect(summary.peakGLoad.max).toBe(Math.max(...runs.map(r => r.peakGLoad)))
    expect(summary.peakGLoad.min).toBeGreaterThan(1)
    expect(summary.peakHeatFluxWpm2.max).toBe(Math.max(...runs.map(r => r.peakHeatFluxWpm2)))
    expect(summary.peakHeatFluxWpm2.min).toBeGreaterThan(1e5)
    const baseConfig = defaultMarsConfig({ profile: 'TW1_HOVER_HDA', initialPropellantKg: 0 })
    const failed = runMarsMonteCarlo({ baseConfig, count: 1, seed: 17 })
    expect(failed.runs[0].outcome).toBe('PROPELLANT_EXHAUSTED')
    expect(failed.summary.successRate).toBe(0)
    expect(failed.summary.cep50M).toBeNull()
  })
})
