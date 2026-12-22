import { expect, it } from 'vitest'
import { DEG, Q, V } from '@/core/math'
import { diagnoseCapture } from '@/guidance/lunar/rendezvousGuidance'
import { defaultChange5Config } from '@/vehicle/change5'
import { createLunarSimulation, LUNAR_PHYSICS_DT } from './lunarSimulation'

const config = defaultChange5Config('CE5_ORBITAL_RENDEZVOUS')

it.each([
  [config, 251.495, 23.836720940030297],
  [defaultChange5Config(), 5276.555, 36.88137737967802],
] as const)('默认自动剖面 $profile 保留原接触、终局时间与油耗', (input, end, fuel) => {
  const sim = createLunarSimulation(input)
  sim.setManualDockingInput({ forward: 1 })
  sim.stepBy(6000)
  expect(sim.outcome).toBe('DOCKING_COMPLETE')
  expect(sim.state.t).toBeCloseTo(end, 8)
  expect(sim.state.propellantKg).toBeCloseTo(fuel, 8)
  expect(sim.frame.rendezvous).toMatchObject({ manualControl: false, transferMm: 626 })
  expect(sim.events.some(e => e.code.startsWith('MANUAL_DOCKING'))).toBe(false)
  expect(sim.setManualDocking(true)).toBe(false)
  if (input.profile === 'CE5_FULL_MISSION') {
    sim.rewindTo(sim.events.find(e => e.code === 'LOR_BURN')!.t)
    expect(sim.setManualDocking(true)).toBe(false)
    expect(V.length(sim.frame.rcsTranslation!)).toBeCloseTo(1)
    expect(V.length(sim.frame.rcsThrottle)).toBe(0)
    const start = sim.frame.rendezvous!.phasingElapsedS!
    sim.stepBy(4)
    expect(sim.frame.rendezvous!.phasingElapsedS).toBeGreaterThan(start)
    expect(V.length(sim.frame.rcsTranslation!)).toBe(0)
    expect(sim.skipToDockingHold30m()).toBe(false)
    sim.skipFarPhasing()
    expect(sim.skipToDockingHold30m()).toBe(true)
    expect(sim.setManualDocking(true)).toBe(true)
    sim.stepBy(3)
    expect(sim.setManualDocking(false)).toBe(true)
    sim.stepBy(300)
    expect(sim.outcome).toBe('DOCKING_COMPLETE')
  }
})

it('捕获诊断边界包含等号，同时报告偏心、轴速、横速与姿角', () => {
  expect(diagnoseCapture(V.create(0, .12), V.create(-.25, .05), Q.fromAxisAngle(V.create(1), 3.5 * DEG))).toEqual([])
  expect(diagnoseCapture(V.zero(), V.create(-.05), Q.identity())).toEqual([])
  expect(diagnoseCapture(V.zero(), V.create(-.049), Q.identity())).toEqual(['AXIAL_TOO_SLOW'])
  expect(diagnoseCapture(V.create(0, 0, .13), V.create(-.26, .04, .04), Q.fromAxisAngle(V.create(1), 4 * DEG)))
    .toEqual(['LATERAL_OFFSET', 'AXIAL_TOO_FAST', 'LATERAL_SPEED', 'ATTITUDE_ERROR'])
})

it('尚未接管时重试回到首次进入 32 m 的检查点或近程初始点', () => {
  const sim = createLunarSimulation(config)
  sim.stepBy(120)
  expect(sim.retryDockingFromTakeover()).toBe(true)
  expect(sim.frame.rendezvous!.rangeM).toBeLessThanOrEqual(32)
  expect(sim.frame.rendezvous!.rangeM).toBeGreaterThan(30)
  expect(sim.frame.rendezvous!.manualControl).toBe(true)
  sim.rewindTo(3)
  expect(sim.retryDockingFromTakeover()).toBe(true)
  expect(sim.state.t).toBe(0)
  expect(sim.frame.rendezvous!.manualControl).toBe(true)
})

it('大横漂使斜距重新超过 32 m 时仍可回到 30 m 停泊点', () => {
  const sim = createLunarSimulation(config)
  sim.stepBy(95)
  sim.setManualDocking(true)
  sim.setManualDockingInput({ right: 1 })
  sim.stepBy(19)
  expect(sim.frame.rendezvous!.relativePosition.x).toBeLessThan(30)
  expect(sim.frame.rendezvous!.rangeM).toBeGreaterThan(32)
  sim.setManualDocking(false)
  expect(sim.skipToDockingHold30m()).toBe(true)
  expect(sim.frame.rendezvous!.rangeM).toBeCloseTo(30, 1)
  expect(V.length(sim.frame.rendezvous!.relativeVelocity)).toBeLessThan(.01)
})

