/**
 * 超重 / 飞船的演示轨迹（docs/13 §6.7 外观验收）。与 demo.ts 的猎鹰 9 号轨迹一样
 * 不依赖仿真层：脚本化地给出位姿、发动机、栅格翼 / 襟翼与发射塔机构状态，只为让
 * 渲染层的全部动作过一遍，数值不作为物理事实。
 */

import type { ActuatorState, CatchMechanismState, DerivedState, EngineCount, Phase, VehicleState } from '@/types'
import { SHIP_CATCH_PIN_HEIGHT, TIMING, TOWER } from '@/core/constants'
import { smoothstep } from '@/core/math'
import { MISSION_MILESTONE_TIMES } from '@/core/missionMilestones'
import { rcsMaxTorquePerAxis } from '@/vehicle/spec'
import { STARSHIP_SPEC } from '@/vehicle/starship'
import { B23_NOZZLES, SUPER_HEAVY_SPEC } from '@/vehicle/superHeavy'
import { catchSettleMotion } from '@/core/towerGeometry'
import { rcsDisplay } from './rcsDisplay'
import { fakeAirDensity, sampleCurve, type Keyframe } from './demoCurves'

export interface DemoSample {
  state: VehicleState
  derived: DerivedState
  actuator: ActuatorState
  mechanism: CatchMechanismState
}

export interface DemoScenario {
  duration: number
  sample(t: number): DemoSample
}

const DEG = Math.PI / 180

function phaseFrom(starts: ReadonlyArray<readonly [Phase, number]>, t: number): Phase {
  let current = starts[0]![0]
  for (const [phase, start] of starts) if (start <= t) current = phase
  return current
}

function altitudeThroughCatch(approach: readonly Keyframe[], t: number, catchTime: number): number {
  return t < catchTime ? sampleCurve(approach, t) : TOWER.catchPlaneHeight - catchSettleMotion(t - catchTime).drop
}

function assemble(input: {
  t: number
  phase: Phase
  east: number
  north?: number
  northNext?: number
  altitude: number
  eastNext: number
  altitudeNext: number
  dt: number
  pitch: number
  yaw: number
  throttle: number
  engineCount: EngineCount
  gridfin?: [number, number, number, number]
  flaps?: [number, number, number, number]
  rcsTorque?: ActuatorState['rcsTorque']
  heatFlux?: number
  mechanism: CatchMechanismState
}): DemoSample {
  const verticalSpeed = (input.altitudeNext - input.altitude) / input.dt
  const eastSpeed = (input.eastNext - input.east) / input.dt
  const northSpeed = ((input.northNext ?? 0) - (input.north ?? 0)) / input.dt
  const speed = Math.hypot(verticalSpeed, eastSpeed, northSpeed)
  const airDensity = fakeAirDensity(input.altitude)
  const state: VehicleState = {
    t: input.t,
    r: { x: 0, y: 0, z: 0 },
    v: { x: 0, y: 0, z: 0 },
    q: { w: 1, x: 0, y: 0, z: 0 },
    w: { x: 0, y: 0, z: 0 },
    mProp: 0,
    mRcs: 0,
    phase: input.phase,
  }
  const derived: DerivedState = {
    ...(input.heatFlux === undefined ? {} : { heatFlux: input.heatFlux }),
    altitude: input.altitude,
    terminalHeight: input.altitude - TOWER.catchPlaneHeight,
    downrange: Math.hypot(input.east, input.north ?? 0),
    speed,
    groundSpeed: speed,
    verticalSpeed,
    mach: speed / 340.29,
    dynamicPressure: 0.5 * airDensity * speed * speed,
    axialAccel: input.throttle * 2,
    aoa: 0,
    mass: 1,
    airDensity,
    pitch: input.pitch,
    yaw: input.yaw,
    roll: 0,
    // 脚本按离地高度编写；ENU 原点在 35 m 高的捕获面上（core/constants.ts STARBASE_SITES）
    enuPosition: { x: input.east, y: input.north ?? 0, z: input.altitude - TOWER.catchPlaneHeight },
    enuVelocity: { x: eastSpeed, y: northSpeed, z: verticalSpeed },
    comOffset: 30,
    inertia: { x: 1, y: 1, z: 1 },
  }
  const wiggle = input.throttle > 0 ? 1 : 0
  const actuator: ActuatorState = {
    throttleActual: input.throttle,
    enginesFiring: input.engineCount,
    gimbalPitch: wiggle * 3 * DEG * Math.sin(input.t * 1.3),
    gimbalYaw: wiggle * 2.5 * DEG * Math.cos(input.t * 0.9),
    gridfinActual: input.gridfin ?? [0, 0, 0, 0],
    rcsTorque: input.rcsTorque ?? { x: 0, y: 0, z: 0 },
    rcsFiring: input.rcsTorque !== undefined,
    legDeployRatio: 0,
    gridfinDeployRatio: 1,
    flapActual: input.flaps,
  }
  return { state, derived, actuator, mechanism: input.mechanism }
}

