import { isDeepStrictEqual } from 'node:util'
import { expect, it } from 'vitest'
import { MOON_BODY } from '@/core/bodies'
import { computeDirectDsnLink, computeLunarCommLink, computeQueqiaoLink } from '@/core/lunar/lunarRelay'
import { CHANGE5_SPEC, lunarVehicleOfProfile, lunarVehicleSpec } from '@/core/lunar/lunarVehicles'
import { moonSphericalAltitudeM } from '@/core/lunar/moonGeometry'
import { LUNAR_HDA_STRATEGIES } from '@/core/lunar/types'
import { DEG, Q, V } from '@/core/math'
import { createLunarSimulation, LUNAR_PHYSICS_DT } from '@/sim/lunarSimulation'
import { compareLunarStrategies } from '@/sim/lunarStrategyCompare'
import { lunarAlarms, LUNAR_RATES } from '@/sim/lunarWarp'
import { defaultLunarSimConfig } from './change4'
import { defaultChange5Config } from './change5'
import { lunarTerminalOutcome } from './lunarStateMachine'

const ascent = defaultChange5Config('CE5_SURFACE_ASCENT')
const config = defaultChange5Config('CE5_LUNAR_DESCENT')
const { mu, equatorialRadius: radius } = MOON_BODY
const rp = radius + 15_000
const a = (rp + radius + 200_000) / 2

it('着上组合体质量、轨道、变推力和时间倍率自洽', () => {
  const spec = lunarVehicleSpec(lunarVehicleOfProfile(config.profile))
  expect(spec).toBe(CHANGE5_SPEC)
  expect(config).toEqual(defaultLunarSimConfig('CE5_LUNAR_DESCENT'))
  expect(spec.dryMassKg + config.initialPropellantKg).toBe(3780)
  expect(spec.initialSpeedMps).toBe(Math.sqrt(mu * (2 / rp - 1 / a)))
  expect(spec.mainEngine).toEqual({ minN: 1500, maxN: 7500, ispS: 310, lagS: 0.08 })
  expect(spec.rcs.maxTorqueNm).toBe(780)
  expect(spec.site).toEqual({ latitudeDeg: 43.058, longitudeDeg: -51.916 })
  expect(LUNAR_RATES[config.profile].at(-1)).toBe(64)
  const sim = createLunarSimulation(config)
  expect(lunarAlarms(sim.estimatedSchedule)[0]).toMatchObject({ timeS: 0, holdS: 15 })
  expect(sim.terrain.obstacles.some(o => o.kind === 'CRATER')).toBe(true)
  const rocks = sim.terrain.obstacles.filter(o => o.kind === 'BOULDER')
  expect(rocks.length).toBeGreaterThan(0)
  expect(rocks.every(o => o.heightM >= .25 && o.heightM <= .9)).toBe(true)
})