it('从 30 m 停泊点手动脉冲抵消 CW 漂移，捕获后接管三抱爪与样品转移', () => {
  const sim = createLunarSimulation(config)
  expect(sim.skipToDockingHold30m()).toBe(true)
  const hold = sim.frame.rendezvous!
  expect(hold.holdPointM).toBe(30)
  expect(hold.rangeM).toBeCloseTo(30, 2)
  expect(V.length(hold.relativeVelocity)).toBeLessThan(.005)
  expect(sim.skipToDockingHold30m()).toBe(false)
  sim.setTimeScale(64)
  expect(sim.setManualDocking(true)).toBe(true)
  expect(sim.timeScale).toBe(1)
  expect(sim.skipToDockingHold30m()).toBe(false)
  const fuel = sim.state.propellantKg
  sim.setManualDockingInput({ forward: 1 })
  sim.stepBy(1)
  sim.setManualDockingInput({ fineMode: true, forward: 0 })
  let up = 0
  for (let i = 0; i < 2100 && sim.frame.rendezvous!.manualControl; i++) {
    const { relativePosition: p, relativeVelocity: v } = sim.frame.rendezvous!
    const drift = v.z + .2 * p.z
    const pulse = drift < -.002 ? 1 : drift > .002 ? -1 : 0
    if (up !== pulse) sim.setManualDockingInput({ up: pulse })
    up = pulse
    sim.stepBy(.1)
  }
  expect(sim.frame.rendezvous).toMatchObject({ stage: 'CAPTURE', manualTakenOver: true, manualContact: true, manualControl: false })
  expect(sim.state.propellantKg).toBeLessThan(fuel)
  expect(sim.setManualDocking(true)).toBe(false)
  for (const [duration, stage] of [[1, 'ALIGN'], [10, 'LOCK'], [10, 'SAMPLE_TRANSFER'], [12, 'COMPLETE']] as const) {
    sim.stepBy(duration)
    expect(sim.frame.rendezvous!.stage).toBe(stage)
  }
  expect(sim.frame.rendezvous!.transferMm).toBe(626)
  expect(sim.outcome).toBe('DOCKING_COMPLETE')
  expect(sim.events.filter(e => e.code.startsWith('CLAW_')).map(e => e.code)).toEqual(['CLAW_CAPTURE', 'CLAW_ALIGNED', 'CLAW_LOCKED'])
})

it('交会推进剂耗尽时清除平移和转动输出', () => {
  const sim = createLunarSimulation({ ...config, initialPropellantKg: 0 })
  sim.setManualDocking(true)
  sim.setManualDockingInput({ forward: 1, pitch: 1 })
  expect(sim.manualRcsCommanded).toBe(true)
  sim.stepBy()
  expect(sim.outcome).toBe('PROPELLANT_EXHAUSTED')
  expect(sim.manualRcsCommanded).toBe(false)
  expect(V.length(sim.frame.rcsTranslation!)).toBe(0)
  expect(V.length(sim.frame.rcsThrottle)).toBe(0)
  expect(sim.state.rcsTorqueNm).toEqual(V.zero())
})