// ============================================================
// 超重：发射 → 热分离 → 返场 → 夹臂捕获 → 锁止停稳
// ============================================================

const SH = MISSION_MILESTONE_TIMES.SH_CATCH
export const SH_CATCH_T = SH.CATCH
const SH_FLIP_T = 138.88
const SH_PHASES: ReadonlyArray<readonly [Phase, number]> = [
  ['PRELAUNCH', -3],
  ['LIFTOFF', 0],
  ['PITCH_KICK', 15.325],
  ['GRAVITY_TURN', 23.515],
  ['MECO', SH.MECO],
  ['HOT_STAGING', SH.HOT_STAGING],
  ['FLIP', SH_FLIP_T],
  ['BOOSTBACK', SH.BOOSTBACK],
  ['COAST', SH.COAST],
  ['AERO_DESCENT', SH.AERO_DESCENT],
  ['LANDING_BURN', SH.LANDING_BURN],
  ['CATCH', SH_CATCH_T],
]
const SH_DURATION = SH_CATCH_T + 22
const SH_CONTACT_VZ = -0.65

// 无风闭环轨迹的稀疏采样，按三轴分别保留节点速度。末段小幅收中以留出臂内净空。
type MotionKey = [time: number, position: number, velocity: number]
const SH_ALTITUDE_M: MotionKey[] = [
  [0, TOWER.mountTopHeight, 0], [15.325, 498, 71], [60, 9796, 356],
  [SH.MECO, 53_801, 718], [SH.BOOSTBACK, 68_526, 634], [166.8, 73_290, 480],
  [SH.COAST, 81_803, 337], [222.52, 87_754, 0], [SH.AERO_DESCENT, 41_822, -934],
  [340, 22_337, -1036], [360, 6075, -493], [SH.LANDING_BURN, 2255.73, -294],
  [374, 1372.64, -153], [378, 884.85, -94], [381.7, 607.29, -59.41],
  [390, 221.52, -33.85], [396, 73.378, -15.415], [398, 48.736, -9.227],
  [SH_CATCH_T, TOWER.catchPlaneHeight, SH_CONTACT_VZ],
]
const SH_EAST_M: MotionKey[] = [
  [0, 0, 0], [15.325, 0, 0], [60, 4230, 255], [SH.MECO, 70_429, 1615],
  [SH.BOOSTBACK, 105_670, 1494], [166.8, 114_830, 436], [177.7, 115_047, -437],
  [SH.COAST, 109_913, -646], [SH.AERO_DESCENT, 22_434, -652], [340, 10_146, -587],
  [360, 1942, -204], [SH.LANDING_BURN, 547, -88.7], [374, 296, -31],
  [381.7, 126.24, -18.44], [388, 30.57, -11.55], [392, 2.14, -2.68],
  [394, -0.67, -0.49], [396, -0.87, 0.13], [398, -0.49, 0.22], [SH_CATCH_T, -0.18, 0],
]
const SH_NORTH_M: MotionKey[] = [
  [0, 0, 0], [15.325, -1.8, -0.3], [60, -570, -34], [SH.MECO, -9592, -223],
  [SH.BOOSTBACK, -14_911, -268], [166.8, -16_322, -23], [SH.COAST, -15_262, 87],
  [SH.AERO_DESCENT, -3031, 96], [340, -1238, 81], [360, -204, 22.5],
  [SH.LANDING_BURN, -62.27, 7.85], [374, -38.35, 1.47], [381.7, -30.47, 0.82],
  [386, -28.05, -0.15], [388, -25.09, 3.67], [390, -15.04, 5.48],
  [392, -5.86, 3.42], [394, -1.30, 1.33], [396, 0.2, 0.33], [398, 0.46, 0], [SH_CATCH_T, 0.25, 0],
]

