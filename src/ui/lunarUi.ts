import type { LunarSimConfig, LunarStrategyGhost, ManualDockingInput, ManualSiteAssessment } from '@/core/lunar/types'
import type { LunarCameraMode } from '@/render/lunar'
import type { AlarmCallbacks } from './alarmPanel'
import type { AutoWarpCallbacks } from './autoWarpControls'

export const MANUAL_SITE_LABEL = ['100 m 人工选址', 'Manual site at 100 m'] as const

export interface LunarSiteCallbacks {
  onManualHover?(x: number, y: number): ManualSiteAssessment | undefined
  onManualPick?(x: number, y: number): void
  onConfirmManualSite?(): void
  onDeferManualSite?(): void
  onToggleAiHint?(show: boolean): void
  onToggleManualMode?(enabled: boolean): void
}

export interface LunarHudCallbacks extends LunarSiteCallbacks {
  onToggleManualDocking?(enabled: boolean): void
  onManualDockingInput?(patch: Partial<ManualDockingInput>): void
  onSkipToHold30m?(): void
  onRetryDocking?(): void
  onRetryManualSite?(): void
  onWatchAiSite?(): void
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
