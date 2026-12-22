/**
 * 塔臂捕获的装配层逻辑（docs/13 §7.7、§7.8）：什么时候合臂、有没有撞塔撞臂、捕获销
 * 落上导轨那一刻的判决，以及捕获后的锁止和短行程液压缓冲。
 *
 * 判据只用可观测量（箭体位置、速度、姿态），不读制导内部量——真实系统靠塔上的测量
 * 决定合臂时机，制导和夹臂是两套各自独立的系统。
 *
 * 坐标约定见 `core/towerGeometry.ts`：ENU 原点在发射台轴线上的捕获面，塔在正北，
 * 闭合轴是东西向（x），"沿臂方向"取背离塔面（−y）为正。
 */

import type { CatchMechanismState, CatchVerdict, DerivedState, VehicleState, Vec3 } from '@/types'
import { DEG, V } from '@/core/math'
import { CATCH_SETTLE_STROKE_M, CATCH_SETTLE_TIME_S, TOWER } from '@/core/constants'
import { CATCH_PLANE_HEIGHT, armInnerHalfGap, catchSettleMotion, horizontalDistanceToTower } from '@/core/towerGeometry'
import type { VehicleSpec } from '@/vehicle/spec'
import { createTowerArmsState, updateTowerArms } from './towerArms'

/** 判决阈值 [近似]，docs/13 §7.8 */
export const CATCH_LIMITS = {
  /** 捕获销闭合轴方向偏差上限 (m) */
  closingOffset: 1.5,
  /** 捕获销沿臂方向偏差上限 (m) */
  alongArmOffset: 4,
  /** 软捕获：竖速、横速、倾角上限 */
  softVerticalSpeed: 2,
  softHorizontalSpeed: 1,
  softTilt: 3 * DEG,
  /** 超出即托不住、箭体脱落 */
  hardVerticalSpeed: 4,
  hardHorizontalSpeed: 2,
  hardTilt: 6 * DEG,
} as const

/**
 * 合臂触发 [近似]：竖速上限，以及预计到达捕获面的提前量。
 *
 * 到达时间按"匀减速、以硬捕获上限的速度到达"估：`t = 2h / (下降率 + v_hard)`。
 *
 * - 不能用 `h / 下降率`（匀速）：箭体在最后几十米仍在减速，实测按那个口径触发时离捕获
 *   面只剩约 1 s，3 s 的合臂根本来不及。
 * - 也不能用 `2h / 下降率`（减速到零）：到达速度不为零时会高估剩余时间，以 3 m/s 到达
 *   时合臂晚了 0.2 s，本该硬捕获的变成没夹住。
 *
 * 取硬捕获上限作到达速度，凡是还能夹住的到达速度都来得及合臂；标称约 1 m/s 到达时提前
 * 约 1 s 合好。
 */
const CLOSE_TRIGGER_MAX_DESCENT = 15
const CLOSE_TRIGGER_LEAD_TIME = TOWER.armCloseTime + 0.5
/**
 * 合臂触发要求箭体已经在夹臂之间的横向范围 (m)：比判决阈值宽，留给合臂这 3 s 里箭体
 * 继续收敛。合到贴上箭体时偏得太远，由 ARM_STRIKE 判据兜住。
 */
const CLOSE_TRIGGER_CLOSING_OFFSET = 5
const CLOSE_TRIGGER_ALONG_OFFSET = 8
/** 夹臂贴上箭体时允许的横向相对速度 (m/s) [近似]，超过算撞臂 */
const ARM_CONTACT_MAX_SPEED = 1

/** 夹臂从塔面伸出的末端，离发射台轴线的距离（沿臂方向，m） */
const ARM_TIP_ALONG = TOWER.armLength - TOWER.faceToAxis

export interface CatchOffsets {
  closing: number
  alongArm: number
}

export interface CatchState {
  arms: CatchMechanismState
  closeCommanded: boolean
  /** 夹臂已贴上箭体（停止继续合拢） */
  armsOnBody: boolean
  /** 终局判决（只判一次）；null 表示还没判 */
  verdict: CatchVerdict | null
  /** 本步新出的判决，状态机读走后清空 */
  pendingVerdict: CatchVerdict | null
  /** 捕获那一刻的状态快照，供 FlightOutcome 使用 */
  atCatch: {
    offsets: CatchOffsets
    baseOffsets: CatchOffsets
    baseHeight: number
    velocity: Vec3
    verticalSpeed: number
    horizontalSpeed: number
    tilt: number
  } | null
  /** 上一步高侧硬点的净空，飞船用终末高度。 */
  prevHeight: number
  /** 成功锁止后经过的缓冲时间 (s)。 */
  settleElapsed: number
  /** 接触时相对导轨的残余姿态，用于滑车缓冲期间的角运动。 */
  attitudeOffset?: { bellySign: number; axis: Vec3; angle: number }
}