function boosterPosition(keys: readonly MotionKey[], t: number): number {
  if (t <= 0) return keys[0]![1]
  if (t >= SH_CATCH_T) return keys[keys.length - 1]![1]
  const i = keys.findIndex(([time]) => time >= t)
  const [t0, p0, v0] = keys[i - 1]!
  const [t1, p1, v1] = keys[i]!
  const u = (t - t0) / (t1 - t0)
  return p0 + (p1 - p0) * u * u * (3 - 2 * u) + (t1 - t0) * u * (1 - u) * ((1 - u) * v0 - u * v1)
}

function boosterAltitude(t: number): number {
  return t < SH_CATCH_T ? boosterPosition(SH_ALTITUDE_M, t)
    : TOWER.catchPlaneHeight - catchSettleMotion(t - SH_CATCH_T, SH_CONTACT_VZ).drop
}

const SH_TILT_NORTH_DEG: Keyframe[] = [
  [360, 0], [SH.LANDING_BURN, 3.8], [372, -4.3], [378, 0], [385, 0],
  [388, 6.3], [390, 0], [392, -4], [396, -1.57], [398, -0.57], [SH_CATCH_T, 0],
]
// 相对东向地平线的仰角，翻过竖直后大于 90°。
const SH_PITCH_DEG: Keyframe[] = [
  [15.325, 90], [23.515, 77], [60, 57], [138.88, 24], [148.4, 109],
  [SH.BOOSTBACK, 160], [SH.COAST, 175], [SH.AERO_DESCENT, 62],
  [360, 70], [SH.LANDING_BURN, 82.6], [372, 69], [374, 72.5], [378, 89.6],
  [385, 86], [388, 83.4], [390, 80.8], [392, 83], [394, 86.8], [396, 89.1], [398, 90],
]

// 阶段切换与实际建推、关机的时刻不同。节流仅用于羽流示意。
const SH_ENGINES: [time: number, count: EngineCount, throttle: number][] = [
  [0.1, 33, 1], [100, 33, 0.9], [SH.MECO, 33, 0.67], [135.9, 5, 0.4],
  [148.4, 13, 0.4], [157.8, 33, 0.8], [166.8, 13, 1], [177.7, 3, 1], [187.495, 0, 0],
  [370.1, 13, 0.43], [374, 5, 0.55], [381.7, 3, 0.52], [400.95, 0, 0],
]