it('200 km 圆轨连续降至吕姆克山，双跑、回退和跳过采样的状态、遥测与事件完全一致', () => {
  const sim = createLunarSimulation(config)
  expect(sim.frame.vehicle).toBe('CHANGE5')
  expect(sim.frame.altitudeM).toBeCloseTo(200_000, 6)
  expect(sim.state.phase).toBe('ORBIT_COAST')
  expect(V.length(sim.state.velocity)).toBeCloseTo(Math.sqrt(mu / (radius + 200_000)), 7)
  sim.skipSampling()
  expect(sim.state.t).toBe(0)
  sim.stepBy(50)
  expect(sim.state.phase).toBe('DEORBIT_BURN')
  sim.stepBy(30)
  expect(sim.state.phase).toBe('TRANSFER_COAST')
  expect(sim.orbitalElements!.apoluneM).toBeCloseTo(200_000, -1)
  expect(sim.orbitalElements!.periluneM).toBeCloseTo(15_000, 4)
  sim.stepBy(sim.orbitalElements!.timeToPeriluneS - LUNAR_PHYSICS_DT)
  const before = sim.state
  sim.stepBy(2 * LUNAR_PHYSICS_DT)
  expect(sim.state.phase).toBe('MAIN_BRAKING')
  expect(moonSphericalAltitudeM(sim.state.position)).toBeCloseTo(15_000, 3)
  expect(V.length(sim.state.velocity)).toBeCloseTo(CHANGE5_SPEC.initialSpeedMps, 2)
  expect(V.length(V.sub(sim.state.velocity, before.velocity))).toBeLessThan(.02)
  expect(sim.pitchUpAtS! - sim.brakingStartedAt!).toBeGreaterThan(650)
  expect(sim.pitchUpAtS! - sim.brakingStartedAt!).toBeLessThan(880)
  sim.stepBy(1200)
  expect(sim.outcome).toBe('SAFE_TOUCHDOWN')
  expect(sim.state.legs.every(leg => leg.engaged)).toBe(true)
  expect(sim.frame.padTiltOk).toBe(true)
  expect(sim.frame.padTiltRad!).toBeLessThan(4 * DEG)
  expect(sim.frame.coarseTarget).toBeDefined()
  expect(sim.frame.target?.safe).toBe(true)
  expect(sim.state.propellantKg).toBeGreaterThan(30)
  expect(sim.frame.sampling).toEqual({
    stage: 'COMPLETE', progress: 1, drillDepthM: 2, armProgress: 1, flagProgress: 1, sampleGrams: 1731,
  })
  const milestones = sim.events.slice(-6)
  expect(milestones.map(e => e.code)).toEqual(['SAMPLING_START', 'DRILL_DONE', 'SCOOP_DONE', 'FLAG_DEPLOYED', 'SAMPLING_COMPLETE', 'OUTCOME'])
  expect(milestones.map(e => Math.round(e.t - milestones[0].t))).toEqual([0, 10, 24, 25, 30, 30])
  const replay = createLunarSimulation(config)
  replay.stepBy(5000)
  function checkReplay() {
    expect(replay.state).toEqual(sim.state)
    expect(replay.events).toEqual(sim.events)
    expect(replay.telemetry).toEqual(sim.telemetry)
    expect(replay.frame.sampling).toEqual(sim.frame.sampling)
  }
  checkReplay()
  replay.rewindTo(sim.state.touchdown!.t + 1)
  expect(replay.frame.padTiltOk).toBeUndefined()
  replay.stepBy(milestones[0].t + 5 - replay.state.t)
  expect(replay.state.phase).toBe('SURFACE_SAMPLING')
  expect(replay.frame.sampling).toMatchObject({ stage: 'DRILL', drillDepthM: 1 })
  replay.stepBy(12)
  expect(replay.frame.sampling).toMatchObject({ stage: 'SCOOP', armProgress: .5 })
  replay.stepBy(7.5)
  expect(replay.frame.sampling).toMatchObject({ stage: 'FLAG', flagProgress: .5, sampleGrams: 1731 })
  replay.skipSampling()
  checkReplay()
}, 15_000)

it.each(LUNAR_HDA_STRATEGIES.filter(s => s !== config.strategy))('%s 从 200 km 起飞行至展旗完成', strategy => {
  const sim = createLunarSimulation({ ...config, strategy })
  sim.stepBy(5000)
  expect(sim.outcome).toBe('SAFE_TOUCHDOWN')
  expect(sim.frame.padTiltRad!).toBeLessThan(4 * DEG)
  expect(sim.frame.sampling?.sampleGrams).toBe(1731)
  expect(sim.state.propellantKg).toBeGreaterThan(30)
}, 15_000)

it('起飞许可包含 8°，超过 12° 判为倾翻', () => {
  const state = createLunarSimulation(config).state
  const result = (angle: number) => lunarTerminalOutcome({
    ...state, attitude: Q.fromAxisAngle(V.create(1, 0, 0), angle * DEG),
    touchdown: { t: 0, verticalSpeed: 2, horizontalSpeed: 0 }, stableForS: 3,
  }, true, CHANGE5_SPEC)
  expect(result(8)).toBe('SAFE_TOUCHDOWN')
  expect(result(8.1)).toBe('PAD_TILT_EXCEEDED')
  expect(result(12)).toBe('PAD_TILT_EXCEEDED')
  expect(result(12.1)).toBe('TIP_OVER')
})

it('同地形 200 m 四策略均返回可显示的轨迹与发射台倾角', () => {
  const comparison = compareLunarStrategies(config)
  expect(comparison.terrainPreset).toBe('MONS_RUMKER_MARE')
  expect(comparison.results.map(r => r.strategy)).toEqual(LUNAR_HDA_STRATEGIES)
  for (const result of comparison.results) {
    expect(result.path.at(-1)).toEqual(result.landingPosition)
    expect(result.path.length).toBeGreaterThan(2)
    expect(result.outcome).toBe('SAFE_TOUCHDOWN')
    expect(result.padTiltDeg).toBeLessThan(4)
    expect(result.target?.safe).toBe(true)
  }
})