export function createCatchState(spec?: VehicleSpec): CatchState {
  return {
    arms: createTowerArmsState(spec?.catchPinHeight === undefined ? TOWER.boosterCatchHeight : CATCH_PLANE_HEIGHT + spec.catchPinHeight),
    closeCommanded: false,
    armsOnBody: false,
    verdict: null,
    pendingVerdict: null,
    atCatch: null,
    prevHeight: Number.POSITIVE_INFINITY,
    settleElapsed: 0,
  }
}

/** 箭体纵轴（箭头方向）的 ENU 单位矢量，由派生的俯仰/偏航角还原。 */
function bodyAxisEnu(derived: DerivedState): { x: number; y: number; z: number } {
  if (derived.targetEnuFrame) return derived.targetEnuFrame.nose
  const c = Math.cos(derived.pitch)
  return { x: c * Math.sin(derived.yaw), y: c * Math.cos(derived.yaw), z: Math.sin(derived.pitch) }
}

/** 箭体倾角：纵轴偏离当地竖直的角度。 */
export function tiltOf(derived: DerivedState): number {
  return Math.PI / 2 - derived.pitch
}

export function catchOffsets(derived: DerivedState): CatchOffsets {
  return { closing: derived.enuPosition.x, alongArm: -derived.enuPosition.y }
}

/**
 * 箭体圆柱是否与塔身相交：沿纵轴取箭底、中点、箭顶三点，任一点离塔身截面的水平
 * 距离小于半径、且离地高度在塔高范围内即算撞塔。箭体直径 9 m，三点间隔 36 m，
 * 对一座 12 m 宽的塔已经够密——塔是竖直的，相交时总是整段贴上去。
 */
function strikesTower(spec: VehicleSpec, derived: DerivedState): boolean {
  const axis = bodyAxisEnu(derived)
  const p = derived.enuPosition
  const radius = spec.diameter / 2
  for (const s of [0, spec.length / 2, spec.length]) {
    const x = p.x + axis.x * s
    const y = p.y + axis.y * s
    const heightAboveGround = p.z + axis.z * s + CATCH_PLANE_HEIGHT
    if (heightAboveGround < 0 || heightAboveGround > TOWER.height) continue
    if (horizontalDistanceToTower(x, y) < radius) return true
  }
  return false
}

/** 箭体是否处在两臂的高度范围内：箭底在臂顶以下、箭顶在臂底以上。 */
function bodySpansArms(spec: VehicleSpec, heightAbovePlane: number, arms: CatchMechanismState): boolean {
  const armTop = arms.carriageHeight - CATCH_PLANE_HEIGHT
  const armBottom = armTop - TOWER.armDepth
  return heightAbovePlane <= armTop && heightAbovePlane + spec.length >= armBottom
}

/** 与模型的局部 +X 一致，双销沿 nose × belly 排列。仅在进臂后计算。 */
function boosterPins(state: VehicleState, derived: DerivedState, pinHeight: number) {
  const axis = bodyAxisEnu(derived)
  const frame = derived.targetEnuFrame
  const lateral = frame ? V.cross(axis, frame.belly) : V.create(Math.cos(derived.roll), Math.sin(derived.roll), 0)
  const center = V.scale(axis, pinHeight)
  const offsets = {
    closing: derived.enuPosition.x + center.x,
    alongArm: -(derived.enuPosition.y + center.y),
  }
  const railCenter = (TOWER.armClosedGap + TOWER.catchRailWidth) / 2
  const arm = V.scale(lateral, railCenter)
  const height = derived.terminalHeight + center.z - pinHeight
  const omega = frame
    ? V.add(V.scale(axis, state.w.x), V.sub(V.scale(frame.belly, state.w.z), V.scale(lateral, state.w.y)))
    : V.zero()
  const velocity = V.add(derived.enuVelocity, V.cross(omega, center))
  const delta = V.cross(omega, arm)
  return {
    offsets, arm,
    first: height - Math.abs(arm.z), last: height + Math.abs(arm.z),
    descent: -velocity.z + Math.abs(delta.z),
    speed: Math.max(Math.hypot(velocity.x + delta.x, velocity.y + delta.y),
      Math.hypot(velocity.x - delta.x, velocity.y - delta.y)),
  }
}

