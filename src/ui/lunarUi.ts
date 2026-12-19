import type { LunarSimConfig, LunarStrategyGhost } from '@/core/lunar/types'
import type { LunarCameraMode } from '@/render/lunar'
import type { AlarmCallbacks } from './alarmPanel'
import type { AutoWarpCallbacks } from './autoWarpControls'

export interface LunarHudCallbacks {
  onMuted(muted: boolean): void
  onVolume(volume: number): void
  onStrategyGhosts(ghosts: readonly LunarStrategyGhost[]): void
  onHome(): void
  onReturnToEarth?(): void
  onTogglePause(): void
  onStep(): void
  onSkipParking(): void
  onSkipFarPhasing(): void
  onSkipSampling(): void
  onSpeed(rate: number): void
  onRewind(seconds: number): void
  onRestart(config?: LunarSimConfig): void
  onCameraChange(mode: LunarCameraMode): void
  onResetView(): void
  onTrajectoryVisible(visible: boolean): void
  onHdaOverlayVisible(visible: boolean): void
  onObstacleEditor(trigger: HTMLElement): void
  onMonteCarlo(trigger: HTMLElement): void
  onToggleQuality(): void
  onDisclaimer(trigger: HTMLElement): void
  alarms: AlarmCallbacks
  autoWarp: AutoWarpCallbacks
}
