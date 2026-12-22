import { expect, it } from 'vitest'
import { BOOSTER_CATCH_PIN_HEIGHT, TIMING, TOWER } from '@/core/constants'
import { armInnerHalfGap } from '@/core/towerGeometry'
import { createCatchState, updateCatch } from '@/sim/catch'
import { SUPER_HEAVY_SPEC as booster } from '@/vehicle/superHeavy'
import { attitudeToThreeQuaternion } from './adapters'
import { b23NozzleDemo, SH_CATCH_T, starshipDemo, superHeavyDemo } from './demoStarship'
import { sampleCurve, type Keyframe } from './demoCurves'

const dt = TIMING.physicsDt

it.each([superHeavyDemo, b23NozzleDemo])('超重演示 %# 翻转反向制动、返场滚转和滑行点喷均可回拨', demo => {
  const at = (t: number) => demo.sample(t).actuator
  expect(at(140).rcsTorque.z).toBeLessThan(0)
  expect(at(142).rcsTorque.z).toBeGreaterThan(0)
  expect(at(160).rcsTorque.x).toBeLessThan(0)
  expect(at(175).rcsTorque.x).toBeGreaterThan(0)
  expect(at(191).rcsFiring).toBe(true)
  const puff = at(250.1)
  expect(puff.rcsFiring).toBe(true)
  expect(puff.rcsTorque.y).toBeLessThan(0)
  expect(puff.rcsTorque.z).toBeLessThan(0)
  expect(at(251).rcsFiring).toBe(false)
  expect(at(252.1).rcsFiring).toBe(true)
  expect(at(312.9).rcsFiring).toBe(true)
  for (const t of [0, 138, 350, SH_CATCH_T]) {
    expect(at(t).rcsFiring).toBe(false)
    expect(at(t).rcsTorque).toEqual({ x: 0, y: 0, z: 0 })
  }
  expect(at(250.1)).toEqual(puff)
})

it.each([superHeavyDemo, b23NozzleDemo])('超重演示 %# 合臂时平滑回正栅格舵，闭合后保持中立', (demo) => {
  const start = SH_CATCH_T - 5
  const initial = demo.sample(start).actuator.gridfinActual
  expect(Math.max(...initial.map(Math.abs))).toBeGreaterThan(0.15)
  let previous = initial
  let maxRate = 0
  let closedPeak = 0
  for (let i = 1; i <= 7 / dt; i++) {
    const { actuator, mechanism } = demo.sample(start + i * dt)
    const angles = actuator.gridfinActual
    for (let j = 0; j < booster.gridFin.count; j++) {
      maxRate = Math.max(maxRate, Math.abs(angles[j]! - previous[j]!) / dt)
      if (mechanism.armOpenAngle === 0) closedPeak = Math.max(closedPeak, Math.abs(angles[j]!))
    }
    previous = angles
  }
  expect(maxRate).toBeLessThanOrEqual(booster.gridFin.rate)
  expect(closedPeak).toBe(0)
  expect(demo.sample(start).actuator.gridfinActual).toEqual(initial)
})

it('B23 只回放观测到的喷口位置，沿用标称轨迹且不污染标称机组', () => {
  const stop = SH_CATCH_T
  for (const [t, indices] of [
    [stop - 23.101, []],
    [stop - 23.1, [0, 1]],
    [stop - 22.971, [0, 1]],
    [stop - 22.97, [0, 1, 4, 8, 10, 12]],
    [stop - 22.901, [0, 1, 4, 8, 10, 12]],
    [stop - 22.9, [0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]],
    [stop - 17.401, [0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]],
    [stop - 17.4, [0, 1, 3, 6, 7, 10, 11]],
    [stop - 17.301, [0, 1, 3, 6, 7, 10, 11]],
    [stop - 17.3, [0, 1, 3, 6, 10]],
    [stop - 3.4, [0, 1]],
    [stop, []],
  ] as const) {
    const nominal = superHeavyDemo.sample(t)
    const replay = b23NozzleDemo.sample(t)
    expect(replay.actuator).toMatchObject({ activeNozzles: indices, enginesFiring: indices.length })
    expect(replay.actuator.throttleActual > 0).toBe(indices.length > 0)
    expect(replay.derived).toEqual(nominal.derived)
    expect(superHeavyDemo.sample(t).actuator).toEqual(nominal.actuator)
  }
})

