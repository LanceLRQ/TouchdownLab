import type { CameraInputContext, CameraInputUi } from '@/app/cameraInput'
import { matchKeyboard, usesNativeActivation, type KeybindingStore, type XboxAction } from '@/app/keybindings'
import { createMarsAudio } from '@/audio/marsAudio'
import { TIMING } from '@/core/constants'
import { defaultMarsConfig } from '@/core/mars/tianwen1Spec'
import type { MarsEstimatedSchedule, MarsSimConfig } from '@/core/mars/types'
import type { BilingualText } from '@/i18n'
import { marsInsetMode } from '@/render/mars/marsCameras'
import { MarsSceneController } from '@/render/mars/marsSceneController'
import { AlarmClock, type AlarmPreset } from '@/sim/alarmClock'
import { AutoWarp } from '@/sim/autoWarp'
import { createMarsSimulation, type MarsSimulation } from '@/sim/marsSimulation'
import { alarmReachedText, MANUAL_WARP_EXIT_TOAST } from '@/ui/autoWarpControls'
import type { ViewPreferences } from '@/ui/homeLobby'
import { createMarsHud, MARS_MILESTONES, MARS_SPEEDS } from '@/ui/marsHud'
import { createMarsMonteCarloPanel } from '@/ui/marsMonteCarloPanel'
import { createMarsObstacleEditor } from '@/ui/marsObstacleEditor'
import { playbackSpeedShortcut, STEP_SECONDS } from '@/ui/playback'

export { defaultMarsConfig }

interface MissionOptions {
  onHome(): void
  onSavePhoto?(): void
  onDisclaimer(trigger: HTMLElement): void
  onFlight(): void
  onConfigApplied(config: MarsSimConfig): void
  onToggleQuality(): void
  onContextLostChange?(lost: boolean): void
  getPreferences(): Pick<ViewPreferences, 'quality'>
  bindings: KeybindingStore
  shared: Pick<CameraInputUi, 'dismissOverlay' | 'handleGamepadAction'>
}

// 标称时刻由仿真提供。环境或质量拉偏时用同配置自动飞行校准，绝不将预演结果送回制导。
function flightAlarms(flight: MarsSimulation) {
  const c = flight.config, defaults = defaultMarsConfig({ profile: c.profile })
  const perturbed = c.densityScale !== 1 || c.windSpeedMps !== defaults.windSpeedMps || c.windDirDeg !== defaults.windDirDeg ||
    c.entryFpaOffsetDeg !== 0 || c.initialPropellantKg !== defaults.initialPropellantKg || c.dustOpacity !== defaults.dustOpacity ||
    c.terrainPreset !== defaults.terrainPreset || c.strategy !== defaults.strategy || c.customObstacles.length || c.seed !== defaults.seed
  const reference = perturbed ? createMarsSimulation({ ...c, manualEdlGates: false, manualSitePick: false }) : undefined
  reference?.stepBy(2000)
  const schedule = { ...flight.estimatedSchedule }
  const presets: AlarmPreset[] = []
  for (const [phase, [label, labelEn], key] of MARS_MILESTONES) {
    const code = phase === 'SEPARATION' ? 'ORBITER_SEPARATION' : phase
    const timeS = key === 'egressS' ? schedule.touchdownS + 2 :
      reference ? reference.events.find(event => event.code === code)?.t : schedule[key]
    if (timeS === undefined || key === 'egressS' && reference && reference.outcome !== 'SAFE_TOUCHDOWN') continue
    if (key !== 'egressS') schedule[key] = timeS
    presets.push({ timeS, label, labelEn, terminalHold: key === 'touchdownS' })
  }
  if (reference && reference.outcome !== 'SAFE_TOUCHDOWN') {
    presets.push({ timeS: reference.state.t, label: '终段观察', labelEn: 'Final approach', terminalHold: true })
  }
  return { presets, schedule }
}