it('双载具分别选择鹊桥和直连 X 频段，近月羽流导致衰减', () => {
  const sim = createLunarSimulation(config)
  const link = computeLunarCommLink('CHANGE5', sim.frame, sim.state)
  expect(link).toMatchObject({ mode: 'DIRECT_DSN', status: 'LOCKED', band: 'X', signalDbm: -91 })
  expect(link.rttS).toBeCloseTo(2.56, 2)
  expect(link.oneWayS).toBeCloseTo(1.28, 2)
  expect(computeDirectDsnLink({ mainThrottle: 1, altitudeM: 5 })).toMatchObject({ status: 'PLUME_ATTEN', signalDbm: -94 })
  expect(computeLunarCommLink('CHANGE4', sim.frame, sim.state)).toMatchObject(computeQueqiaoLink(sim.frame, sim.state))
})

it('月面起飞缺省值、实际闹钟和 64× 上限，下降配置不带上升器字段', () => {
  expect(config).not.toHaveProperty('ascentGuidance')
  expect(ascent).toEqual(defaultLunarSimConfig('CE5_SURFACE_ASCENT'))
  expect(ascent).toMatchObject({ padTiltDeg: 2, launchAzimuthDeg: 90, ascentThrustBiasPct: 0,
    ascentGuidance: 'EXPLICIT_ADAPTIVE', initialPropellantKg: 400 })
  expect(lunarVehicleOfProfile(ascent.profile)).toBe('CHANGE5')
  const sim = createLunarSimulation({ ...ascent, timeScale: 128 })
  expect(sim.timeScale).toBe(64)
  expect(LUNAR_RATES[ascent.profile]).toEqual([.25, .5, 1, 2, 4, 8, 16, 32, 64])
  const alarms = lunarAlarms(sim.estimatedSchedule)
  expect(alarms.slice(0, 4).map(a => a.timeS)).toEqual([0, 3, 18, 48])
  expect(alarms[0].holdS).toBe(15)
  expect(alarms.at(-1)!.terminalHold).toBe(true)
})

it('标称分离、调平、步内精确关机和 20 s 验轨，分帧、双跑和跨阶段回退逐位相同', () => {
  const sim = createLunarSimulation(ascent)
  const initial = sim.state
  sim.stepBy(3)
  expect(sim.state).toEqual({ ...initial, t: 3, phase: 'ASCENT_VERTICAL' })
  expect(sim.frame.ascent?.separated).toBe(true)
  sim.stepBy(1)
  expect(sim.frame.ascent!.deflectorPlume).toBeGreaterThan(.8)
  sim.stepBy(14)
  expect(sim.frame.ascent!.deflectorPlume).toBe(0)
  expect(sim.frame.ascent!.levelResidualRad!).toBeLessThan(.01 * DEG)
  sim.stepBy(30)
  expect(sim.frame.ascent!.tGoS).toBeGreaterThan(290)
  sim.stepBy(400)
  expect(sim.outcome).toBe('ASCENT_INSERTION_OK')
  const f = sim.frame.ascent!
  expect(Math.abs(f.periluneM - 15_000)).toBeLessThan(500)
  expect(Math.abs(f.apoluneM - 180_000)).toBeLessThan(2000)
  expect(Math.abs(f.periluneM + f.apoluneM - 195_000)).toBeLessThan(.01)
  expect(f.inclinationErrRad).toBeLessThan(.05 * DEG)
  expect(sim.events.filter(e => e.code !== 'PHASE').map(e => e.code)).toEqual(['UNLOCK_IGNITION', 'VERTICAL_LEVELED',
    'PITCH_TURN_START', 'EXPLICIT_GUIDANCE_ENGAGED', 'MECO_ORBIT_INSERT', 'OUTCOME'])
  const replay = createLunarSimulation(ascent)
  replay.setPaused(false)
  replay.setTimeScale(64)
  while (!replay.outcome) replay.advance(1 / 30)
  const check = () => {
    expect(replay.state).toEqual(sim.state)
    expect(replay.frame.ascent).toEqual(f)
    expect(replay.events).toEqual(sim.events)
    expect(replay.telemetry).toEqual(sim.telemetry)
  }
  check()
  replay.rewindTo(sim.state.t - 20)
  expect(replay.state.phase).toBe('ASCENT_COAST')
  expect(replay.state.thrustN).toBe(0)
  expect(replay.frame.ascent!.apoluneM).toBeCloseTo(f.apoluneM, 3)
  replay.rewindTo(2.995)
  expect(replay.frame.ascent!.separated).toBe(false)
  replay.stepBy(500)
  check()
}, 15_000)

