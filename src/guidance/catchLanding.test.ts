import { describe, expect, it } from 'vitest'
import type { DerivedState, EnvironmentModel, VehicleState } from '@/types'
import { STARBASE_SITES } from '@/core/constants'
import { DEG, Q, V } from '@/core/math'
import { superHeavyCatchConfig } from '@/vehicle/superHeavy'
import { starshipCatchConfig } from '@/vehicle/starship'
import { CATCH_ARRIVAL_SPEED, CATCH_FINAL_DECEL, catchDivertPoint, catchSwitchHeight, createCatchBurnGuidance } from './catchLanding'
import { approximateFrames, type GuidanceContext } from './predictor'

const ENV: EnvironmentModel = {
  gravityMagnitude: () => 9.81,
  dragAcceleration: () => 0,
  atmosphere: () => ({ density: 1.225, pressure: 101_325, temperature: 288, speedOfSound: 340 }),
  wind: () => ({ x: 0, y: 0, z: 0 }),
}

function makeCtx(): GuidanceContext {
  return { env: ENV, config: superHeavyCatchConfig(), targetSite: STARBASE_SITES.catch, frames: approximateFrames }
}

const STATE: VehicleState = {
  t: 0,
  r: { x: 0, y: 0, z: 0 },
  v: { x: 0, y: 0, z: 0 },
  q: { w: 1, x: 0, y: 0, z: 0 },
  w: { x: 0, y: 0, z: 0 },
  mProp: 30_000,
  mRcs: 1_000,
  phase: 'LANDING_BURN',
}

function derived(o: { h: number; vz: number; x?: number; y?: number; vx?: number; vy?: number; mass?: number }): DerivedState {
  return {
    altitude: o.h + STARBASE_SITES.catch.elevation,
    terminalHeight: o.h,
    downrange: 0,
    speed: Math.abs(o.vz),
    groundSpeed: Math.abs(o.vz),
    verticalSpeed: o.vz,
    mach: 0,
    dynamicPressure: 0,
    axialAccel: 0,
    aoa: 0,
    mass: o.mass ?? 290_000,
    airDensity: 1.225,
    pitch: Math.PI / 2,
    yaw: 0,
    roll: 0,
    enuPosition: { x: o.x ?? 0, y: o.y ?? 0, z: o.h },
    enuVelocity: { x: o.vx ?? 0, y: o.vy ?? 0, z: o.vz },
    comOffset: 30,
    inertia: { x: 1e7, y: 1e8, z: 1e8 },
  }
}

