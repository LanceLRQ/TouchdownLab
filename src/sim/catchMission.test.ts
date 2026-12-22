/**
 * 超重塔臂捕获端到端验收（docs/13 §7.10）。
 *
 * 默认跑标称与干重扫描（§7.6.3，节流下限推重比跨过 1 的两侧）。鲁棒性矩阵 18 组要跑好几
 * 分钟，按需开启：`CATCH_MATRIX=1 pnpm vitest run src/sim/catchMission.test.ts`。
 */

import { describe, expect, it } from 'vitest'
import type { FlightEvent, SimConfig } from '@/types'
import { CATCH_SETTLE_TIME_S, EARTH, TIMING, TOWER } from '@/core/constants'
import { MISSION_MILESTONE_TIMES } from '@/core/missionMilestones'
import { Q, V } from '@/core/math'
import { CATCH_LIMITS } from './catch'
import { SUPER_HEAVY_SPEC, superHeavyCatchConfig } from '@/vehicle/superHeavy'
import { createSimulation } from './simulation'

function fly(patch: Partial<SimConfig> = {}) {
  const sim = createSimulation({ ...superHeavyCatchConfig(), ...patch })
  while (sim.stopReason === null && sim.state.t < 900) sim.step()
  return sim
}

function eventTime(events: readonly FlightEvent[], label: string): number {
  const event = events.find((e) => e.label.startsWith(label))
  if (event === undefined) throw new Error(`没有事件 ${label}`)
  return event.t
}