it.each([0, 2])('开环标称时间表在 %i° 下达标', padTiltDeg => {
  const sim = createLunarSimulation({ ...ascent, padTiltDeg, ascentGuidance: 'OPEN_LOOP_PITCH' })
  sim.stepBy(500)
  expect(sim.outcome).toBe('ASCENT_INSERTION_OK')
})

it.each([-5, -4, 0, 4, 5])('10° 倾斜与 %i%% 推力偏差下的闭环和开环对照', ascentThrustBiasPct => {
  const input = { ...ascent, padTiltDeg: 10, ascentThrustBiasPct }
  const adaptive = createLunarSimulation(input)
  const fixed = createLunarSimulation({ ...input, ascentGuidance: 'OPEN_LOOP_PITCH' })
  adaptive.stepBy(500)
  fixed.stepBy(500)
  expect(adaptive.outcome).toBe('ASCENT_INSERTION_OK')
  expect(Math.abs(adaptive.frame.ascent!.apoluneM - 180_000)).toBeLessThan(100)
  expect(Math.abs(fixed.frame.ascent!.apoluneM - 180_000)).toBeGreaterThan(3000)
  if (ascentThrustBiasPct) expect(fixed.outcome).toBe('ASCENT_INSERTION_FAILED')
})

it('倾角和推力偏差限制在实验范围内，非正东射向和提前耗尽均可复现', () => {
  const input = { ...ascent, padTiltDeg: 20, ascentThrustBiasPct: 7, launchAzimuthDeg: 37 }
  const sim = createLunarSimulation(input)
  expect(sim.config).toMatchObject({ padTiltDeg: 15, ascentThrustBiasPct: 5 })
  sim.stepBy(500)
  expect(sim.outcome).toBe('ASCENT_INSERTION_OK')
  const empty = createLunarSimulation({ ...input, ascentGuidance: 'OPEN_LOOP_PITCH', initialPropellantKg: 360 })
  empty.stepBy(500)
  expect(empty.outcome).toBe('PROPELLANT_EXHAUSTED')
  expect(empty.state.propellantKg).toBe(0)
})

it.each([100, 5000] as const)('%i m 交会切片在最大偏心、姿差下完成停泊、捕获和转移', rendezvousStartM => {
  const input = defaultChange5Config('CE5_ORBITAL_RENDEZVOUS')
  expect(input).toMatchObject({ rendezvousStartM: 100, rendezvousLateralOffsetM: 1.5, rendezvousAttitudeOffsetDeg: 4 })
  const sim = createLunarSimulation({ ...input, rendezvousStartM, rendezvousLateralOffsetM: 18, rendezvousAttitudeOffsetDeg: 15 })
  expect(sim.frame.rendezvous!.lateralErrorM).toBe(15)
  expect(sim.frame.rendezvous!.attitudeErrorRad).toBeCloseTo(15 * DEG)
  expect(lunarAlarms(sim.estimatedSchedule)[0]).toMatchObject({ timeS: 0, holdS: 15 })
  sim.stepBy(800)
  expect(sim.outcome).toBe('DOCKING_COMPLETE')
  const positions = sim.events.filter(e => e.code === 'HOLD_POINT').map(e => parseInt(e.reason[0]))
  expect(positions).toEqual(rendezvousStartM === 100 ? [100, 30, 18] : [5000, 1000, 100, 30, 18])
  const sensors = [...new Set(sim.telemetry.map(t => t.rendezvous!.sensor))]
  expect(sensors).toEqual([...(rendezvousStartM === 5000 ? ['MICROWAVE'] : []), 'LIDAR', 'OPTICAL', 'MECHANICAL'])
  expect(sim.frame.rendezvous).toMatchObject({ stage: 'COMPLETE', docked: true, transferMm: 626 })
  expect(sim.frame.rendezvous!.contact!.axialMps).toBeCloseTo(.15, 3)
  expect(sim.frame.rendezvous!.contact!.lateralM).toBeLessThan(.001)
  expect(sim.state.propellantKg).toBeGreaterThan(0)
  expect(sim.state.propellantKg).toBeLessThan(input.initialPropellantKg)
})