// 无风闭环的三轴平均力矩抽样，单位为单轴量程。仅供演示，不代表实飞阀门时序。
const SUPER_HEAVY_RCS_MAX = rcsMaxTorquePerAxis(SUPER_HEAVY_SPEC)
const SH_RCS_ROLL: Keyframe[] = [
  [139, 0], [140, -0.1], [150, -0.08], [155, -0.3], [SH.BOOSTBACK, -1], [167, -1],
  [168, 1], [182, 1], [183, -1], [SH.COAST, -0.5], [189, 0], [SH.AERO_DESCENT, 0], [321, 1], [326, -1], [332, 1],
]
const SH_RCS_PITCH: Keyframe[] = [
  [187, 0], [SH.COAST, -1], [200, -1], [205, -0.105], [250, -0.093], [275, -0.07], [280, 0],
  [290, 0.11], [300, 0.74], [305, 1], [SH.AERO_DESCENT, 1], [321, -1], [326, 1], [332, 1],
]
const SH_RCS_YAW: Keyframe[] = [
  [140.5, -1], [141, 0], [141.5, 1], [142, 1], [142.5, 0], [187, 0], [SH.COAST, 1], [200, 1],
  [205, -0.09], [270, -0.09], [280, -0.13], [290, -0.4], [300, -0.84], [305, -1], [328, -1], [332, 1],
]

function boosterMechanism(t: number): CatchMechanismState {
  // 与此轨迹在物理步下首次触发合臂的时间同步。
  const closeStart = 396.475
  const closing = Math.min(1, Math.max(0, (t - closeStart) / TOWER.armCloseTime))
  const { drop } = catchSettleMotion(t - SH_CATCH_T, SH_CONTACT_VZ)
  return {
    armOpenAngle: TOWER.armMaxOpenAngle * (1 - closing),
    carriageHeight: TOWER.boosterCatchHeight - drop,
    // 起飞前 2 s 加注臂收回
    quickDisconnectAngle: (Math.PI / 2) * Math.min(1, Math.max(0, (t + 2) / 2)),
  }
}

export const superHeavyDemo: DemoScenario = {
  duration: SH_DURATION,
  sample(rawT: number): DemoSample {
    const t = Math.max(-3, Math.min(SH_DURATION, rawT))
    const phase = phaseFrom(SH_PHASES, t)
    const dt = TIMING.physicsDt
    let throttle = 0, engineCount = 0
    for (const [start, count, level] of SH_ENGINES) {
      if (start > t) break
      engineCount = count
      throttle = level
    }
    const mechanism = boosterMechanism(t)
    // 随合臂逐渐减小摆幅，导轨闭合时舵面已回正。
    const finScale = t >= SH.HOT_STAGING ? smoothstep(0, TOWER.armMaxOpenAngle, mechanism.armOpenAngle) : 0
    const finWiggle = (i: number): number => finScale > 0 ? 12 * DEG * finScale * Math.sin(t * 0.7 + i * 2.1) : 0
    const eastTilt = (90 - sampleCurve(SH_PITCH_DEG, t)) * DEG
    const tilt = sampleCurve(SH_TILT_NORTH_DEG, t) * DEG
    const nose = { x: Math.sin(eastTilt), y: Math.cos(eastTilt) * Math.sin(tilt), z: Math.cos(eastTilt) * Math.cos(tilt) }
    const sample = assemble({
      t,
      phase,
      east: boosterPosition(SH_EAST_M, t),
      north: boosterPosition(SH_NORTH_M, t),
      altitude: boosterAltitude(t),
      eastNext: boosterPosition(SH_EAST_M, t + dt),
      northNext: boosterPosition(SH_NORTH_M, t + dt),
      altitudeNext: boosterAltitude(t + dt),
      dt,
      pitch: Math.asin(nose.z),
      yaw: Math.atan2(nose.x, nose.y),
      throttle,
      engineCount,
      gridfin: [finWiggle(0), finWiggle(1), finWiggle(2), 0],
      rcsTorque: t >= SH_FLIP_T && t < 333 ? {
        x: sampleCurve(SH_RCS_ROLL, t) * SUPER_HEAVY_RCS_MAX,
        y: sampleCurve(SH_RCS_PITCH, t) * SUPER_HEAVY_RCS_MAX,
        z: sampleCurve(SH_RCS_YAW, t) * SUPER_HEAVY_RCS_MAX,
      } : undefined,
      mechanism,
    })
    sample.actuator = rcsDisplay(sample.actuator, t, SUPER_HEAVY_SPEC)
    // 与闭环捕获一致，+Z 指向北侧塔架，−Z 侧第三舵朝外，双销对准左右导轨。
    sample.derived.targetEnuFrame = {
      nose, belly: { x: 0, y: Math.cos(tilt), z: -Math.sin(tilt) }, up: { x: 0, y: 0, z: 1 },
    }
    return sample
  },
}

