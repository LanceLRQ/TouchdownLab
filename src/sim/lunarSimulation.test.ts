import { describe, expect, it } from 'vitest'
import { createLunarSimulation } from './lunarSimulation'
import { defaultLunarSimConfig } from '@/vehicle/change4'

describe('CE4_HOVER_HDA', () => {
  it('lands inside the nominal touchdown envelope after diverting and cutting off', () => {
    const flight = createLunarSimulation(defaultLunarSimConfig('CE4_HOVER_HDA'))
    flight.stepBy(160)
    expect(flight.outcome).toBe('SAFE_TOUCHDOWN')
    expect(flight.state.legs.every(leg => leg.engaged)).toBe(true)
    expect(flight.state.touchdown?.verticalSpeed).toBeLessThanOrEqual(3.8)
    expect(flight.state.touchdown?.horizontalSpeed).toBeLessThanOrEqual(0.8)
    expect(flight.telemetry.at(-1)?.tiltRad).toBeLessThanOrEqual(8 * Math.PI / 180)
    expect(flight.state.nozzleClearanceM).toBeGreaterThan(0.25)
    const target = flight.frame.target!
    expect(Math.hypot(target.x, target.y)).toBeGreaterThanOrEqual(8)
    expect(Math.hypot(target.x, target.y)).toBeLessThanOrEqual(22)
    const gamma = flight.events.find(event => event.code === 'GAMMA_CUTOFF')!
    expect(flight.frame.gammaCutoff).toMatchObject({ t: gamma.t, position: gamma.position })
    expect(flight.frame.gammaCutoff!.throttle).toBeGreaterThan(0)
    expect(gamma.position!.z - flight.terrain.heightAt(gamma.position!.x, gamma.position!.y)).toBeCloseTo(4, 2)
    expect(flight.telemetry.filter(sample => sample.t >= gamma.t).every(sample => sample.thrustN === 0)).toBe(true)
    const first = flight.events.find(event => event.code === 'FIRST_CONTACT')!.position!
    expect(Math.hypot(first.x - target.x, first.y - target.y)).toBeLessThan(0.2)
    const peakTilt = Math.max(...flight.telemetry.filter(sample => sample.phase === 'AVOIDANCE_TRANSLATE').map(sample => sample.tiltRad))
    expect(peakTilt).toBeLessThanOrEqual(16 * Math.PI / 180)
  })

  it('actually observes placed obstacles at the origin and diverts from the previously selected site', () => {
    const config = defaultLunarSimConfig('CE4_HOVER_HDA')
    const nominal = createLunarSimulation(config)
    nominal.stepBy(20)
    const oldTarget = nominal.frame.target!
    const customObstacles = [
      { id: 'origin', kind: 'BOULDER', x: 0, y: 0, radiusM: 1.6, heightM: 1.4, azimuthRad: 0 },
      { id: 'blocked-site', kind: 'BOULDER', x: oldTarget.x, y: oldTarget.y, radiusM: 1.6, heightM: 1.4, azimuthRad: 0 },
    ] as const
    const modified = createLunarSimulation({ ...config, customObstacles })
    modified.stepBy(150)
    expect(modified.outcome).toBe('SAFE_TOUCHDOWN')
    for (const obstacle of customObstacles) {
      expect(modified.frame.scan?.returns.some(({ point }) => point
        && Math.hypot(point.x - obstacle.x, point.y - obstacle.y) < obstacle.radiusM
        && point.z > nominal.terrain.heightAt(point.x, point.y) + 0.45)).toBe(true)
      const target = modified.frame.target!
      expect(Math.hypot(target.x - obstacle.x, target.y - obstacle.y)).toBeGreaterThan(obstacle.radiusM + 2)
    }
  })

  it('replays from keyframes with bit-for-bit results', () => {
    const config = defaultLunarSimConfig('CE4_HOVER_HDA')
    const flight = createLunarSimulation(config)
    expect(flight.paused).toBe(true)
    flight.advance(1)
    expect(flight.state.t).toBe(0)
    flight.stepBy(150)
    const expected = structuredClone({ state: flight.state, telemetry: flight.telemetry, events: flight.events })
    expect(flight.rewindTo(16.37)).toBe(16.37)
    flight.stepBy(150)
    expect({ state: flight.state, telemetry: flight.telemetry, events: flight.events }).toEqual(expected)
  })
})