it('全流程继承落点和倾角，双跑、跨段回退和两次跳过保持动力学与日志逐位一致', () => {
  const config = defaultChange5Config()
  expect(config.profile).toBe('CE5_FULL_MISSION')
  const sim = createLunarSimulation(config)
  expect(sim.state.phase).toBe('ORBIT_COAST')
  expect(sim.frame.altitudeM).toBeCloseTo(200000, 5)
  const alarms = lunarAlarms(sim.estimatedSchedule)
  expect(alarms[0]).toMatchObject({ timeS: 0, holdS: 15 })
  expect(alarms.filter(e => e.label.startsWith('远程导引'))).toHaveLength(4)
  sim.stepBy(6000)
  expect(sim.outcome).toBe('DOCKING_COMPLETE')
  expect(sim.state.phase).toBe('MISSION_COMPLETE')
  const time = (code: string) => sim.events.find(e => e.code === code)!.t
  const phases = [...new Set(sim.telemetry.map(t => t.phase))]
  expect(phases.slice(-12)).toEqual(['SURFACE_SAMPLING', 'ASCENT_PREFLIGHT', 'ASCENT_VERTICAL', 'ASCENT_PITCH_TURN',
    'ASCENT_ORBIT_INSERT', 'ASCENT_COAST', 'LOR_FAR_PHASING', 'LOR_APPROACH', 'LOR_FINAL_CAPTURE', 'LOR_CLAW_LOCK',
    'LOR_SAMPLE_TRANSFER', 'MISSION_COMPLETE'])
  const order = ['DEORBIT_IGNITION', 'PDI_IGNITION', 'COARSE_SCAN', 'SCAN_100', 'FIRST_CONTACT', 'SAMPLING_START',
    'DRILL_DONE', 'SCOOP_DONE', 'FLAG_DEPLOYED', 'SAMPLING_COMPLETE', 'UNLOCK_IGNITION', 'EXPLICIT_GUIDANCE_ENGAGED',
    'MECO_ORBIT_INSERT', 'LOR_BURN', 'HOLD_POINT', 'CLAW_CAPTURE', 'CLAW_ALIGNED', 'CLAW_LOCKED', 'SAMPLE_TRANSFERRED']
  expect(order.map(time)).toEqual(order.map(time).sort((a, b) => a - b))
  expect(sim.events.filter(e => e.code === 'LOR_BURN')).toHaveLength(4)
  expect(time('CLAW_ALIGNED') - time('CLAW_CAPTURE')).toBeCloseTo(11, 8)
  expect(time('CLAW_LOCKED') - time('CLAW_CAPTURE')).toBeCloseTo(21, 8)
  expect(time('SAMPLE_TRANSFERRED') - time('CLAW_LOCKED')).toBeCloseTo(12, 8)
  expect(sim.frame.rendezvous!.transferMm).toBe(626)
  expect(sim.events.filter(e => e.code === 'SENSOR_HANDOVER').map(e => e.reason[1]))
    .toEqual(['Orbiter · MICROWAVE', 'Orbiter · LIDAR', 'Orbiter · OPTICAL', 'Orbiter · MECHANICAL'])
  const replay = createLunarSimulation(config)
  replay.setTimeScale(100)
  expect(replay.timeScale).toBe(64)
  replay.setPaused(false)
  while (!replay.outcome && replay.state.t < 6000) replay.advance(1 / 30)
  const check = () => {
    expect(replay.state).toEqual(sim.state)
    expect(replay.events).toEqual(sim.events)
    expect(isDeepStrictEqual(replay.telemetry, sim.telemetry)).toBe(true)
  }
  check()
  replay.rewindTo(time('CLAW_CAPTURE') + 6)
  expect(replay.frame.rendezvous!.stage).toBe('ALIGN')
  replay.stepBy(30)
  check()
  replay.rewindTo(time('SAMPLING_START') + 2)
  const pad = replay.frame
  expect(pad.padTiltOk).toBe(true)
  replay.skipSampling()
  expect(replay.frame.ascent).toMatchObject({ padPosition: pad.position, padAttitude: pad.attitude,
    guidanceMode: 'EXPLICIT_ADAPTIVE', padTiltRad: pad.padTiltRad })
  expect(replay.state.propellantKg).toBe(400)
  replay.stepBy(time('LOR_BURN') - replay.state.t + 1)
  expect(replay.state.phase).toBe('LOR_FAR_PHASING')
  replay.skipFarPhasing()
  expect(replay.frame.rendezvous).toMatchObject({ holdPointM: 100, farSkipped: true })
  replay.stepBy(300)
  check()
  replay.rewindTo(time('FIRST_CONTACT') - 10)
  replay.stepBy(1000)
  check()
}, 20000)
