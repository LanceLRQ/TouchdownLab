import { expect, it } from 'vitest'
import { BOOSTER_CATCH_PIN_HEIGHT, TIMING, TOWER } from '@/core/constants'
import { armInnerHalfGap } from '@/core/towerGeometry'
import { createCatchState, updateCatch } from '@/sim/catch'
import { SUPER_HEAVY_SPEC as booster } from '@/vehicle/superHeavy'
import { superHeavyDemo } from './demoStarship'
import { sampleCurve, type Keyframe } from './demoCurves'

const dt = TIMING.physicsDt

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

it('超重演示从热分离到捕获，着陆持续减速且通过独立的夹臂判定', () => {
  expect(superHeavyDemo.sample(161).state.phase).toBe('HOT_STAGING')
  const capture = createCatchState(booster)
  let maxArmError = 0
  let minClearance = Infinity
  let previousSpeed = Infinity
  for (let i = 0; i <= 23 / dt; i++) {
    const t = 395 + i * dt
    const { state, derived, mechanism } = superHeavyDemo.sample(t)
    // 演示不模拟耗料，接触前保持燃烧阶段，不使用脚本的 CATCH 判决。
    updateCatch(capture, booster, { ...state, phase: 'LANDING_BURN', mProp: 1 }, derived, dt)
    maxArmError = Math.max(maxArmError, Math.abs(capture.arms.armOpenAngle - mechanism.armOpenAngle))
    if (derived.terminalHeight <= BOOSTER_CATCH_PIN_HEIGHT) {
      const { nose, belly } = derived.targetEnuFrame!
      expect(Math.abs(nose.y * belly.z - nose.z * belly.y)).toBeCloseTo(1, 6)
      minClearance = Math.min(minClearance, armInnerHalfGap(mechanism.armOpenAngle) -
        Math.abs(derived.enuPosition.x) - booster.diameter / 2)
    }
    if (t >= 396 && t < 418) {
      const descent = -derived.verticalSpeed
      expect(descent).toBeGreaterThan(0)
      expect(descent).toBeLessThanOrEqual(previousSpeed + 0.001)
      previousSpeed = descent
    }
    if (t < 418) expect(capture.verdict).toBeNull()
  }
  expect(maxArmError).toBeLessThanOrEqual(TOWER.armMaxOpenAngle * dt / TOWER.armCloseTime)
  expect(minClearance).toBeGreaterThan(0)
  expect(capture.verdict).toBe('CAUGHT')
})
