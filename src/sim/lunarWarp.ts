import { LUNAR_ASCENT } from '@/core/lunar/lunarConstants'
import type { LunarAscentGuidanceMode, LunarProfileId } from '@/core/lunar/types'
import { PHASING_BURNS_S } from '@/physics/lunar/rendezvousDynamics'
import { approachPlan } from '@/guidance/lunar/rendezvousGuidance'
import type { AlarmPreset } from './alarmClock'

export type LunarSchedule = {
  readonly launchS?: number
  readonly farStartS?: number
  readonly approachStartS?: number
  readonly startM?: 5000 | 100
  readonly deorbitIgnitionS?: number
  readonly pdiIgnitionS?: number
  readonly pitchUpS?: number
  readonly coarseScanS?: number
} & (
  | { readonly ascentCutoffS: number; readonly guidanceMode: LunarAscentGuidanceMode; readonly hoverScanS?: never; readonly gammaCutoffS?: never }
  | { readonly approachStartS: number; readonly ascentCutoffS?: never; readonly hoverScanS?: never; readonly gammaCutoffS?: never }
  | { readonly ascentCutoffS?: never; readonly hoverScanS: number; readonly gammaCutoffS: number }
)

const hover = [0.25, 0.5, 1, 2, 4, 8, 16]
const descent = [...hover, 32]
const approach = [...descent, 64]
export const LUNAR_RATES: Record<LunarProfileId, readonly number[]> = {
  CE5_ORBITAL_RENDEZVOUS: approach, CE5_FULL_MISSION: approach,
  CE4_HOVER_HDA: hover, CE4_FULL_DESCENT: descent,
  CE4_ELLIPTICAL_APPROACH: approach, CE4_ORBITAL_DESCENT: approach, CE5_LUNAR_DESCENT: approach, CE5_SURFACE_ASCENT: approach,
}

export const LUNAR_START_HOLD_S = 15

export function lunarDefaultMaxRate(profile: LunarProfileId) {
  return profile === 'CE4_ORBITAL_DESCENT' || profile === 'CE5_LUNAR_DESCENT' || profile === 'CE5_FULL_MISSION' ? 32 : 16
}

export function lunarApproachTiming(approachStartS: number, startM: 5000 | 100 = 100) {
  const plan = approachPlan(startM)
  const contact = approachStartS + plan.contactS
  return { holds: plan.holds, finalCapture: approachStartS + plan.holds.at(-1)!.departS,
    contact, sampleTransfer: contact + 21, complete: contact + 33 }
}

export function lunarAlarms(schedule: LunarSchedule): AlarmPreset[] {
  const start = { timeS: 0, label: '任务开始', labelEn: 'Mission start', holdS: LUNAR_START_HOLD_S }
  if (schedule.ascentCutoffS !== undefined) return [
    start,
    { timeS: LUNAR_ASCENT.ignitionS, label: '3000 N 点火离台', labelEn: '3000 N liftoff', holdS: 15 },
    { timeS: LUNAR_ASCENT.turnS, label: '姿态程序转弯', labelEn: 'Pitch turn', holdScale: .4 },
    schedule.guidanceMode === 'OPEN_LOOP_PITCH'
      ? { timeS: LUNAR_ASCENT.insertionS, label: '开环程序入轨', labelEn: 'Open-loop insertion', holdScale: .4 }
      : { timeS: LUNAR_ASCENT.insertionS, label: '显式制导入轨', labelEn: 'Explicit insertion guidance', holdScale: .4 },
    { timeS: schedule.ascentCutoffS, label: '关机入轨', labelEn: 'Insertion cutoff', terminalHold: true },
  ]
  const alarms: AlarmPreset[] = []
  if (schedule.deorbitIgnitionS !== undefined) {
    alarms.push({ timeS: schedule.deorbitIgnitionS, label: '远月点降轨', labelEn: 'Deorbit burn' })
  }
  if (schedule.pdiIgnitionS) alarms.push({ timeS: schedule.pdiIgnitionS, label: '近月点主减速', labelEn: 'Perilune braking' })
  if (schedule.pitchUpS !== undefined && schedule.coarseScanS !== undefined) {
    alarms.push({ timeS: schedule.pitchUpS, label: '快速调整', labelEn: 'Pitch-up' },
      { timeS: schedule.coarseScanS, label: '2 km 光学粗避障', labelEn: '2 km optical avoidance' })
  }
  if (schedule.hoverScanS !== undefined) alarms.push({ timeS: schedule.hoverScanS, label: '100 m 激光精避障', labelEn: '100 m LiDAR avoidance' },
    { timeS: schedule.gammaCutoffS, label: '4 m 关机', labelEn: '4 m engine cutoff', terminalHold: schedule.launchS === undefined })
  const { launchS, farStartS, approachStartS } = schedule
  if (launchS !== undefined && farStartS !== undefined) {
    alarms.push({ timeS: launchS - 30, label: '双采样与展旗', labelEn: 'Sampling and flag', holdS: 30 },
      { timeS: launchS + LUNAR_ASCENT.ignitionS, label: '3000 N 点火离台', labelEn: 'Liftoff', holdS: 15 },
      { timeS: farStartS - LUNAR_ASCENT.coastS, label: '关机入轨', labelEn: 'Insertion cutoff' })
    PHASING_BURNS_S.forEach((offset, i) => alarms.push({
      timeS: farStartS + offset, label: '远程导引 B' + (i + 1), labelEn: 'Phasing B' + (i + 1), holdS: 5,
    }))
  }
  if (approachStartS !== undefined) {
    const { holds, contact, sampleTransfer } = lunarApproachTiming(approachStartS, schedule.startM)
    for (const hold of holds) {
      const timeS = approachStartS + hold.arriveS
      if (timeS === 0) {
        start.label += ' · ' + hold.point + ' m 停泊'
        start.labelEn += ' · ' + hold.point + ' m hold'
      } else alarms.push({ timeS, label: hold.point + ' m 停泊', labelEn: hold.point + ' m hold' })
    }
    alarms.push({ timeS: contact, label: '三抱爪捕获', labelEn: 'Claw capture', holdS: 21 },
      { timeS: sampleTransfer, label: '样品转移', labelEn: 'Sample transfer', terminalHold: true })
  }
  return [
    start,
    ...alarms.map(alarm => ({ ...alarm, holdScale: .4 })),
  ]
}