it('旧演示在 T+413.82 s 从闭合轴外侧撞臂', () => {
  const capture = createCatchState(booster)
  const east: Keyframe[] = [[340, 6000], [396, 120], [412, 18], [418, 0]]
  const height: Keyframe[] = [[340, 22_000], [396, 1100], [410, 160], [418, TOWER.catchPlaneHeight]]
  for (let i = 0; i <= 23 / dt; i++) {
    const t = 395 + i * dt
    const { state, derived } = superHeavyDemo.sample(t)
    const x = sampleCurve(east, t)
    const h = sampleCurve(height, t) - TOWER.catchPlaneHeight
    const pitch = sampleCurve([[340, 80], [396, 88], [418, 90]], t) * Math.PI / 180
    const vx = (sampleCurve(east, t + 0.05) - x) / 0.05
    const vz = (sampleCurve(height, t + 0.05) - TOWER.catchPlaneHeight - h) / 0.05
    updateCatch(capture, booster, { ...state, phase: t < 396 ? 'AERO_DESCENT' : 'LANDING_BURN', mProp: 1 }, {
      ...derived, terminalHeight: h, enuPosition: { x, y: 0, z: h },
      enuVelocity: { x: vx, y: 0, z: vz }, verticalSpeed: vz,
      pitch, yaw: Math.PI / 2, targetEnuFrame: undefined,
    }, dt)
    if (capture.verdict) {
      expect(t).toBeCloseTo(413.82, 3)
      expect(x).toBeCloseTo(14.04, 2)
      expect(h).toBeCloseTo(66.72, 2)
      break
    }
  }
  expect(capture.verdict).toBe('ARM_STRIKE')
})

it('标称演示按闭环实测时序分段返场、减机和关机', () => {
  expect(superHeavyDemo.sample(138).state.phase).toBe('HOT_STAGING')
  for (const [t, count] of [
    [100, 33], [135.9, 5], [148.4, 13], [157.8, 33], [166.8, 13], [177.7, 3], [187.495, 0],
    [370.1, 13], [374, 5], [381.7, 3], [SH_CATCH_T, 3], [400.95, 0],
  ]) {
    const { actuator } = superHeavyDemo.sample(t)
    expect(actuator.enginesFiring).toBe(count)
    expect(actuator.throttleActual > 0).toBe(count > 0)
  }
})

