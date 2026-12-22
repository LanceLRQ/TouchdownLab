import type { CameraInputContext, CameraInputUi } from '@/app/cameraInput'
import { matchKeyboard, usesNativeActivation, type KeybindingStore, type XboxAction } from '@/app/keybindings'
import { createReentryAudio } from '@/audio/reentryAudio'
import { TIMING } from '@/core/constants'
import { defaultSkipReentryConfig } from '@/core/reentry/change5Returner'
import type { SkipReentryConfig } from '@/core/reentry/types'
import type { BilingualText } from '@/i18n'
import { SkipReentryScene } from '@/render/reentry/skipReentryScene'
import { AlarmClock, type AlarmPreset } from '@/sim/alarmClock'
import { AutoWarp } from '@/sim/autoWarp'
import { createSkipReentrySimulation } from '@/sim/skipReentrySimulation'
import { alarmReachedText, MANUAL_WARP_EXIT_TOAST } from '@/ui/autoWarpControls'
import type { ViewPreferences } from '@/ui/homeLobby'
import { playbackSpeedShortcut, STEP_SECONDS } from '@/ui/playback'
import { createSkipReentryHud, REENTRY_MILESTONES, REENTRY_SPEEDS } from '@/ui/skipReentryHud'
import { createSkipReentryMonteCarloPanel } from '@/ui/skipReentryMonteCarloPanel'

export { defaultSkipReentryConfig }

interface MissionOptions {
  onHome(): void
  onDisclaimer(trigger: HTMLElement): void
  onFlight(): void
  onConfigApplied(config: SkipReentryConfig): void
  onToggleNight(): void
  onToggleQuality(): void
  getPreferences(): Pick<ViewPreferences, 'night' | 'quality'>
  bindings: KeybindingStore
  shared: Pick<CameraInputUi, 'dismissOverlay' | 'handleGamepadAction'>
}

function flightAlarms(flight: ReturnType<typeof createSkipReentrySimulation>) {
  const { entryFpaOffsetDeg, ldScale, windSpeedMps, densityScale, guidanceMode } = flight.config
  // 扰动会移动甚至消除跃出节点。仅在非标称配置下通过同一确定性积分提前校准闹钟，不作为 NPC 的输入。
  const nominal = !entryFpaOffsetDeg && ldScale === 1 && densityScale === 1 && !windSpeedMps && guidanceMode === 'SKIP_REENTRY'
  const schedule = flight.estimatedSchedule
  const reference = nominal ? undefined : createSkipReentrySimulation(flight.config)
  reference?.stepBy(4000)
  const presets: AlarmPreset[] = []
  for (const [code, [label, labelEn], key] of REENTRY_MILESTONES) {
    const timeS = reference ? reference.events.find(e => e.code === code)?.t : schedule[key]
    if (timeS !== undefined) presets.push({ timeS, label, labelEn, terminalHold: code === 'SAFE_TOUCHDOWN' })
  }
  if (reference?.outcome && reference.outcome !== 'SAFE_TOUCHDOWN') {
    presets.push({ timeS: reference.state.t, label: '终段观察', labelEn: 'Final approach', terminalHold: true })
  }
  return presets
}