/** 将每个销的承力垫投影到本侧活动导轨，绕箭轴转过 180° 时左右互换。 */
function pinsOnRails(pins: ReturnType<typeof boosterPins>, angle: number): boolean {
  const { offsets, arm } = pins
  const pivot = (TOWER.armClosedGap + TOWER.armWidth) / 2
  const sin = Math.sin(angle), cos = Math.cos(angle)
  for (const sign of [-1, 1]) {
    const side = arm.x < 0 ? -sign : sign
    const dx = side * (offsets.closing + sign * arm.x) - pivot
    const dz = TOWER.faceToAxis + offsets.alongArm - sign * arm.y
    const across = dx * cos - dz * sin + (TOWER.armWidth - TOWER.catchRailWidth) / 2
    const along = dx * sin + dz * cos - TOWER.faceToAxis
    const projected = Math.abs(arm.x * cos + side * arm.y * sin) / ((TOWER.armClosedGap + TOWER.catchRailWidth) / 2)
    if (Math.abs(across) >= TOWER.catchRailWidth * (1 + projected) / 2 ||
        Math.abs(along) >= TOWER.catchRailLength / 2) return false
  }
  return true
}

function judgeAtPlane(state: VehicleState, derived: DerivedState, catchState: CatchState, pins?: ReturnType<typeof boosterPins>): CatchVerdict {
  const baseOffsets = catchOffsets(derived)
  const offsets = pins?.offsets ?? baseOffsets
  const vz = Math.max(0, -derived.verticalSpeed, pins?.descent ?? 0)
  const horizontalSpeed = Math.hypot(derived.enuVelocity.x, derived.enuVelocity.y)
  const vh = Math.max(horizontalSpeed, pins?.speed ?? 0)
  const tilt = tiltOf(derived)
  catchState.atCatch = {
    offsets, baseOffsets, baseHeight: derived.enuPosition.z, velocity: derived.enuVelocity,
    verticalSpeed: derived.verticalSpeed, horizontalSpeed, tilt,
  }

  const limits = CATCH_LIMITS
  if (
    !catchState.armsOnBody ||
    (pins && !pinsOnRails(pins, catchState.arms.armOpenAngle)) ||
    Math.max(Math.abs(offsets.closing), Math.abs(baseOffsets.closing)) > limits.closingOffset ||
    Math.max(Math.abs(offsets.alongArm), Math.abs(baseOffsets.alongArm)) > limits.alongArmOffset ||
    vz > limits.hardVerticalSpeed ||
    vh > limits.hardHorizontalSpeed ||
    tilt > limits.hardTilt
  ) {
    return 'MISSED_ARMS'
  }
  if (state.mProp <= 0) return 'OUT_OF_FUEL'
  if (vz >= limits.softVerticalSpeed || vh >= limits.softHorizontalSpeed || tilt >= limits.softTilt) {
    return 'HARD_CATCH'
  }
  return 'CAUGHT'
}

/**
 * 推进一个物理步：更新夹臂机构，检测撞塔撞臂，捕获销到达臂顶时给出判决。
 * 捕获之后保持夹臂锁止，只推进滑车缓冲。箭体由装配层随滑车运动。
 */