describe('超重塔臂捕获 · 标称', () => {
  const sim = createSimulation(superHeavyCatchConfig())
  let beforeCatch = sim.derived
  let beforeAttitude = sim.state.q
  const switches: { t: number; nozzles: readonly number[] }[] = []
  function stepAndRecord() {
    const count = sim.actuator.enginesFiring
    sim.step()
    if (count !== sim.actuator.enginesFiring) {
      switches.push({ t: sim.state.t, nozzles: SUPER_HEAVY_SPEC.firingNozzles(sim.actuator.enginesFiring) })
    }
  }
  while (sim.stopReason === null && sim.state.phase !== 'CATCH' && sim.state.t < 900) {
    beforeCatch = sim.derived
    beforeAttitude = sim.state.q
    stepAndRecord()
  }
  const atCatch = sim.derived
  const contactAttitude = sim.state.q
  const carriageAtCatch = sim.catchMechanism!
  stepAndRecord()
  const firstBufferStep = sim.derived
  const carriageAtBufferStep = sim.catchMechanism!
  for (let i = 1; i < CATCH_SETTLE_TIME_S / TIMING.physicsDt; i++) stepAndRecord()
  const stopAtEndOfStroke = sim.stopReason
  const carriageAfterStroke = sim.catchMechanism!
  sim.stepBy(0.8)
  const outcome = sim.outcome!
  const events = sim.telemetry.events()

  it('按原标称时刻捕获，第三舵在接触前后和缓冲结束时均背向北侧塔架', () => {
    expect(eventTime(events, 'Catch')).toBeCloseTo(MISSION_MILESTONE_TIMES.SH_CATCH.CATCH, 3)
    const azimuth = SUPER_HEAVY_SPEC.gridFin.azimuths![2]!
    for (const sample of [beforeCatch, atCatch, firstBufferStep, sim.derived]) {
      const { nose, belly } = sample.targetEnuFrame!
      const north = V.cross(belly, nose).y * Math.cos(azimuth) + belly.y * Math.sin(azimuth)
      expect(north).toBeLessThan(-0.99)
    }
  })

  it('判决 CAUGHT，锁止当步与缓冲期间均贴合导轨，停稳后结束仿真', () => {
    expect(sim.stopReason).toBe('CATCH')
    expect(stopAtEndOfStroke).toBeNull()
    expect(sim.catchMechanism!.carriageHeight).toBe(carriageAfterStroke.carriageHeight)
    expect(sim.actuator.enginesFiring).toBe(0)
    expect(sim.actuator.throttleActual).toBe(0)
    expect(V.length(V.sub(Q.rotate(sim.state.q, sim.state.w), V.create(0, 0, EARTH.rotationRate)))).toBeLessThan(1e-8)
    expect(outcome.verdict).toBe('CAUGHT')
    expect(Math.abs(outcome.catchOffset!.closing)).toBeLessThan(CATCH_LIMITS.closingOffset)
    expect(Math.abs(outcome.catchOffset!.alongArm)).toBeLessThan(CATCH_LIMITS.alongArmOffset)
    expect(Math.abs(outcome.verticalSpeed)).toBeLessThan(CATCH_LIMITS.softVerticalSpeed)
    expect(outcome.horizontalSpeed).toBeLessThan(CATCH_LIMITS.softHorizontalSpeed)
    expect(outcome.tiltAngle).toBeLessThan(CATCH_LIMITS.softTilt)
    expect(outcome.propellantRemaining).toBeGreaterThan(0)

    expect(carriageAtCatch.armOpenAngle).toBe(0)
    expect(atCatch.verticalSpeed).toBeCloseTo(outcome.verticalSpeed, 6)
    expect(Math.abs(firstBufferStep.verticalSpeed - outcome.verticalSpeed)).toBeLessThan(0.02)
    expect(V.length(V.sub(atCatch.enuVelocity, beforeCatch.enuVelocity))).toBeLessThan(0.05)
    const expected = V.add(beforeCatch.enuPosition, V.scale(beforeCatch.enuVelocity, TIMING.physicsDt))
    expect(V.length(V.sub(atCatch.enuPosition, expected))).toBeLessThan(1e-4)
    expect(Q.angle(Q.error(beforeAttitude, contactAttitude))).toBeLessThan(0.001)
    expect(sim.derived.enuPosition.x).toBeCloseTo(0, 9)
    expect(firstBufferStep.enuPosition.z).toBeLessThan(atCatch.enuPosition.z)
    // 高侧销刚越面时，纵向离散误差不超过一个物理步。
    for (const [sample, arms] of [[atCatch, carriageAtCatch], [firstBufferStep, carriageAtBufferStep]] as const) {
      const { nose, belly } = sample.targetEnuFrame!
      const halfSpan = (TOWER.armClosedGap + TOWER.catchRailWidth) / 2
      const topPin = sample.enuPosition.z + SUPER_HEAVY_SPEC.catchPinHeight! * nose.z + Math.abs(V.cross(nose, belly).z) * halfSpan
      expect(Math.abs(topPin + TOWER.catchPlaneHeight - arms.carriageHeight))
        .toBeLessThan(CATCH_LIMITS.softVerticalSpeed * TIMING.physicsDt)
    }
    expect(sim.state.t - eventTime(events, 'Catch')).toBeCloseTo(2, 3)
    expect(sim.derived.enuPosition.z).toBeCloseTo(-0.8, 8)
    expect(sim.derived.groundSpeed).toBeCloseTo(0, 8)
    expect(sim.derived.pitch).toBeCloseTo(Math.PI / 2, 9)
    expect(sim.stepBy(TIMING.physicsDt)).toBe(0)
  })

  it('阶段依次经过超重的转移表', () => {
    const labels = events.map((e) => e.label)
    expect(labels).toEqual([
      'Liftoff',
      'Pitch Kick',
      'Gravity Turn',
      'MECO',
      'Hot Staging',
      'Flip Maneuver Start',
      'Boostback Burn Ignition',
      'Coast Start',
      'Aero Descent Start',
      'Landing Burn Ignition',
      'Catch - CAUGHT',
    ])
  })

  it('MECO、热分离、着陆点火、捕获时刻与 Flight 5 参考时间线相差 ±20% 内（§3.6）', () => {
    const within = (t: number, reference: number) => Math.abs(t / reference - 1)
    expect(within(eventTime(events, 'MECO'), 153)).toBeLessThan(0.2)
    expect(within(eventTime(events, 'Hot Staging'), 161)).toBeLessThan(0.2)
    expect(within(eventTime(events, 'Landing Burn Ignition'), 393)).toBeLessThan(0.2)
    expect(within(eventTime(events, 'Catch'), 416)).toBeLessThan(0.2)
  })

  it('MECO 时剩余推进剂在 8%~15%（§7.2 回收预算）', () => {
    const meco = events.find((e) => e.label === 'MECO')!
    // 事件快照只有总质量：减去干重与仍挂着的上面级
    const upper = 120_000 + 1_600_000 + 20_000
    const fraction = (meco.snapshot.mass - 250_000 - upper) / 3_650_000
    expect(fraction).toBeGreaterThan(0.08)
    expect(fraction).toBeLessThan(0.15)
  })

  it('倒退末段 15 s 再播放，实发喷口切换、接触事件与判决重现', () => {
    const end = sim.state.t
    const expectedEvents = events.map(({ t, label }) => ({ t, label }))
    const expectedSwitches = switches.filter(({ t }) => t > end - 15)
    expect(expectedSwitches.length).toBeGreaterThan(0)
    expect(sim.rewindTo(end - 15).rewound).toBe(true)
    switches.length = 0
    while (!sim.stopReason && sim.state.t < end + TIMING.physicsDt) stepAndRecord()
    expect(sim.outcome).toEqual(outcome)
    expect(sim.telemetry.events().map(({ t, label }) => ({ t, label }))).toEqual(expectedEvents)
    expect(switches).toEqual(expectedSwitches)
  })
})