describe('塔臂捕获着陆律（docs/13 §7.5）', () => {
  it('初始腹向更接近南侧时，超重仍将腹轴对准北侧，飞船保留最近朝向', () => {
    const ctx = makeCtx()
    const up = ctx.frames.enuVectorToEci(V.create(0, 0, 1), ctx.targetSite, 0)
    const north = ctx.frames.enuVectorToEci(V.create(0, 1), ctx.targetSite, 0)
    const q = Q.multiply(Q.fromVectors(V.create(1), up), Q.fromAxisAngle(V.create(1), Math.PI))
    const belly = V.create(0, 0, 1)
    expect(V.dot(Q.rotate(q, belly), north)).toBeLessThan(0)
    for (const [config, sign] of [[ctx.config, 1], [starshipCatchConfig(), -1]] as const) {
      const guidance = createCatchBurnGuidance({ ...ctx, config })
      const d = derived({ h: 1500, vz: -200, y: -config.catchDivertOffset })
      guidance.compute({ ...STATE, q }, d)
      const command = guidance.compute({ ...STATE, q, t: 10 }, d)
      expect(V.dot(Q.rotate(command.qCmd, belly), north)).toBeCloseTo(sign, 8)
    }
  })

  it.each([
    { x: 5, vx: -1.5, descend: true },
    { x: 5, vx: 1.5, descend: false },
    { x: 100, vx: -5, descend: false },
  ])('飞船横向剩余收敛时间决定是否等待：x=$x、vx=$vx', ({ x, vx, descend }) => {
    const ctx = { ...makeCtx(), config: starshipCatchConfig() }
    const guidance = createCatchBurnGuidance(ctx, { finalDecel: 2, lowMaxTilt: 30 * DEG,
      lateralPositionGain: .3, lateralVelocityGain: .3, lateralCapture: true })
    const command = guidance.compute(STATE, derived({ h: 50, vz: -.5, x, vx, mass: 130000 }))
    // 余下下降时间内能收敛时允许下降；远距或正在远离时仍留在夹臂上方。
    expect(command.aCmd.z < ENV.gravityMagnitude(50)).toBe(descend)
  })

  it('低档段起点高度：以参考减速度从切换速度降到到达速度恰好走完', () => {
    const h = catchSwitchHeight(60)
    expect(h).toBeCloseTo((60 ** 2 - CATCH_ARRIVAL_SPEED ** 2) / (2 * CATCH_FINAL_DECEL), 9)
    expect(h).toBeGreaterThan(550)
    expect(h).toBeLessThan(650)
  })

  it.each([
    { h: 210, mass: 135000, x: 0, vx: 0, rollRate: 0 },
    { h: 250, mass: 145000, x: 0, vx: 0, rollRate: 0 },
    { h: 250, mass: 135000, x: 30, vx: 0, rollRate: 0 },
    { h: 250, mass: 135000, x: 0, vx: 10, rollRate: 0 },
    { h: 250, mass: 135000, x: 0, vx: 0, rollRate: 10 },
  ])('飞船仅在双机交接时选择推迟制动，快照恢复选择：%o', ({ rollRate, ...entry }) => {
    const guidance = createCatchBurnGuidance({ ...makeCtx(), config: starshipCatchConfig() },
      { finalDecel: 5.1, lateralCapture: true })
    const before = guidance.exportSnapshot()
    const aligned = derived({ h: 120, vz: -32, mass: 130000 })
    guidance.compute(STATE, derived({ h: 250, vz: -51, mass: 135000 }))
    const direct = guidance.exportSnapshot()
    const braking = guidance.compute(STATE, aligned).aCmd.z
    guidance.restoreSnapshot(before)
    guidance.compute({ ...STATE, w: V.create(rollRate * DEG) }, derived({ ...entry, vz: -51 }))
    expect(guidance.compute(STATE, aligned).aCmd.z).toBeGreaterThan(braking)
    guidance.restoreSnapshot(direct)
    expect(guidance.compute(STATE, aligned).aCmd.z).toBe(braking)
  })

  it('飞船从双机减到单机，速度回升不重启，恢复快照后重现切换', () => {
    const guidance = createCatchBurnGuidance({ ...makeCtx(), config: starshipCatchConfig() })
    const count = (vz: number) => guidance.compute(STATE, derived({ h: 30, vz, mass: 130000 })).engineCount
    expect(count(-32)).toBe(2)
    const snapshot = guidance.exportSnapshot()
    expect(count(-7)).toBe(1)
    expect(count(-10)).toBe(1)
    guidance.restoreSnapshot(snapshot)
    expect(count(-10)).toBe(2)
    expect(count(-7)).toBe(1)
  })

  it.each([
    { h: 68, vz: -5.7, x: -7.4, vx: 1.94 },
    { h: 74, vz: -7.9, x: 2.8, vx: -3 },
  ])('飞船单机横穿闭合轴时，先在臂顶上方减速再恢复下降：%o', entry => {
    const guidance = createCatchBurnGuidance({ ...makeCtx(), config: starshipCatchConfig() },
      { finalDecel: 5.1, lateralPositionGain: .3, lateralVelocityGain: .3, lateralCapture: true })
    const crossing = guidance.compute(STATE, derived({ ...entry, mass: 130000 }))
    const aligned = guidance.compute(STATE, derived({ ...entry, x: 0, vx: 0, mass: 130000 }))
    expect(crossing.engineCount).toBe(1)
    expect(crossing.aCmd.z).toBeGreaterThan(ENV.gravityMagnitude(entry.h))
    expect(aligned.aCmd.z).toBeLessThan(ENV.gravityMagnitude(entry.h))
  })

  it('飞船在捕获面上方已经减速过度时，单机收油恢复下降', () => {
    const guidance = createCatchBurnGuidance({ ...makeCtx(), config: starshipCatchConfig() },
      { finalDecel: 2.4, lateralCapture: true })
    const command = guidance.compute(STATE, derived({ h: .5, vz: -.5, mass: 126000 }))
    expect(command.engineCount).toBe(1)
    expect(command.aCmd.z).toBeLessThan(ENV.gravityMagnitude(.5))
  })

  it('超重按 13 → 5 → 3 减机，恢复五机快照后不会因速度反弹升档', () => {
    const guidance = createCatchBurnGuidance(makeCtx())
    expect(guidance.compute(STATE, derived({ h: 1500, vz: -200 })).engineCount).toBe(13)
    expect(guidance.compute(STATE, derived({ h: 1200, vz: -150, x: 300 })).engineCount).toBe(5)
    const snapshot = guidance.exportSnapshot()
    expect(guidance.compute(STATE, derived({ h: 600, vz: -59 })).engineCount).toBe(3)
    guidance.restoreSnapshot(snapshot)
    expect(guidance.compute(STATE, derived({ h: 1190, vz: -158, x: 295 })).engineCount).toBe(5)
    expect(guidance.compute(STATE, derived({ h: 600, vz: -59 })).engineCount).toBe(3)
    expect(guidance.compute(STATE, derived({ h: 590, vz: -80 })).engineCount).toBe(3)
  })

  it('偏置横移：剩余时间多时瞄准塔外侧偏置点，箭体在偏置点上方就不再横向加速', () => {
    const guidance = createCatchBurnGuidance(makeCtx())
    const aim = catchDivertPoint(superHeavyCatchConfig().catchDivertOffset)
    const cmd = guidance.compute(STATE, derived({ h: 1500, vz: -200, x: aim.x, y: aim.y }))
    expect(Math.hypot(cmd.aCmd.x, cmd.aCmd.y)).toBeLessThan(1e-9)
  })

  it('低档段箭体比参考剖面慢太多、节流下限会在空中停住时熄火滑行，追上剖面再点火', () => {
    const guidance = createCatchBurnGuidance(makeCtx())
    // 先切到低档
    guidance.compute(STATE, derived({ h: 800, vz: -50 }))
    // 400 m 高只剩 10 m/s：3 台节流下限会在空中刹停
    expect(guidance.compute(STATE, derived({ h: 400, vz: -10 })).engineCount).toBe(0)
    // 下降率追上参考剖面（约 49 m/s）后重新点火
    expect(guidance.compute(STATE, derived({ h: 300, vz: -50 })).engineCount).toBe(3)
  })

  it('到达前最后 1.5 s 只求竖直：横向指令归零', () => {
    const guidance = createCatchBurnGuidance(makeCtx())
    guidance.compute(STATE, derived({ h: 300, vz: -40 }))
    const cmd = guidance.compute(STATE, derived({ h: 2, vz: -4, x: 0.8, vx: 0.5 }))
    expect(cmd.engineCount).toBe(3)
    expect(V.length(V.create(cmd.aCmd.x, cmd.aCmd.y, 0))).toBe(0)
  })

  it('超重低档按装订侧风反向补偿，扶正阶段停止补偿', () => {
    const ctx = makeCtx()
    const env = { ...ctx.env, wind: () => V.create(8, -4, 0) }
    const guidance = createCatchBurnGuidance({ ...ctx, env })
    const cmd = guidance.compute(STATE, derived({ h: 150, vz: -30 }))
    expect(cmd.aCmd.x).toBeLessThan(0)
    expect(cmd.aCmd.y).toBeCloseTo(-cmd.aCmd.x / 2)
    expect(guidance.compute(STATE, derived({ h: 2, vz: -4 })).aCmd.x).toBe(0)
  })

  it('低档段推力倾角不超过 10°', () => {
    const guidance = createCatchBurnGuidance(makeCtx())
    guidance.compute(STATE, derived({ h: 300, vz: -40 }))
    const cmd = guidance.compute(STATE, derived({ h: 200, vz: -35, x: 80, vx: 10 }))
    const tilt = Math.atan2(Math.hypot(cmd.aCmd.x, cmd.aCmd.y), cmd.aCmd.z)
    expect(tilt).toBeLessThanOrEqual((10 * Math.PI) / 180 + 1e-9)
  })
})