export function createSkipReentryMission(viewport: HTMLElement, initial: SkipReentryConfig, options: MissionOptions) {
  const scene = new SkipReentryScene(viewport)
  const { night, quality } = options.getPreferences()
  scene.setNightMode(night)
  scene.setQuality(quality === 'high' ? 'high' : 'fast')
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  const audio = createReentryAudio()
  const clock = new AlarmClock()
  const warp = new AutoWarp(REENTRY_SPEEDS, { enabled: true, maxRate: 32, holdSeconds: 5 }, {
    leadInSeconds: 1, rampStepWallSeconds: .18, brakeStepWallSeconds: .18,
    minCruiseGapSeconds: 10, minCruiseWallSeconds: .5,
  })
  let flight = createSkipReentrySimulation(initial)
  let presets: AlarmPreset[] = []
  let flying = false, paused = true, rate = 1, lastHudTime = -1, fps = 0
  let alert: { text: BilingualText; expires: number } | undefined
  const batch = createSkipReentryMonteCarloPanel(restart)
  const hud = createSkipReentryHud({
    onHome: options.onHome, onDisclaimer: options.onDisclaimer,
    onToggleNight() { options.onToggleNight(); draw(true) },
    onToggleQuality() { options.onToggleQuality(); draw(true) },
    onMuted: audio.setMuted, onVolume: audio.setVolume,
    onCameraChange: mode => scene.setMode(mode),
    onResetView: () => scene.cameras.resetView(),
    onTrajectoryVisible: visible => scene.setTrajectoryVisible(visible),
    onRestart: restart,
    onTogglePause() {
      if (flight.outcome) return
      paused = !paused
      if (!paused) audio.unlock()
      draw(true)
    },
    onStep() {
      if (flight.outcome) return
      paused = true
      flight.stepBy(STEP_SECONDS)
      clock.seekTo(flight.state.t)
      draw(true)
    },
    onRewind(time) {
      prepare(flight.config)
      flight.stepBy(time)
      clock.seekTo(flight.state.t)
      rate = warp.tick({ timeS: flight.state.t, wallDt: 0, alarms: clock.alarms, liftoffGraceSeconds: 15 }) ?? rate
      draw(true)
    },
    onSpeed(speed) {
      if (!REENTRY_SPEEDS.includes(speed)) return
      if (warp.enabled) {
        warp.disable()
        alert = { text: MANUAL_WARP_EXIT_TOAST, expires: performance.now() + 3000 }
      }
      rate = speed
      draw(true)
    },
    autoWarp: {
      onToggle() {
        warp.setEnabled(!warp.enabled)
        rate = warp.enabled ? warp.snapshot.config.watchRate : 1
        alert = undefined
        draw(true)
      },
      onConfigChange(patch) {
        warp.updateConfig(patch)
        if (warp.enabled) rate = warp.snapshot.rate
        draw(true)
      },
      onSkipObservation() { warp.skipObservation(); alert = undefined; draw(true) },
    },
    alarms: {
      add(timeS, label) { clock.addAlarm(timeS, label || 'T+' + timeS); draw(true) },
      toggle(id) { clock.toggleAlarm(id); draw(true) },
      remove(id) { clock.removeAlarm(id); draw(true) },
      restore() { clock.presetAlarms(presets); clock.seekTo(flight.state.t); draw(true) },
    },
    onMonteCarlo(trigger) { paused = true; draw(true); batch.open(flight.config, trigger) },
  }, options.bindings, viewport)
  hud.element.hidden = true
  viewport.parentElement!.append(hud.element, batch.element)

  function draw(force: boolean, dt = 0) {
    const frame = flight.renderFrame()
    scene.render(frame, dt, motion?.matches)
    if (!flying) return
    if (paused) audio.silence(true)
    else audio.update({ ...frame, timeScale: rate })
    if (force || frame.t - lastHudTime >= .095 || frame.outcome && lastHudTime !== frame.t) {
      hud.update({ flight, frame, fps, paused, rate, warp: warp.snapshot, alarms: clock.alarms, alert: alert?.text,
        ...options.getPreferences() })
      lastHudTime = frame.t
    }
  }

  function prepare(config: SkipReentryConfig) {
    audio.silence(true)
    flight = createSkipReentrySimulation(config)
    paused = true
    alert = undefined
    rate = 1
    warp.reset()
    scene.cameras.resetView()
  }
  function start(config: SkipReentryConfig, play: boolean) {
    batch.dismiss()
    hud.reset()
    prepare(config)
    presets = flightAlarms(flight)
    clock.presetAlarms(presets)
    warp.setEnabled(true)
    rate = warp.tick({ timeS: 0, wallDt: 0, alarms: clock.alarms, liftoffGraceSeconds: 15 }) ?? rate
    flying = true
    paused = !play
    if (play) audio.unlock()
    hud.element.hidden = false
    options.onFlight()
    draw(true)
  }
  function restart(config: SkipReentryConfig) {
    options.onConfigApplied(config)
    start(config, true)
  }
  function home() {
    batch.dismiss()
    hud.reset()
    hud.element.hidden = true
    flying = false
    prepare(flight.config)
    draw(false)
  }
  function frame(wallDt: number, currentFps: number) {
    const now = performance.now()
    let refresh = currentFps !== fps
    fps = currentFps
    if (alert && now >= alert.expires) { alert = undefined; refresh = true }
    if (flying && !paused && !flight.outcome) {
      const dt = Math.min(TIMING.maxFrameTime, wallDt)
      const timeS = flight.state.t
      const previousRate = rate
      rate = warp.tick({ timeS, wallDt: dt, alarms: clock.alarms, liftoffGraceSeconds: 15 }) ?? rate
      // 限制交给积分器的时间预算，防止一帧在高倍速下跨过闹钟。
      const lead = warp.enabled || rate > 1 ? warp.leadInSeconds : 0
      const limit = timeS + dt * rate
      const stop = clock.nextTriggerStopTime(timeS, limit, rate, lead, true)
      flight.stepBy((stop ?? limit) - timeS)
      const alarm = stop === null ? null : clock.checkAlarmTrigger(timeS, stop, rate, lead, true)
      if (alarm) {
        rate = warp.enabled ? warp.onAlarmTriggered(alarm, flight.state.t) : 1
        alert = { text: alarmReachedText(alarm, rate, warp.enabled), expires: now + 3000 }
      }
      refresh ||= !!alarm || rate !== previousRate
    }
    draw(refresh, wallDt)
  }

  function dismissOverlay() {
    const dialog = document.querySelector('dialog[open]')
    if (dialog === batch.element) batch.dismiss()
    else if (dialog && !hud.element.contains(dialog)) options.shared.dismissOverlay()
    else return hud.closeTransient()
    return true
  }
  const cameraInput = {
    getContext(target?: EventTarget | null): CameraInputContext {
      if (!flying || viewport.closest('[inert]')) return 'blocked'
      const dialog = document.querySelector('dialog[open]')
      if (dialog) return dialog.classList.contains('ui-reset-confirm') ? 'confirmReset' : 'overlay'
      const focus = target instanceof Element ? target : document.activeElement
      return focus?.closest('input, textarea, select, [contenteditable="true"]') ? 'blocked' : 'SIMULATION'
    },
    applyViewInput(yaw: number, pitch: number, zoom: number) { scene.cameras.applyViewInput(yaw, pitch, zoom) },
    resetView() { scene.cameras.resetView() },
    togglePlayback() { hud.handleShortcut('togglePause') },
    cycleCamera(dir: -1 | 1) { hud.handleShortcut(dir > 0 ? 'nextCamera' : 'prevCamera') },
    toggleCleanView() { hud.handleShortcut('toggleCleanView') },
    stepTimeScale(dir: -1 | 1) { hud.handleShortcut(dir > 0 ? 'speedUp' : 'speedDown') },
    dismissOverlay, confirmReset: hud.confirmReset,
    handleGamepadAction(action: XboxAction) {
      const dialog = document.querySelector('dialog[open]')
      if (action === 'dismissOrBack') dismissOverlay()
      else if (action === 'toggleHelp' && (!dialog || dialog.classList.contains('ui-help-modal'))) options.shared.handleGamepadAction(action)
      else if (action === 'toggleDecisionLog' && (!dialog || dialog.classList.contains('skip-log'))) hud.handleShortcut(action)
      else if (!dialog && (action === 'rewind15s' || action === 'resetFlight' || action === 'toggleMute' || action === 'toggleNightMode')) hud.handleShortcut(action)
    },
  }
  function keyDown(event: KeyboardEvent) {
    if (!flying || event.defaultPrevented || event.repeat || event.isComposing || viewport.closest('[inert]')) return
    if (event.key === 'Escape') {
      if (dismissOverlay()) event.preventDefault()
      return
    }
    const action = matchKeyboard(event, options.bindings.current.keyboard) ?? playbackSpeedShortcut(event)
    if (!action || usesNativeActivation(event) || action === 'resetView' || action === 'resetViewAlt') return
    if (cameraInput.getContext(event.target) !== 'SIMULATION' &&
      !(action === 'toggleDecisionLog' && hud.element.querySelector('.skip-log[open]'))) return
    if (hud.handleShortcut(action)) event.preventDefault()
  }
  const listeners = new AbortController()
  const { signal } = listeners
  function unlock() { if (flying) audio.unlock() }
  window.addEventListener('keydown', keyDown, { signal })
  window.addEventListener('keydown', unlock, { signal, capture: true })
  window.addEventListener('click', unlock, { signal, capture: true })
  return { scene, cameraInput, frame, home, start, prepare, defaults: defaultSkipReentryConfig,
    ...import.meta.env.MODE === 'toy' && {
      suspend() {
        const current = flight, wasPaused = paused
        paused = true
        audio.silence(true)
        return () => { if (flying && flight === current) paused = wasPaused }
      },
    },
    openBatch(config: SkipReentryConfig) { batch.open(config, document.activeElement instanceof HTMLElement ? document.activeElement : undefined) },
    dispose() {
      listeners.abort()
      flying = false
      audio.dispose()
      hud.dispose()
      batch.dispose()
      scene.dispose()
    },
  }
}