export function updateCatch(
  catchState: CatchState,
  spec: VehicleSpec,
  state: VehicleState,
  derived: DerivedState,
  dt: number,
): void {
  const caught = catchState.verdict === 'CAUGHT' || catchState.verdict === 'HARD_CATCH'
  const pinHeight = spec.catchPinHeight ?? 0

  if (caught) {
    const elapsed = catchState.settleElapsed + dt
    catchState.settleElapsed = elapsed >= CATCH_SETTLE_TIME_S - 1e-9 ? CATCH_SETTLE_TIME_S : elapsed
    const { drop } = catchSettleMotion(catchState.settleElapsed, spec.id === 'SUPER_HEAVY' ? catchState.atCatch!.verticalSpeed : undefined)
    catchState.arms = { ...catchState.arms, carriageHeight: CATCH_PLANE_HEIGHT + pinHeight - drop }
    return
  }

  const h = derived.terminalHeight
  const offsets = catchOffsets(derived)
  const radius = spec.diameter / 2
  const descent = -derived.verticalSpeed
  const flying = state.phase !== 'PRELAUNCH'

  if (catchState.verdict === null && flying && strikesTower(spec, derived)) {
    catchState.verdict = 'TOWER_STRIKE'
    catchState.pendingVerdict = 'TOWER_STRIKE'
    return
  }

  const descending = state.phase === 'LANDING_BURN' || state.phase === 'AERO_DESCENT'
  const inArmHeight = bodySpansArms(spec, h, catchState.arms)
  const pins = spec.id === 'SUPER_HEAVY' && descending && inArmHeight ? boosterPins(state, derived, pinHeight) : undefined
  if (pins) {
    // 接触箭身时取导轨高度处的截面，避免把倾斜箭体当成直筒。
    const axis = bodyAxisEnu(derived)
    const distance = axis.z > 0 ? Math.min(spec.length, (pinHeight - h) / axis.z) : 0
    offsets.closing += distance * axis.x
    offsets.alongArm -= distance * axis.y
  }
  if (
    !catchState.closeCommanded &&
    descending &&
    h > 0 &&
    descent > 0 &&
    descent < CLOSE_TRIGGER_MAX_DESCENT &&
    (2 * h) / (descent + CATCH_LIMITS.hardVerticalSpeed) <= CLOSE_TRIGGER_LEAD_TIME &&
    Math.abs(offsets.closing) < CLOSE_TRIGGER_CLOSING_OFFSET &&
    Math.abs(offsets.alongArm) < CLOSE_TRIGGER_ALONG_OFFSET
  ) {
    catchState.closeCommanded = true
  }

  // 箭体与夹臂在水平面内有没有重叠：沿臂方向在塔面与臂端之间，闭合轴方向上箭体
  // 截面 [|x|−r, |x|+r] 与臂截面 [内侧, 内侧+臂宽] 相交。整个箭体在两臂之外（偏得
  // 很远、或者还在空中横移）就谈不上碰臂
  const alongInZone = offsets.alongArm > -TOWER.faceToAxis - radius && offsets.alongArm < ARM_TIP_ALONG + radius
  const spans = alongInZone && inArmHeight
  const contactHalfGap = radius + Math.abs(offsets.closing)
  const outsideArms = Math.abs(offsets.closing) - radius > armInnerHalfGap(catchState.arms.armOpenAngle) + TOWER.armWidth

  if (!catchState.armsOnBody) {
    const next = updateTowerArms(
      catchState.arms,
      { closeArms: catchState.closeCommanded, carriageTarget: CATCH_PLANE_HEIGHT + pinHeight, retractQuickDisconnect: flying },
      dt,
    )
    if (spans && !outsideArms && armInnerHalfGap(next.armOpenAngle) <= contactHalfGap) {
      // 夹臂贴上箭体：合拢在接触处停住。偏得太远或横向还在快速移动，就是臂扫到箭体
      const lateralSpeed = Math.abs(derived.enuVelocity.x)
      if (
        catchState.verdict === null &&
        (!catchState.closeCommanded ||
          Math.abs(offsets.closing) > CATCH_LIMITS.closingOffset ||
          lateralSpeed > ARM_CONTACT_MAX_SPEED)
      ) {
        catchState.verdict = 'ARM_STRIKE'
        catchState.pendingVerdict = 'ARM_STRIKE'
        return
      }
      catchState.armsOnBody = true
      const contactAngle = Math.atan((contactHalfGap - TOWER.armClosedGap / 2) / TOWER.faceToAxis)
      catchState.arms = { ...next, armOpenAngle: Math.max(0, contactAngle) }
    } else {
      catchState.arms = next
      // 合到底也没碰到箭体（箭体正好居中，闭合间隙比直径宽 0.6 m）：同样算夹住
      if (catchState.closeCommanded && next.armOpenAngle === 0 && spans) catchState.armsOnBody = true
    }
  }

  // 低侧先到时若无导轨支撑则已错失，否则等到高侧也落上导轨才可锁止。
  const missedFirst = pins && pins.first <= 0 && (!catchState.armsOnBody || !pinsOnRails(pins, catchState.arms.armOpenAngle))
  const clearance = pins?.last ?? h
  if (catchState.verdict === null && catchState.prevHeight > 0 && (clearance <= 0 || missedFirst) && descent > 0) {
    const verdict = judgeAtPlane(state, derived, catchState, pins)
    catchState.verdict = verdict
    catchState.pendingVerdict = verdict
    if (verdict === 'CAUGHT' || verdict === 'HARD_CATCH') {
      catchState.arms = { ...catchState.arms, armOpenAngle: 0 }
    }
  }
  catchState.prevHeight = clearance
}

/** 状态机读取本步新出的判决（读后清空）。 */
export function takePendingVerdict(catchState: CatchState): CatchVerdict | null {
  const verdict = catchState.pendingVerdict
  catchState.pendingVerdict = null
  return verdict
}

/** 捕获后箭底相对捕获面的高度 (m)：导轨顶面减去捕获销高度。 */
export function pinnedBaseHeight(catchState: CatchState, spec: VehicleSpec): number {
  return catchState.arms.carriageHeight - (spec.catchPinHeight ?? 0) - CATCH_PLANE_HEIGHT
}

/** 液压缓冲是否结束：滑车与箭体已在捕获位停稳。 */
export function loweringComplete(catchState: CatchState, spec: VehicleSpec): boolean {
  return catchState.arms.carriageHeight <= CATCH_PLANE_HEIGHT + (spec.catchPinHeight ?? 0) - CATCH_SETTLE_STROKE_M
}