it('超重演示着陆持续减速，通过独立的夹臂判定，按接触速度进入缓冲', () => {
  const capture = createCatchState(booster)
  let maxArmError = 0
  let minClearance = Infinity
  let previousSpeed = Infinity
  for (let i = Math.ceil(31 / dt); i >= 0; i--) {
    const t = SH_CATCH_T - i * dt
    const { state, derived, mechanism } = superHeavyDemo.sample(t)
    // 演示不模拟耗料，接触前保持燃烧阶段，不使用脚本的 CATCH 判决。
    updateCatch(capture, booster, { ...state, phase: 'LANDING_BURN', mProp: 1 }, derived, dt)
    maxArmError = Math.max(maxArmError, Math.abs(capture.arms.armOpenAngle - mechanism.armOpenAngle))
    if (derived.terminalHeight <= BOOSTER_CATCH_PIN_HEIGHT) {
      const { nose, belly } = derived.targetEnuFrame!
      expect(Math.abs(nose.y * belly.z - nose.z * belly.y)).toBeGreaterThan(0.99)
      const railX = derived.enuPosition.x + nose.x * (BOOSTER_CATCH_PIN_HEIGHT - derived.terminalHeight) / nose.z
      minClearance = Math.min(minClearance, armInnerHalfGap(mechanism.armOpenAngle) -
        Math.abs(railX) - booster.diameter / 2)
    }
    if (state.phase === 'LANDING_BURN') {
      const descent = -derived.verticalSpeed
      expect(descent).toBeGreaterThan(0)
      expect(descent).toBeLessThanOrEqual(previousSpeed + 0.001)
      previousSpeed = descent
    }
    if (i > 0) expect(capture.verdict).toBeNull()
  }
  expect(maxArmError).toBeLessThanOrEqual(TOWER.armMaxOpenAngle * dt / TOWER.armCloseTime)
  expect(minClearance).toBeGreaterThan(0)
  expect(capture.verdict).toBe('CAUGHT')
  const before = superHeavyDemo.sample(SH_CATCH_T - dt).derived.verticalSpeed
  expect(before).toBeCloseTo(-0.65, 1)
  expect(Math.abs(before - superHeavyDemo.sample(SH_CATCH_T).derived.verticalSpeed)).toBeLessThan(0.02)
  expect(superHeavyDemo.sample(SH_CATCH_T + 1.2).derived.verticalSpeed).toBeCloseTo(0, 6)
})

const shipIgnition = 1012.5
it('飞船演示在约 1 km 翻转，侧倾后回正，点火 17.5 s 后捕获', () => {
  for (const [t, count] of [
    [shipIgnition - dt, 0], [shipIgnition, 3], [1022.5 - dt, 3], [1022.5, 2],
    [1028.5 - dt, 2], [1028.5, 1], [1030 - dt, 1], [1030, 0],
  ]) {
    const { actuator } = starshipDemo.sample(t)
    expect(actuator.enginesFiring).toBe(count)
    expect(actuator.throttleActual > 0).toBe(count > 0)
  }
  const at = (t: number) => starshipDemo.sample(t).derived
  expect(at(shipIgnition).altitude).toBeCloseTo(1000, -1)
  expect(at(shipIgnition + 4.5).pitch * 180 / Math.PI).toBeGreaterThan(88)
  expect(at(shipIgnition + 7).pitch * 180 / Math.PI).toBeCloseTo(70)
  expect(at(1030).pitch * 180 / Math.PI).toBeCloseTo(90)
  let previous = at(shipIgnition)
  for (let frame = 1; frame <= 17.5 * 30; frame++) {
    const next = at(shipIgnition + frame / 30)
    expect(next.altitude).toBeLessThan(previous.altitude)
    const q = attitudeToThreeQuaternion(previous.pitch, previous.yaw, previous.roll)
    expect(q.angleTo(attitudeToThreeQuaternion(next.pitch, next.yaw, next.roll))).toBeLessThan(2 * Math.PI / 180)
    previous = next
  }
})

it('飞船翻转时收拢襟翼，RCS 先微调、再大幅机动和反向制动', () => {
  const at = (elapsed: number) => starshipDemo.sample(shipIgnition + elapsed).actuator
  expect(at(-2).rcsFiring).toBe(false)
  expect(at(-1.9).rcsFiring).toBe(true)
  expect(at(-1).rcsFiring).toBe(false)
  expect(at(1).rcsTorque.y).toBeGreaterThan(0)
  expect(at(4).rcsTorque.y).toBeLessThan(0)
  expect(at(5).rcsFiring).toBe(false)
  expect(at(0).flapActual).toEqual([55, 55, 75, 75].map(angle => angle * (Math.PI / 180)))
  expect(at(4).flapActual).toEqual([5, 5, 20, 20].map(angle => angle * (Math.PI / 180)))
  for (const [i, angle] of at(-dt).flapActual!.entries()) expect(angle).toBeCloseTo(at(0).flapActual![i], 4)
})