describe('超重塔臂捕获 · 干重扫描（§7.6.3）', () => {
  // 220 t：节流下限推重比远大于 1；300 t：捕获时推重比小于 1，能悬停
  for (const dryMass of [220_000, 250_000, 275_000, 300_000]) {
    // 单次飞行约 2 s，全量并行跑时会慢到默认 5 s 超时之外
    it(`干重 ${dryMass / 1000} t：CAUGHT`, () => {
      expect(fly({ dryMass }).outcome?.verdict).toBe('CAUGHT')
    }, 60_000)
  }
})

describe.runIf(process.env.CATCH_MATRIX === '1')('超重塔臂捕获 · 鲁棒性矩阵（§7.10）', () => {
  it.each([{ catchDivertOffset: 0 }, { catchDivertOffset: 40 }, { catchSwitchSpeed: 45 }, { catchSwitchSpeed: 75 }])(
    '单参数边界 %o 仍软捕获', patch => {
      expect(fly(patch).outcome?.verdict).toBe('CAUGHT')
    }, 60_000,
  )
  it('风 0/10 m/s（装订 0.8）× 推力 ±3% × 干重 ±5%：无撞塔撞臂，夹住占比 ≥ 80%', () => {
    const verdicts: string[] = []
    for (const windSpeed of [0, 10]) {
      for (const thrustScale of [0.97, 1, 1.03]) {
        for (const dry of [0.95, 1, 1.05]) {
          const wind = windSpeed > 0 ? { windEnabled: true, windSpeed, windEstimateScale: 0.8 } : {}
          verdicts.push(fly({ ...wind, thrustScale, dryMass: 250_000 * dry }).outcome!.verdict)
        }
      }
    }
    const caught = verdicts.filter((v) => v === 'CAUGHT' || v === 'HARD_CATCH').length
    expect(verdicts.filter((v) => v === 'TOWER_STRIKE' || v === 'ARM_STRIKE')).toEqual([])
    expect(caught / verdicts.length).toBeGreaterThanOrEqual(0.8)
    expect(verdicts.filter(v => v === 'CAUGHT')).toHaveLength(18)
  }, 1_800_000)
})
