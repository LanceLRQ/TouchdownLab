import type { ActuatorState } from '@/types'
import { TIMING } from '@/core/constants'
import { rcsMaxTorquePerAxis } from '@/vehicle/spec'
import { SUPER_HEAVY_SPEC } from '@/vehicle/superHeavy'

export const SUPER_HEAVY_RCS_MAX = rcsMaxTorquePerAxis(SUPER_HEAVY_SPEC)

// 将连续的平均力矩可视化为点喷。2 s 周期和最短 0.18 s 脉宽只用于显示，
// 以物理步对齐时钟，暂停、变速、回拨不会改变同一时刻的开关状态。
const PERIOD_STEPS = Math.round(2 / TIMING.physicsDt)

export function superHeavyRcsFiring(actuator: Pick<ActuatorState, 'rcsFiring' | 'rcsTorque'>, t: number): boolean {
  if (!actuator.rcsFiring) return false
  const { x, y, z } = actuator.rcsTorque
  const peak = Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) / SUPER_HEAVY_RCS_MAX
  const duty = Math.max(0.09, peak / 0.75)
  return peak > 0 && Math.round(t / TIMING.physicsDt) % PERIOD_STEPS < duty * PERIOD_STEPS
}

// 仅替换展示用的开关位，工程面板仍读取原始平均力矩。不能写入仿真持有的执行机构状态。
export function superHeavyRcsDisplay(actuator: ActuatorState, t: number): ActuatorState {
  return actuator.rcsFiring && !superHeavyRcsFiring(actuator, t) ? { ...actuator, rcsFiring: false } : actuator
}