/** 复现 B23 着陆灯图，保留点火和减机时的短过渡。视频 06:50.8 全暗对齐脚本捕获，姿态和羽流强度均为示意。 */
export const b23NozzleDemo: DemoScenario = {
  duration: SH_CATCH_T + 3,
  sample(t) {
    const sample = superHeavyDemo.sample(t)
    const indices = t < SH_CATCH_T - 23.1 ? B23_NOZZLES[0]   // 06:27.70 前
      : t < SH_CATCH_T - 22.97 ? B23_NOZZLES[2]              // 至 06:27.83
      : t < SH_CATCH_T - 22.9 ? B23_NOZZLES[6]               // 至 06:27.90
      : t < SH_CATCH_T - 17.4 ? B23_NOZZLES[12]              // 至 06:33.40
      : t < SH_CATCH_T - 17.3 ? B23_NOZZLES[7]               // 至 06:33.50
      : t < SH_CATCH_T - 3.4 ? B23_NOZZLES[5]                // 至 06:47.4
      : t < SH_CATCH_T ? B23_NOZZLES[2] : B23_NOZZLES[0]
    sample.actuator.activeNozzles = indices
    sample.actuator.enginesFiring = indices.length
    sample.actuator.throttleActual = indices.length ? 0.7 : 0
    return sample
  },
}

// ============================================================
// 飞船：再入界面 → 大攻角再入 → 腹部朝下 → 翻转点火 → 夹臂捕获
// ============================================================

const SHIP_RCS_MAX = rcsMaxTorquePerAxis(STARSHIP_SPEC)
const SHIP_CATCH_T = 1030
const SHIP_FLIP_T = SHIP_CATCH_T - 17.5
const SHIP_PHASES: ReadonlyArray<readonly [Phase, number]> = [
  ['COAST', 0],
  ['AERO_DESCENT', 760],
  ['FLIP', SHIP_FLIP_T],
  ['LANDING_BURN', SHIP_FLIP_T + 6],
  ['CATCH', SHIP_CATCH_T],
]
const SHIP_DURATION = 1045

const SHIP_ALTITUDE_M: Keyframe[] = [
  [0, 120_000],
  [200, 80_000],
  [500, 68_000],
  [760, 32_000],
  [900, 9_000],
  // 末段用一条连续曲线，在翻转点经过约 1 km，避免每个点火节点都减速到零。
  [970, 4730],
  [SHIP_CATCH_T, TOWER.catchPlaneHeight],
]
/** 自西向东进场：x 从 −4,800 km 一路收到塔前 */
const SHIP_EAST_M: Keyframe[] = [
  [0, -4_800_000],
  [200, -3_400_000],
  [500, -1_200_000],
  [760, -160_000],
  [900, -8_000],
  [SHIP_FLIP_T, -400],
  [1025, 0],
  [SHIP_CATCH_T, 0],
  [SHIP_DURATION, 0],
]
/** 第 15 飞画面近似：腹部下落后约 4.5 s 立起，再侧倾约 20°，进臂前回正。 */
const SHIP_PITCH_DEG: Keyframe[] = [
  [0, 68],
  [760, 62],
  [900, 4],
  [SHIP_FLIP_T, 0],
  [SHIP_FLIP_T + 4.5, 89],
  [SHIP_FLIP_T + 7, 70],
  [SHIP_FLIP_T + 14, 89],
  [SHIP_CATCH_T, 90],
  [SHIP_DURATION, 90],
]
const SHIP_FORWARD_FLAP_DEG: Keyframe[] = [
  [0, 30],
  [760, 40],
  [900, 55],
  [SHIP_FLIP_T, 55],
  [SHIP_FLIP_T + 4, 5],
  [SHIP_DURATION, 5],
]
const SHIP_AFT_FLAP_DEG: Keyframe[] = [
  [0, 60],
  [760, 65],
  [900, 75],
  [SHIP_FLIP_T, 75],
  [SHIP_FLIP_T + 4, 20],
  [SHIP_DURATION, 15],
]