export function createMarsMission(viewport: HTMLElement, initial: MarsSimConfig, options: MissionOptions) {
  let flight = createMarsSimulation(initial)
  function createScene() {
    return new MarsSceneController(viewport, flight.terrain, {
      initialQuality: options.getPreferences().quality, onContextLostChange: options.onContextLostChange,
    })
  }
  let scene = createScene()
  const audio = createMarsAudio()
  const clock = new AlarmClock()
  const warp = new AutoWarp(MARS_SPEEDS, { enabled: true, maxRate: 16, holdSeconds: 5 }, {
    leadInSeconds: 1, rampStepWallSeconds: .18, brakeStepWallSeconds: .18,
    minCruiseGapSeconds: 10, minCruiseWallSeconds: .5,
  })
  let flying = false, disposed = false, lastHudTime = -1, fps = 0
  let presets: AlarmPreset[] = [], schedule: MarsEstimatedSchedule
  let alert: { text: BilingualText; expires: number } | undefined
  let overlay = true, trajectory = true
  const held = new Map<string, number>()
  let pinned = false
  const batch = createMarsMonteCarloPanel(restart)
  const editor = createMarsObstacleEditor(customObstacles => restart({ ...flight.config, customObstacles }))
  const hud = createMarsHud({
    onHome: options.onHome, onDisclaimer: options.onDisclaimer,
    onToggleQuality() { options.onToggleQuality(); draw(true) },
    onMuted: audio.setMuted, onVolume: audio.setVolume,
    onCameraChange(mode) { scene.setCameraMode(mode); if (flying) draw(true) },
    onSwapCamera() { scene.swapInsetCamera(); draw(true) },
    onResetView: () => scene.resetView(),
    onTrajectoryVisible(visible) { trajectory = visible; scene.setTrajectoryVisible(visible) },
    onHdaOverlayVisible(visible) { overlay = visible; scene.setHdaOverlayVisible(visible) },
    onRestart: restart,
    onTogglePause() {
      if (flight.state.phase === 'FAILED') return
      flight.setPaused(!flight.paused)
      if (!flight.paused) audio.unlock()
      draw(true)
    },
    onStep() {
      flight.setPaused(true)
      flight.stepBy(STEP_SECONDS)
      syncTime()
    },
    onRewind(time) {
      audio.silence(true)
      releaseInput()
      flight.rewindTo(time)
      if (flight.rover.throttle || flight.rover.steer) flight.setRoverDriveInput(0, 0)
      syncTime()
    },
    onStartRoverEgress() {
      if (!flight.startRoverEgress()) return
      flight.setTimeScale(1)
      flight.setPaused(false)
      syncTime()
    },
    onManualMode(mode, enabled) {
      const waiting = flight.manualSite.status === 'AWAITING'
      if (mode === 'manualEdlGates') flight.setManualEdlGates(enabled)
      else flight.setManualSitePick(enabled)
      held.clear()
      if (waiting && !enabled && mode === 'manualSitePick') resumeDescent()
      else draw(true)
    },
    onManualGate(gate) {
      if (gate === 'left' || gate === 'right') flight.setManualBankBiasDeg(flight.manualGates.bankBiasDeg + (gate === 'left' ? -15 : 15))
      if (gate === 'reverse') flight.triggerManualBankReversal()
      if (gate === 'trim') flight.triggerManualTrimWing()
      if (gate === 'chute') flight.triggerManualParachute()
      if (gate === 'backshell') flight.triggerManualBackshellSep()
      if (gate === 'auto') flight.setManualEdlGates(false)
      draw(true)
    },
    onAvoidance(dir) { flight.setManualAvoidanceDir(dir); draw(true) },
    onPickSite: previewSite,
    onToggleAiHint(show) { flight.setShowAiHint(show); draw(true) },
    onConfirmManualSite() { if (flight.confirmManualSite()) resumeDescent() },
    onDeferManualSite() { if (flight.deferManualSiteToAi()) resumeDescent() },
    onRetryManualSite() { if (flight.retryManualSite()) syncTime() },
    onWatchAiSite() { if (flight.watchAiSite()) resumeDescent() },
    onObstacleEditor(trigger) { flight.setPaused(true); draw(true); editor.open(flight.config, trigger) },
    onDrive(throttle, steer) { flight.setRoverDriveInput(throttle, steer) },
    onSelfie(active) {
      releaseInput()
      if (!flight.triggerSelfieCamera(active)) return
      scene.setCameraMode('FOLLOW')
      warp.disable()
      flight.setTimeScale(1)
      flight.setPaused(false)
      draw(true)
    },
    onSavePhoto() {
      if (import.meta.env.MODE === 'toy' && options.onSavePhoto) return options.onSavePhoto()
      const link = document.createElement('a')
      link.href = scene.capturePhoto()
      link.download = 'Tianwen-1-Zhurong.png'
      document.body.append(link)
      link.click()
      link.remove()
    },
    onSpeed(speed) {
      if (!MARS_SPEEDS.includes(speed)) return
      if (warp.enabled) {
        warp.disable()
        alert = { text: MANUAL_WARP_EXIT_TOAST, expires: performance.now() + 3000 }
      }
      flight.setTimeScale(speed)
      draw(true)
    },
    autoWarp: {
      onToggle() {
        warp.setEnabled(!warp.enabled)
        flight.setTimeScale(warp.enabled ? warp.snapshot.config.watchRate : 1)
        alert = undefined
        draw(true)
      },
      onConfigChange(patch) {
        warp.updateConfig(patch)
        if (warp.enabled) flight.setTimeScale(warp.snapshot.rate)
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
    onMonteCarlo(trigger) { flight.setPaused(true); draw(true); batch.open(flight.config, trigger) },
  }, options.bindings, viewport)
  hud.element.hidden = true
  viewport.parentElement!.append(hud.element, batch.element, editor.element)

  function previewSite(x: number, y: number, pin = false) {
    // 点选后保留落点，避免鼠标移向确认按钮时扫过另一片地形。
    if (pinned && !pin) return
    const previous = flight.manualSite.preview?.candidate
    pinned = pin
    if (previous?.x === x && previous.y === y) return
    flight.setManualSitePreview(x, y)
    draw(true)
  }

  function resumeDescent() {
    if (scene.getCameraMode() === 'HAZARDS') scene.setCameraMode('FOLLOW')
    syncTime()
  }

  function draw(force: boolean, dt = 0) {
    const frame = flight.renderFrame()
    if (flying) {
      if (frame.phase === 'FAILED') flight.setPaused(true)
      const { paused, timeScale: rate } = flight
      audio.update({ ...frame, paused, timeScale: rate })
      if (force || frame.t - lastHudTime >= .095) {
        const { insetMode } = scene.cameras
        hud.update({ flight, frame, fps, paused, rate, schedule, warp: warp.snapshot, alarms: clock.alarms,
          alert: alert?.text, quality: options.getPreferences().quality, camera: scene.getCameraMode(),
          insetMode: insetMode === 'ONBOARD' ? marsInsetMode(frame) : insetMode })
        lastHudTime = frame.t
      }
    }
    const inset = hud.cameraInset
    scene.update(frame, dt, flying && inset.visible ? inset.canvas : undefined)
  }

  function syncTime() {
    releaseInput()
    pinned = false
    alert = undefined
    clock.seekTo(flight.state.t)
    warp.reset()
    tickWarp(0)
    draw(true)
  }

  function prepare(config: MarsSimConfig) {
    audio.silence(true)
    pinned = false
    const previous = flight.config
    flight = createMarsSimulation(config)
    if (previous.terrainPreset !== config.terrainPreset || previous.seed !== config.seed ||
      JSON.stringify(previous.customObstacles) !== JSON.stringify(config.customObstacles)) {
      scene.dispose()
      scene = createScene()
      scene.setTrajectoryVisible(trajectory)
      scene.setHdaOverlayVisible(overlay)
    }
    scene.resetView()
    held.clear()
    alert = undefined
    warp.reset()
  }

  function start(config: MarsSimConfig, play: boolean) {
    flying = false
    batch.dismiss()
    editor.dismiss()
    hud.reset()
    prepare(config)
    const calibrated = flightAlarms(flight)
    presets = calibrated.presets
    schedule = calibrated.schedule
    clock.presetAlarms(presets)
    warp.setEnabled(true)
    tickWarp(0)
    flying = true
    flight.setPaused(!play)
    if (play) audio.unlock()
    hud.element.hidden = false
    options.onFlight()
    draw(true)
  }

  function restart(config: MarsSimConfig) {
    options.onConfigApplied(config)
    start(config, true)
  }

  function home() {
    flying = false
    batch.dismiss()
    editor.dismiss()
    hud.reset()
    hud.element.hidden = true
    if (flight.events.length || flight.state.t || !flight.paused) prepare(flight.config)
    audio.silence(true)
    held.clear()
    draw(false)
  }

  function tickWarp(wallDt: number) {
    const { phase, manualGates } = flight.state
    const commandWindow = manualGates.enabled && (phase === 'HYPERSONIC_ENTRY' && flight.derived.mach <= 3.2 ||
      phase === 'TRIM_WING_DEPLOY' || phase === 'HEATSHIELD_JETTISON' && flight.derived.altitudeAglM <= 2700)
    const rate = warp.tick({ timeS: flight.state.t, wallDt, alarms: clock.alarms, liftoffGraceSeconds: 15, momentaryHold: commandWindow,
      terminalPhase: !!flight.outcome || flight.state.phase === 'FINAL_DESCENT' })
    if (rate !== null) flight.setTimeScale(rate)
  }

  function frame(wallDt: number, currentFps: number) {
    if (disposed) return
    const dt = Math.min(TIMING.maxFrameTime, wallDt)
    const now = performance.now()
    let refresh = currentFps !== fps
    fps = currentFps
    if (alert && now >= alert.expires) { alert = undefined; refresh = true }
    if (held.size && cameraInput.getContext() === 'SIMULATION') {
      const down = (key: string) => Number(held.has(key) && (key !== 's' && key !== 'e' || now - held.get(key)! >= 180))
      scene.applyViewInput((down('d') - down('a')) * dt * 1.8, (down('w') - down('s')) * dt * 1.4, (down('e') - down('q')) * dt * 1.6)
    }
    if (flying && !flight.paused) {
      const roverPhase = flight.rover.phase
      const timeS = flight.state.t, previousRate = flight.timeScale, phase = flight.state.phase
      tickWarp(dt)
      const rate = flight.timeScale
      const lead = warp.enabled || rate > 1 ? warp.leadInSeconds : 0
      const budget = flight.accumulatedTimeS
      const stop = clock.nextTriggerStopTime(timeS, timeS + budget + dt * rate, rate, lead, true)
      if (stop === null) flight.advance(dt)
      else flight.stepBy(stop - timeS - budget)
      const alarm = stop === null ? null : clock.checkAlarmTrigger(timeS, stop, rate, lead, true)
      if (alarm) {
        flight.setTimeScale(warp.enabled ? warp.onAlarmTriggered(alarm, flight.state.t) : 1)
        alert = { text: alarmReachedText(alarm, flight.timeScale, warp.enabled), expires: now + 3000 }
        // 提前量覆盖了整个剩余航段时，仍用观察倍速消费当前帧。
        if (stop === timeS) flight.advance(dt)
      }
      if (flight.manualSite.status === 'AWAITING') {
        warp.disable()
        clock.seekTo(flight.state.t)
        alert = undefined
      }
      if (phase !== flight.state.phase || roverPhase !== flight.rover.phase) held.clear()
      refresh ||= !!alarm || flight.paused || phase !== flight.state.phase || previousRate !== flight.timeScale || roverPhase !== flight.rover.phase
    }
    draw(refresh, wallDt)
  }

  function dismissOverlay() {
    const dialog = document.querySelector('dialog[open]')
    if (dialog === editor.element) editor.dismiss()
    else if (dialog === batch.element) batch.dismiss()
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
    applyViewInput(yaw: number, pitch: number, zoom: number) { scene.applyViewInput(yaw, pitch, zoom) },
    resetView() { scene.resetView() },
    togglePlayback() { hud.handleShortcut('togglePause') },
    cycleCamera(dir: -1 | 1) { hud.handleShortcut(dir > 0 ? 'nextCamera' : 'prevCamera') },
    toggleCleanView() { hud.handleShortcut('toggleCleanView') },
    stepTimeScale(dir: -1 | 1) { hud.handleShortcut(dir > 0 ? 'speedUp' : 'speedDown') },
    dismissOverlay, confirmReset: hud.confirmReset,
    handleGamepadAction(action: XboxAction) {
      const dialog = document.querySelector('dialog[open]')
      if (action === 'dismissOrBack') dismissOverlay()
      else if (action === 'toggleHelp' && (!dialog || dialog.classList.contains('ui-help-modal'))) options.shared.handleGamepadAction(action)
      else if (action === 'toggleDecisionLog' && (!dialog || dialog.classList.contains('mars-log'))) hud.handleShortcut(action)
      else if (!dialog && (action === 'rewind15s' || action === 'resetFlight' || action === 'toggleMute')) hud.handleShortcut(action)
    },
  }

  function releaseInput() {
    held.clear()
    hud.gameplay.releaseDrive()
  }
  function gameplayKey(event: KeyboardEvent) {
    if (!flying || event.type === 'keydown' && (event.defaultPrevented || event.isComposing || event.altKey ||
      event.metaKey || event.ctrlKey || cameraInput.getContext(event.target) !== 'SIMULATION')) return
    const key = event.code.startsWith('Key') ? event.code.slice(3) : event.key.toUpperCase()
    if (!hud.gameplay.press(key, event.type === 'keydown', event.repeat)) return
    held.delete(key.toLowerCase())
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  function keyDown(event: KeyboardEvent) {
    if (!flying || event.defaultPrevented || event.repeat || event.isComposing || viewport.closest('[inert]')) return
    if (event.key === 'Escape') {
      if (dismissOverlay()) event.preventDefault()
      return
    }
    const action = matchKeyboard(event, options.bindings.current.keyboard) ?? playbackSpeedShortcut(event)
    if (usesNativeActivation(event) || action === 'resetView' || action === 'resetViewAlt') return
    if (cameraInput.getContext(event.target) !== 'SIMULATION' &&
      !(action === 'toggleDecisionLog' && hud.element.querySelector('.mars-log[open]'))) return
    const key = event.key.toLowerCase()
    // S / E 短按保留共享 HUD 快捷键，长按才连续俯仰或变焦。
    if (!event.metaKey && !event.ctrlKey && !event.altKey && /^[wasdqe]$/.test(key) &&
      (!action || key === 's' && action === 'toggleInstruments' || key === 'e' && action === 'toggleEngineering')) {
      held.set(key, performance.now())
      event.preventDefault()
    } else if (action && hud.handleShortcut(action)) event.preventDefault()
  }
  const listeners = new AbortController()
  const { signal } = listeners
  function unlock() { if (flying) audio.unlock() }
  window.addEventListener('keydown', keyDown, { signal })
  window.addEventListener('keyup', event => {
    const key = event.key.toLowerCase(), pressed = held.get(key)
    held.delete(key)
    if (pressed === undefined || performance.now() - pressed >= 180 || cameraInput.getContext(event.target) !== 'SIMULATION') return
    const action = matchKeyboard(event, options.bindings.current.keyboard)
    if (action === 'toggleInstruments' || action === 'toggleEngineering') hud.handleShortcut(action)
  }, { signal })
  window.addEventListener('blur', releaseInput, { signal })
  document.addEventListener('visibilitychange', releaseInput, { signal })
  document.addEventListener('focusin', event => {
    if (cameraInput.getContext(event.target) !== 'SIMULATION') releaseInput()
  }, { signal })
  window.addEventListener('keydown', unlock, { signal, capture: true })
  window.addEventListener('click', unlock, { signal, capture: true })
  window.addEventListener('keydown', gameplayKey, { signal, capture: true })
  window.addEventListener('keyup', gameplayKey, { signal, capture: true })

  let tap: PointerEvent | undefined
  function pickTerrain(event: MouseEvent, pin: boolean) {
    if (!flying || flight.manualSite.status !== 'AWAITING' || !(event.target instanceof HTMLCanvasElement) ||
      pinned && !pin || cameraInput.getContext(event.target) !== 'SIMULATION') return
    const point = scene.pickGroundPoint(event.clientX, event.clientY)
    if (point) previewSite(point.x, point.y, pin)
  }
  viewport.addEventListener('pointerdown', event => {
    tap = event.button === 0 && event.isPrimary && !event.shiftKey ? event : undefined
  }, { signal })
  viewport.addEventListener('pointermove', event => {
    if (tap && Math.hypot(event.clientX - tap.clientX, event.clientY - tap.clientY) >= 6) tap = undefined
    if (!event.buttons && event.pointerType !== 'touch') pickTerrain(event, false)
  }, { signal })
  viewport.addEventListener('pointercancel', () => { tap = undefined }, { signal })
  viewport.addEventListener('pointerup', event => {
    if (tap && event.pointerId === tap.pointerId && event.target === tap.target &&
      Math.hypot(event.clientX - tap.clientX, event.clientY - tap.clientY) < 6) pickTerrain(event, true)
    tap = undefined
  }, { signal })
  return {
    get scene() { return scene },
    cameraInput, frame, home, start, prepare, defaults: defaultMarsConfig,
    ...import.meta.env.MODE === 'toy' && {
      suspend() {
        const current = flight, paused = current.paused
        current.setPaused(true)
        releaseInput()
        tap = undefined
        audio.silence(true)
        return () => { if (flying && flight === current) current.setPaused(paused) }
      },
    },
    openBatch(config: MarsSimConfig) { batch.open(config, document.activeElement instanceof HTMLElement ? document.activeElement : undefined) },
    dispose() {
      if (disposed) return
      disposed = true
      listeners.abort()
      flying = false
      audio.dispose()
      hud.dispose()
      batch.dispose()
      editor.dispose()
      scene.dispose()
    },
  }
}
