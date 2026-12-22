import type { ActuatorState } from '@/types'
import { TIMING } from '@/core/constants'
import { rcsMaxTorquePerAxis, type VehicleSpec } from '@/vehicle/spec'

// 将连续的平均力矩可视化为点喷。2 s 周期和最短 0.18 s 脉宽只用于显示，
// 以物理步对齐时钟，暂停、变速、回拨不会改变同一时刻的开关状态。
const PERIOD_STEPS = Math.round(2 / TIMING.physicsDt)

export function rcsPulseOpen(actuator: Pick<ActuatorState, 'rcsFiring' | 'rcsTorque'>, t: number, spec: VehicleSpec): boolean {
  if (!actuator.rcsFiring) return false
  const { x, y, z } = actuator.rcsTorque
  const peak = Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) / rcsMaxTorquePerAxis(spec)
  const duty = Math.max(0.09, peak / 0.75)
  return peak > 0 && Math.round(t / TIMING.physicsDt) % PERIOD_STEPS < duty * PERIOD_STEPS
}

// 仅替换展示用的开关位，工程面板仍读取原始平均力矩。不能写入仿真持有的执行机构状态。
export function rcsDisplay(actuator: ActuatorState, t: number, spec: VehicleSpec): ActuatorState {
  const rcsFiring = rcsPulseOpen(actuator, t, spec)
  return rcsFiring === actuator.rcsFiring ? actuator : { ...actuator, rcsFiring }
}