function shipEngines(t: number): { throttle: number; engineCount: EngineCount } {
  if (t < SHIP_FLIP_T || t >= SHIP_CATCH_T) return { throttle: 0, engineCount: 0 }
  if (t < SHIP_FLIP_T + 10) return { throttle: 0.8, engineCount: 3 }
  if (t < SHIP_CATCH_T - 1.5) return { throttle: 0.5, engineCount: 2 }
  return { throttle: 0.55, engineCount: 1 }
}

export const starshipDemo: DemoScenario = {
  duration: SHIP_DURATION,
  sample(rawT: number): DemoSample {
    const t = Math.max(0, Math.min(SHIP_DURATION, rawT))
    const dt = 0.05
    const { throttle, engineCount } = shipEngines(t)
    const sinceFlip = t - SHIP_FLIP_T
    const wiggle = 4 * DEG * (1 - smoothstep(-2, 0, sinceFlip))
    const flapWiggle = (i: number): number => wiggle * Math.sin(t * 0.9 + i * 1.7)
    const forward = sampleCurve(SHIP_FORWARD_FLAP_DEG, t) * DEG
    const aft = sampleCurve(SHIP_AFT_FLAP_DEG, t) * DEG
    const closing = Math.min(1, Math.max(0, (t - (SHIP_CATCH_T - 4)) / TOWER.armCloseTime))
    const { drop } = catchSettleMotion(t - SHIP_CATCH_T)
    // 保留翻转前 2 s 至翻转后 5 s 的示意窗口，先点喷微调，再加速和反向制动。
    const pitchDemand = sinceFlip < 0 ? 0.1 : sinceFlip < 2.5 ? 1 : -1
    const sample = assemble({
      t,
      phase: phaseFrom(SHIP_PHASES, t),
      // 演示脚本曲线，仅表达辉光动作，不充当物理计算。
      heatFlux: sampleCurve([[0, 0], [200, 150_000], [500, 400_000], [760, 50_000], [900, 0]], t),
      east: sampleCurve(SHIP_EAST_M, t),
      altitude: altitudeThroughCatch(SHIP_ALTITUDE_M, t, SHIP_CATCH_T),
      eastNext: sampleCurve(SHIP_EAST_M, t + dt),
      altitudeNext: altitudeThroughCatch(SHIP_ALTITUDE_M, t + dt, SHIP_CATCH_T),
      dt,
      pitch: sampleCurve(SHIP_PITCH_DEG, t) * DEG,
      // 竖直前让双销逐渐转到导轨方向，避免正上方欧拉角退化时突转。
      yaw: (90 + 90 * smoothstep(SHIP_FLIP_T + 7, SHIP_CATCH_T - 2, t)) * DEG,
      throttle,
      engineCount,
      flaps: [forward + flapWiggle(0), forward - flapWiggle(0), aft + flapWiggle(2), aft - flapWiggle(2)],
      rcsTorque: sinceFlip > -2 && sinceFlip < 5 ? { x: 0, y: pitchDemand * SHIP_RCS_MAX, z: 0 } : undefined,
      mechanism: {
        armOpenAngle: TOWER.armMaxOpenAngle * (1 - closing),
        carriageHeight: TOWER.catchPlaneHeight + SHIP_CATCH_PIN_HEIGHT - drop,
        quickDisconnectAngle: Math.PI / 2,
      },
    })
    sample.actuator = rcsDisplay(sample.actuator, sinceFlip + 2, STARSHIP_SPEC)
    return sample
  },
}