describe('100 m manual site selection', () => {
  const config = defaultLunarSimConfig('CE4_HOVER_HDA')

  it('preserves the entire automatic run when explicitly disabled', () => {
    const automatic = createLunarSimulation(config)
    const disabled = createLunarSimulation({ ...config, manualSitePick: false })
    for (const flight of [automatic, disabled]) {
      flight.stepBy(160)
      expect(flight.manualSite).toMatchObject({ enabled: false, status: 'IDLE' })
      expect(flight.frame.manualSite).toBeUndefined()
      expect(flight.retryManualSite()).toBe(false)
      expect(flight.events.some(e => e.code.startsWith('MANUAL_SITE'))).toBe(false)
    }
    expect(disabled.state).toEqual(automatic.state)
    expect(disabled.telemetry).toEqual(automatic.telemetry)
    expect(disabled.events).toEqual(automatic.events)
  })

  it('freezes at the first scan, locks a preview and compares from exactly the same hover', () => {
    const flight = createLunarSimulation({ ...config, manualSitePick: true, timeScale: 8 })
    flight.setPaused(false)
    for (let i = 0; i < 100 && !flight.paused; i++) flight.advance(.243)
    const hover = flight.state
    expect(flight.manualSite).toMatchObject({ status: 'AWAITING', decisionTimeS: hover.t, peekedAi: false })
    expect(flight.events.at(-1)).toMatchObject({ code: 'MANUAL_SITE_AWAITING', t: hover.t })
    expect(flight.frame.target).toBeUndefined()
    expect(flight.timeScale).toBe(1)
    expect(flight.accumulatedTimeS).toBe(0)
    expect(flight.paused).toBe(true)
    expect(flight.confirmManualSite()).toBe(false)
    flight.setPaused(false)
    flight.advance(1)
    flight.stepBy(10)
    expect(flight.state).toBe(hover)
    flight.setShowAiHint(true)
    flight.setShowAiHint(false)
    const { x, y } = flight.manualSite.aiTarget!
    const preview = flight.setManualSitePreview(x, y)!
    expect(preview.flags).toEqual(['SAFE'])
    expect(flight.frame.manualSite?.preview).toEqual(preview.candidate)
    expect(flight.confirmManualSite()).toBe(true)
    expect(flight.frame.target).toEqual(preview.candidate)
    expect(flight.state.phase).toBe('AVOIDANCE_TRANSLATE')
    expect(flight.manualSite.status).toBe('LOCKED')
    expect(flight.paused).toBe(false)
    flight.stepBy(160)
    const comparison = flight.manualSite.comparison!
    expect(comparison).toMatchObject({ peekedAi: true, strategy: config.strategy, verdict: 'TIE',
      player: { outcome: 'SAFE_TOUCHDOWN', propellantRemainingKg: flight.state.propellantKg },
      ai: { outcome: 'SAFE_TOUCHDOWN', target: { x, y } } })
    expect(comparison.aiPath[0]).toEqual(hover.position)
    expect(comparison.aiPath.length).toBeGreaterThan(40)
    expect(comparison.aiPath.at(-1)).toEqual(comparison.aiLandingPosition)
    expect(flight.frame.manualSite?.aiComparison?.path).toBe(comparison.aiPath)
    for (const run of [comparison.ai, comparison.player]) {
      for (const value of [run.touchdownVerticalMps, run.finalTiltDeg, run.minNozzleClearanceM, run.peakLegStrokeCm,
        run.divertDistanceM, run.siteSlopeDeg, run.siteMarginM]) expect(value).toBeGreaterThan(0)
    }
    expect(flight.events.filter(e => e.code.startsWith('MANUAL_SITE')).map(e => e.code))
      .toEqual(['MANUAL_SITE_AWAITING', 'MANUAL_SITE_SELECTED'])
    flight.rewindTo(hover.t + .01)
    expect(flight.manualSite.status).toBe('LOCKED')
    expect(flight.manualSite.comparison).toBeUndefined()
    flight.stepBy(160)
    expect(flight.manualSite.comparison).toEqual(comparison)
    expect(flight.retryManualSite()).toBe(true)
    expect(flight.state).toBe(hover)
    expect(flight.manualSite).toMatchObject({ enabled: true, status: 'AWAITING', preview: undefined, comparison: undefined })
    expect(flight.paused).toBe(true)
    expect(flight.watchAiSite()).toBe(true)
    expect(flight.paused).toBe(false)
    expect(flight.manualSite.enabled).toBe(false)
    flight.stepBy(160)
    expect(flight.state.position).toEqual(comparison.aiLandingPosition)
    expect(flight.state.propellantKg).toBe(comparison.ai.propellantRemainingKg)
    expect(flight.manualSite.comparison).toBeUndefined()
    expect(flight.events.some(e => e.code === 'MANUAL_SITE_DEFERRED_AI')).toBe(true)
    flight.rewindTo(hover.t - 1)
    expect(flight.watchAiSite()).toBe(false)
  })

  it('compares distinct safe sites and allows an unreachable divert to consume the remaining fuel', () => {
    const flight = createLunarSimulation({ ...config, manualSitePick: true })
    flight.stepBy(100)
    expect(flight.setManualSitePreview(11, 11)!.flags).toEqual(['SAFE'])
    flight.confirmManualSite()
    flight.stepBy(100)
    expect(flight.manualSite.comparison).toMatchObject({ verdict: 'PLAYER_WIN', peekedAi: false,
      ai: { outcome: 'SAFE_TOUCHDOWN' }, player: { outcome: 'SAFE_TOUCHDOWN', target: { x: 11, y: 11 } } })
    const limited = createLunarSimulation({ ...config, manualSitePick: true, initialPropellantKg: 48 })
    limited.stepBy(100)
    expect(limited.setManualSitePreview(150, 10)?.flags).toEqual(['OUT_OF_REACH', 'OCCLUDED'])
    expect(limited.confirmManualSite()).toBe(true)
    limited.stepBy(150)
    expect(limited.manualSite.comparison).toMatchObject({ verdict: 'AI_WIN',
      player: { outcome: 'PROPELLANT_EXHAUSTED' }, ai: { outcome: 'SAFE_TOUCHDOWN' } })
  })

  it('keeps the rock under the nozzle through the 45 m rescan and replays the safe AI divert', () => {
    const rock = { id: 'rock', kind: 'BOULDER', x: 7, y: 6, radiusM: 1.6, heightM: 1.4, azimuthRad: 0 } as const
    const flight = createLunarSimulation({ ...config, manualSitePick: true, strategy: 'FOOTPAD_AWARE', customObstacles: [rock] })
    flight.stepBy(160)
    const site = flight.evaluateManualSiteAt(rock.x, rock.y)!
    expect(site.flags).toContain('NOZZLE_RISK')
    expect(flight.confirmManualSite(rock.x, rock.y)).toBe(true)
    flight.stepBy(160)
    expect(flight.events.some(e => e.code === 'SCAN_45')).toBe(true)
    expect(flight.frame.target).toMatchObject({ x: rock.x, y: rock.y, yawRad: site.candidate.yawRad })
    expect(flight.frame.target!.z).not.toBe(site.candidate.z)
    expect(flight.state.minNozzleClearanceM).toBeLessThanOrEqual(0)
    const comparison = flight.manualSite.comparison!
    expect(comparison).toMatchObject({ verdict: 'AI_WIN', player: { outcome: 'NOZZLE_STRIKE' }, ai: { outcome: 'SAFE_TOUCHDOWN' } })
    flight.watchAiSite()
    flight.stepBy(160)
    expect(flight.state.position).toEqual(comparison.aiLandingPosition)
  })

  it('supports hot switching, delegation and rewinding past the decision', () => {
    const flight = createLunarSimulation(config)
    flight.stepBy(10)
    flight.setManualSitePick(true)
    flight.stepBy(100)
    expect(flight.deferManualSiteToAi()).toBe(true)
    expect(flight.deferManualSiteToAi()).toBe(false)
    expect(flight.frame.target).toBe(flight.manualSite.aiTarget)
    flight.retryManualSite()
    flight.setManualSitePick(false)
    expect(flight.paused).toBe(false)
    expect(flight.state.phase).toBe('AVOIDANCE_TRANSLATE')
    flight.rewindTo(10)
    expect(flight.manualSite.decisionTimeS).toBeUndefined()
    expect(flight.retryManualSite()).toBe(false)
  })

  it('scores Chang’e-5 at the start of sampling without waiting for the final mission outcome', () => {
    const flight = createLunarSimulation({ ...defaultLunarSimConfig('CE5_LUNAR_DESCENT'), manualSitePick: true })
    flight.stepBy(5000)
    const { x, y } = flight.manualSite.aiTarget!
    flight.confirmManualSite(x, y)
    flight.stepBy(55)
    expect(flight.state.phase).toBe('SURFACE_SAMPLING')
    const comparison = flight.manualSite.comparison!
    for (const run of [comparison.player, comparison.ai]) {
      expect(run.outcome).toBe('SAFE_TOUCHDOWN')
      expect(run.finalTiltDeg).toBeLessThanOrEqual(8)
    }
    flight.skipSampling()
    expect(flight.manualSite.comparison).toBe(comparison)
  })
})
