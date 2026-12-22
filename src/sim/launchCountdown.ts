import { TIMING } from '@/core/constants'
import { clamp } from '@/core/math'
import type { ActuatorState, GuidanceCommand, VehicleId } from '@/types'
import { vehicleSpec } from '@/vehicle/spec'

const IGNITION_REMAINING_S = 3
const NEW_GLENN_IGNITION_REMAINING_S = 5.6
const NEW_SHEPARD_IGNITION_REMAINING_S = 2
// 默认箭型中超重建压最慢，约 T+2.55 s 达到 99.99%。超时也要显示实际推力。
const LIFTOFF_HANDOFF_LIMIT_S = 3
const FULL_THROTTLE = 0.9999
const TIME_EPSILON_S = 1e-9
export const MAX_COUNTDOWN_SECONDS = 99 * 3600 + 99 * 60 + 99

export function defaultCountdownDurationS(vehicle: VehicleId): number {
  return vehicle === 'NEW_GLENN' ? NEW_GLENN_IGNITION_REMAINING_S : vehicle === 'STARSHIP' ? 3 : 5
}

export function parseCountdownInput(text: string): number | null {
  const input = text.trim()
  if (!/^(?:\d+|\d{1,2}(?::\d{1,2}){1,2})$/.test(input)) return null
  const seconds = input.split(':').reduce((total, part) => total * 60 + Number(part), 0)
  return seconds <= MAX_COUNTDOWN_SECONDS ? seconds : null
}

export function formatCountdownClock(remainingS: number): string {
  const total = clamp(Math.ceil(remainingS), 0, MAX_COUNTDOWN_SECONDS)
  // 最高位满 99 后保留低位余量，保证时钟去掉 T- 后仍可作为合法输入。
  const hours = Math.min(99, Math.floor(total / 3600))
  const minutes = Math.min(99, Math.floor((total - hours * 3600) / 60))
  const seconds = total - hours * 3600 - minutes * 60
  const parts = hours === 0 ? [minutes, seconds] : [hours, minutes, seconds]
  return `T-${parts.map(part => String(part).padStart(2, '0')).join(':')}`
}

type CountdownStatus = 'idle' | 'running' | 'paused' | 'complete' | 'skipped'

/** 发射台建压倒计时，按墙钟乘以当前倍速推进。输出只供展示，由装配层在归零后启动仿真。 */
export class LaunchCountdown {
  private readonly durationS: number
  private readonly fullEngineCount: number
  private readonly ignitionRemainingS: number
  private timeRemainingS: number
  private currentStatus: CountdownStatus = 'idle'
  private handedOff = false

  constructor(private readonly vehicle: VehicleId, durationS?: number) {
    this.durationS = clamp(durationS ?? defaultCountdownDurationS(vehicle), 0, MAX_COUNTDOWN_SECONDS)
    this.timeRemainingS = this.durationS
    this.fullEngineCount = vehicleSpec(vehicle).engineUsage.ascent
    this.ignitionRemainingS = vehicle === 'NEW_GLENN' ? NEW_GLENN_IGNITION_REMAINING_S
      : vehicle === 'NEW_SHEPARD' ? NEW_SHEPARD_IGNITION_REMAINING_S : IGNITION_REMAINING_S
  }

  get remainingS(): number { return this.timeRemainingS }
  get status(): CountdownStatus { return this.currentStatus }
  private get ignitionStarted(): boolean {
    return this.vehicle !== 'STARSHIP' && this.ignitionRemainingS - this.timeRemainingS >= -TIME_EPSILON_S
  }

  start(): void {
    if (this.currentStatus === 'idle') this.currentStatus = this.durationS === 0 ? 'skipped' : 'running'
  }

  pause(): void {
    if (this.currentStatus === 'running') this.currentStatus = 'paused'
  }

  resume(): void {
    if (this.currentStatus === 'paused') this.currentStatus = 'running'
  }

  update(wallDt: number, timeScale = 1): void {
    if (this.currentStatus !== 'running' || !(wallDt > 0) || !(timeScale > 0)) return
    this.timeRemainingS = Math.max(0, this.timeRemainingS - wallDt * timeScale)
    if (this.timeRemainingS <= TIME_EPSILON_S) {
      this.timeRemainingS = 0
      this.currentStatus = 'complete'
    }
  }

  skip(): void {
    // 只在已点火时跳到满建压。提前跳过、单步和回拨仍直接使用物理工况。
    const building = (this.currentStatus === 'running' || this.currentStatus === 'paused') && this.ignitionStarted
    this.timeRemainingS = 0
    this.currentStatus = building ? 'complete' : 'skipped'
  }

  cancel(): void {
    if (this.currentStatus === 'running') this.reset()
  }

  reset(): void {
    this.timeRemainingS = this.durationS
    this.currentStatus = 'idle'
    this.handedOff = false
  }

  /** 每帧按整箭判断一次，交还物理工况后直接返回原作动器。 */
  applyToActuator(
    baseActuator: ActuatorState, flightTimeS = 0,
    command?: Pick<GuidanceCommand, 'phase' | 'engineCount' | 'throttle'>,
  ): ActuatorState {
    if (this.vehicle === 'STARSHIP' || this.currentStatus === 'idle' || this.currentStatus === 'skipped' || this.handedOff) {
      return baseActuator
    }

    if (this.currentStatus === 'complete') {
      // 首个制导周期还保留待发指令。之后只在全机满推且物理发动机仍在建压时延续展示。
      const awaitingGuidance = flightTimeS < 1 / TIMING.guidanceHz && (!command || command.phase === 'PRELAUNCH')
      const building = command?.phase === 'LIFTOFF' && command.throttle === 1 && command.engineCount === this.fullEngineCount
        && baseActuator.enginesFiring === this.fullEngineCount && baseActuator.throttleActual > 0
      if ((!awaitingGuidance && !building) || baseActuator.throttleActual >= FULL_THROTTLE || flightTimeS >= LIFTOFF_HANDOFF_LIMIT_S) {
        this.handedOff = true
        return baseActuator
      }
      return { ...baseActuator, throttleActual: 1, enginesFiring: this.fullEngineCount }
    }

    if (!this.ignitionStarted) return { ...baseActuator, throttleActual: 0, enginesFiring: 0 }
    const ignitionElapsedS = this.ignitionRemainingS - this.timeRemainingS

    let rampS = this.vehicle === 'FALCON9' ? 0.8
      : this.vehicle === 'NEW_GLENN' || this.vehicle === 'NEW_SHEPARD' ? this.ignitionRemainingS : 2.4
    let enginesFiring = this.fullEngineCount
    if (this.vehicle === 'SUPER_HEAVY') {
      // 中心 3 台、中环 10 台、外环 20 台依次加入，环序与喷口挂点一致。
      if (ignitionElapsedS < 0.6 - TIME_EPSILON_S) enginesFiring = 3
      else if (ignitionElapsedS < 1.2 - TIME_EPSILON_S) enginesFiring = 13
    } else if (this.vehicle === 'CZ10B' || this.vehicle === 'zhuque3') {
      rampS = this.vehicle === 'CZ10B' ? 1.8 : 1.5
      if (ignitionElapsedS < 0.25 - TIME_EPSILON_S) enginesFiring = 1
      else if (ignitionElapsedS < 0.55 - TIME_EPSILON_S) enginesFiring = 3
    }
    const throttleActual = ignitionElapsedS >= rampS - TIME_EPSILON_S ? 1 : clamp(ignitionElapsedS / rampS, 0, 1)
    return { ...baseActuator, throttleActual, enginesFiring }
  }
}