it('超速碰撞后重试恢复精确接管时刻，按下与松开均在下一物理步生效，普通回退也无残余喷气', () => {
  const sim = createLunarSimulation(config)
  sim.skipToDockingHold30m()
  sim.stepBy(.035)
  const before = sim.state
  sim.setManualDocking(true)
  sim.setManualDockingInput({ forward: 1 })
  sim.stepBy(25)
  expect(sim.outcome).toBe('RENDEZVOUS_COLLISION')
  expect(V.length(sim.frame.rcsTranslation!)).toBe(0)
  expect(sim.frame.rendezvous!.captureDiagnostics).toContain('AXIAL_TOO_FAST')
  expect(sim.retryDockingFromTakeover()).toBe(true)
  expect(sim.state).toEqual(before)
  expect(sim.paused).toBe(true)
  expect(sim.timeScale).toBe(1)
  expect(sim.frame.rendezvous!.manualControl).toBe(true)
  sim.stepBy()
  expect(V.length(sim.frame.rcsThrottle)).toBeCloseTo(0, 12)
  expect(V.length(sim.frame.rcsTranslation!)).toBeCloseTo(0, 12)
  const v = sim.frame.rendezvous!.relativeVelocity.y
  sim.setManualDockingInput({ right: 1 })
  sim.stepBy()
  expect(sim.frame.rendezvous!.relativeVelocity.y).toBeCloseTo(v - .16 * LUNAR_PHYSICS_DT, 9)
  sim.setManualDockingInput({ right: 0 })
  sim.stepBy()
  expect(sim.manualRcsCommanded).toBe(false)
  expect(V.length(sim.frame.rcsThrottle)).toBeCloseTo(0, 12)
  expect(V.length(sim.frame.rcsTranslation!)).toBeCloseTo(0, 12)
  sim.setManualDockingInput({ up: 1, killRotation: true })
  sim.stepBy(.31)
  const target = sim.state
  sim.stepBy(1)
  sim.rewindTo(target.t)
  expect(sim.state).toEqual(target)
  sim.stepBy()
  expect(V.length(sim.frame.rcsThrottle)).toBeCloseTo(0, 12)
  expect(V.length(sim.frame.rcsTranslation!)).toBeCloseTo(0, 12)
  sim.rewindTo(before.t - 1)
  expect(sim.frame.rendezvous!.manualControl).toBe(false)
  sim.stepBy(300)
  expect(sim.outcome).toBe('DOCKING_COMPLETE')
})

it('末段横移导致漏捕，重试后交回自动从亚米距离对中', () => {
  const sim = createLunarSimulation(config)
  sim.stepBy(214)
  sim.setManualDocking(true)
  sim.setManualDockingInput({ right: 1 })
  sim.stepBy(.5)
  sim.setManualDockingInput({ right: 0 })
  sim.stepBy(6)
  expect(sim.outcome).toBe('CAPTURE_MISSED')
  expect(sim.frame.rendezvous!.captureDiagnostics).toEqual(['LATERAL_OFFSET', 'LATERAL_SPEED'])
  sim.retryDockingFromTakeover()
  sim.setManualDockingInput({ right: 1, pitch: 1 })
  sim.stepBy(1)
  expect(sim.frame.rendezvous!.relativePosition.x).toBeCloseTo(.525, 1)
  sim.setManualDocking(false)
  sim.stepBy(60)
  expect(sim.outcome).toBe('DOCKING_COMPLETE')
  expect(sim.frame.rendezvous).toMatchObject({ manualTakenOver: true, manualContact: false })
})

it('近端大偏心交回时，先制动再消除横漂', () => {
  const sim = createLunarSimulation(config)
  sim.stepBy(209)
  sim.setManualDocking(true)
  sim.setManualDockingInput({ right: 1 })
  sim.stepBy(3)
  sim.setManualDockingInput({ forward: 1 })
  sim.stepBy(2)
  expect(sim.frame.rendezvous!.relativePosition.x).toBeCloseTo(.355, 1)
  expect(sim.frame.rendezvous!.lateralErrorM).toBeGreaterThan(1.9)
  sim.setManualDocking(false)
  sim.stepBy(80)
  expect(sim.outcome).toBe('DOCKING_COMPLETE')
})

it('超出原接触时间后，从偏航、横漂和 150 m 远离轨迹交回自动', () => {
  const sim = createLunarSimulation(config)
  sim.setManualDocking(true)
  sim.stepBy(240)
  sim.setManualDockingInput({ forward: -1, up: 1, yaw: 1 })
  sim.stepBy(1)
  sim.setManualDockingInput({ up: 0, yaw: 0 })
  sim.stepBy(24)
  const p = sim.frame.rendezvous!.relativePosition
  expect(p.x).toBeCloseTo(150, 0)
  expect(p.z).toBeGreaterThan(3)
  expect(sim.setManualDocking(false)).toBe(true)
  expect(sim.frame.rendezvous!.relativePosition).toEqual(p)
  expect(sim.events.filter(e => e.code.startsWith('MANUAL_')).map(e => e.code))
    .toEqual(['MANUAL_DOCKING_ENGAGED', 'MANUAL_DOCKING_RELEASED'])
  sim.stepBy(400)
  expect(sim.outcome).toBe('DOCKING_COMPLETE')
})
