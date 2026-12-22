import { createLunarAudio } from '@/audio/lunarAudio'
import type { CameraInputContext, CameraInputUi } from '@/app/cameraInput'
import { matchKeyboard, usesNativeActivation, type KeybindingStore, type XboxAction } from '@/app/keybindings'
import { TIMING } from '@/core/constants'
import { Q } from '@/core/math'
import { LUNAR_ASCENT } from '@/core/lunar/lunarConstants'
import { isOrbitalLunarProfile, type LunarSimConfig } from '@/core/lunar/types'
import type { LunarSceneController } from '@/render/lunar'
import { lunarCameraStage } from '@/render/lunar/lunarCameras'
import { advanceToAlarm, AlarmClock } from '@/sim/alarmClock'
import { AutoWarp } from '@/sim/autoWarp'
import { createLunarSimulation, LUNAR_PHYSICS_DT } from '@/sim/lunarSimulation'
import { lunarAlarms, lunarDefaultMaxRate, LUNAR_RATES, LUNAR_START_HOLD_S } from '@/sim/lunarWarp'
import { alarmReachedText, MANUAL_WARP_EXIT_TOAST, type AutoWarpCallbacks } from '@/ui/autoWarpControls'
import { playbackSpeedShortcut, STEP_SECONDS } from '@/ui/playback'
import { createLunarHud } from '@/ui/lunarHud'
import { createLunarMonteCarloPanel } from '@/ui/lunarMonteCarloPanel'
import { createLunarObstacleEditor } from '@/ui/lunarObstacleEditor'
import { defaultLunarSimConfig } from '@/vehicle/change4'

export { defaultLunarSimConfig }

export function createLunarMission(
  viewport: HTMLElement, scene: LunarSceneController, initial: LunarSimConfig,
  onHome: () => void, onFlight: () => void, onConfigApplied: (config: LunarSimConfig) => void,
  onToggleQuality: () => void, onDisclaimer: (trigger: HTMLElement) => void, bindings: KeybindingStore,
  shared: Pick<CameraInputUi, 'dismissOverlay' | 'handleGamepadAction'>,
  onReturnToEarth?: () => void,
) {
  let simulation = createLunarSimulation(initial)
  const audio = createLunarAudio()
  const clock = new AlarmClock()
  const warp = new AutoWarp(LUNAR_RATES[initial.profile], { maxRate: lunarDefaultMaxRate(initial.profile) }, {
    leadInSeconds: 1, rampStepWallSeconds: 0.15, brakeStepWallSeconds: 0.15,
    minCruiseGapSeconds: 10, minCruiseWallSeconds: 0.5,
  })
  const playback = {
    get config() { return simulation },
    get accumulatedTimeS() { return simulation.accumulatedTimeS },
    advance(seconds: number) { return simulation.advance(seconds) },
  }
  // 面板的观察倍速用于后续节点，开场保护期间始终以 1× 计时。
  let pendingWatchRate: number | undefined
  function finishOpening() {
    if (pendingWatchRate === undefined) return
    warp.updateConfig({ watchRate: pendingWatchRate })
    pendingWatchRate = undefined
  }
  const autoWarp: AutoWarpCallbacks = {
    onToggle() {
      if (simulation.manualSite.status === 'AWAITING' || simulation.frame.rendezvous?.manualControl) return
      alert = undefined
      warp.setEnabled(!warp.enabled)
      if (warp.enabled && simulation.state.t === 0) syncAlarms()
      if (warp.enabled) simulation.setTimeScale(warp.snapshot.config.watchRate)
      draw(true)
    },
    onConfigChange(patch) {
      if (pendingWatchRate !== undefined && patch.watchRate !== undefined) {
        pendingWatchRate = patch.watchRate
        warp.updateConfig({ ...patch, watchRate: 1 })
      } else warp.updateConfig(patch)
      draw(true)
    },
    onSkipObservation() { warp.skipObservation(); finishOpening(); alert = undefined; draw(true) },
  }
  function openingHoldS() {
    return simulation.config.profile === 'CE5_SURFACE_ASCENT' ? LUNAR_ASCENT.turnS : LUNAR_START_HOLD_S
  }
  function tickWarp(wallDt: number) {
    const timeS = simulation.state.t
    if (timeS >= openingHoldS()) finishOpening()
    return warp.tick({ timeS, wallDt, alarms: clock.alarms, liftoffGraceSeconds: openingHoldS() })
  }
  function syncAlarms() {
    const { t } = simulation.state
    if (t < openingHoldS()) {
      pendingWatchRate ??= warp.snapshot.config.watchRate
      warp.updateConfig({ watchRate: 1 })
    }
    if (t > 0) return clock.seekTo(t)
    // seekTo 会跳过目标节点。零秒先触发一次，再以零耗时刷新倒计时和下一节点。
    clock.resetTriggered()
    const start = clock.checkAlarmTrigger(0, 0, 1, 0, true)
    if (start && warp.enabled) warp.onAlarmTriggered(start, 0)
    tickWarp(0)
  }
  let flying = false
  let awaitingSite = false
  let fps = 0
  let lastHudTime = -1
  let alert: { expiresMs: number; text: ReturnType<typeof alarmReachedText> } | undefined
  const batch = createLunarMonteCarloPanel(config => { onConfigApplied(config); start(config, false) })
  const editor = createLunarObstacleEditor(customObstacles => {
    const next = { ...simulation.config, timeScale: simulation.timeScale, customObstacles }
    onConfigApplied(next)
    start(next, true)
  })
  const hud = createLunarHud({
    onHome, onToggleQuality, onDisclaimer, onReturnToEarth,
    onMuted: audio.setMuted, onVolume: audio.setVolume,
    onStrategyGhosts: ghosts => scene.setStrategyGhosts(ghosts),
    onResetView: () => scene.resetView(),
    onTrajectoryVisible: visible => scene.setTrajectoryVisible(visible),
    onHdaOverlayVisible: visible => scene.setHdaOverlayVisible(visible),
    onCameraChange: mode => scene.setCameraMode(mode),
    onToggleManualDocking: toggleManualDocking,
    onManualDockingInput(patch) {
      simulation.setManualDockingInput(patch)
      if (patch.fineMode !== undefined || patch.sasEnabled !== undefined) draw(true)
    },
    onSkipToHold30m() {
      if (!simulation.skipToDockingHold30m()) return
      stopWarp()
      draw(true)
    },
    onRetryDocking() {
      if (simulation.retryDockingFromTakeover()) afterRewind()
    },
    onToggleManualMode(enabled) { simulation.setManualSitePick(enabled); draw(true) },
    onManualHover: (x, y) => simulation.evaluateManualSiteAt(x, y),
    onManualPick: previewSite,
    onToggleAiHint(show) { simulation.setShowAiHint(show); draw(true) },
    onConfirmManualSite() { if (simulation.confirmManualSite()) draw(true) },
    onDeferManualSite() { if (simulation.deferManualSiteToAi()) draw(true) },
    onRetryManualSite() { if (simulation.retryManualSite()) afterRewind() },
    onWatchAiSite() {
      if (simulation.watchAiSite()) { warp.disable(); afterRewind() }
    },
    onTogglePause() { simulation.setPaused(!simulation.paused); draw(true) },
    onStep() {
      simulation.setPaused(true)
      simulation.stepBy(STEP_SECONDS)
      clock.seekTo(simulation.state.t)
      draw(true)
    },
    onSkipParking() {
      const pdi = simulation.estimatedSchedule.pdiIgnitionS
      if (simulation.state.phase !== 'TRANSFER_COAST' || !pdi) return
      simulation.stepBy(pdi - simulation.state.t - 45)
      clock.seekTo(simulation.state.t)
      warp.reset()
      alert = undefined
      draw(true)
    },
    onSkipFarPhasing() {
      simulation.skipFarPhasing()
      clock.seekTo(simulation.state.t)
      warp.reset()
      alert = undefined
      draw(true)
    },
    onSkipSampling() {
      simulation.skipSampling()
      clock.seekTo(simulation.state.t)
      warp.reset()
      draw(true)
    },
    onSpeed(rate) {
      if (warp.enabled) {
        warp.disable()
        alert = { text: MANUAL_WARP_EXIT_TOAST, expiresMs: performance.now() + 3500 }
      }
      simulation.setTimeScale(rate)
      draw(true)
    },
    autoWarp,
    alarms: {
      add(timeS, label) { clock.addAlarm(timeS, label || 'T+' + timeS); draw(true) },
      remove(id) { clock.removeAlarm(id); draw(true) },
      toggle(id) { clock.toggleAlarm(id); draw(true) },
      restore() {
        clock.presetAlarms(lunarAlarms(simulation.estimatedSchedule))
        syncAlarms()
        draw(true)
      },
    },
    onRewind(t) { simulation.rewindTo(t); afterRewind() },
    onRestart(config) {
      if (config) onConfigApplied(config)
      start(config ?? { ...simulation.config, timeScale: simulation.timeScale }, true)
    },
    onObstacleEditor(trigger) { simulation.setPaused(true); draw(true); editor.open(simulation.config, trigger) },
    onMonteCarlo(trigger) { simulation.setPaused(true); draw(true); batch.open(simulation.config, trigger) },
  }, bindings, viewport)
  hud.setFlightVisible(false)
  viewport.parentElement!.append(hud.element, batch.element, editor.element)
  scene.setTerrain(simulation.terrain)

  function stopWarp() {
    warp.disable()
    warp.reset()
    finishOpening()
    alert = undefined
    simulation.setTimeScale(1)
    clock.seekTo(simulation.state.t)
  }

  function toggleManualDocking(enabled: boolean) {
    if (!simulation.setManualDocking(enabled)) return
    hud.dockingHud.clearInput()
    if (enabled) {
      stopWarp()
      hud.selectCamera(1)
    }
    draw(true)
  }

  function afterRewind() {
    hud.dockingHud.clearInput()
    alert = undefined
    audio.silence(true)
    scene.reset()
    if (simulation.frame.rendezvous?.manualControl) {
      stopWarp()
      hud.selectCamera(1)
    } else {
      warp.reset()
      syncAlarms()
      if (warp.enabled) simulation.setTimeScale(warp.snapshot.config.watchRate)
    }
    if (hud.ghosts.length) scene.setStrategyGhosts(hud.ghosts)
    draw(true)
  }

  function previewSite(x: number, y: number) {
    simulation.setManualSitePreview(x, y)
    draw(true)
  }

  function draw(force = false, wallDt?: number) {
    const frame = simulation.frame
    const awaiting = flying && !!frame.manualSite?.awaiting
    if (awaiting && !awaitingSite) {
      warp.disable()
      warp.reset()
      alert = undefined
      clock.seekTo(frame.t)
      force = true
    }
    awaitingSite = awaiting
    if (flying) {
      if (simulation.paused) audio.silence(true)
      else audio.update({
        t: frame.t, paused: simulation.paused, timeScale: simulation.timeScale, outcome: simulation.outcome,
        ascent: frame.ascent, rendezvous: frame.rendezvous, sampling: frame.sampling, mainThrottle: frame.mainThrottle, rcsThrottle: frame.rcsThrottle,
        rcsTranslation: frame.rcsTranslation, manualRcsCommanded: simulation.manualRcsCommanded, legCompression: frame.legCompression,
        verticalSpeed: simulation.state.touchdown?.verticalSpeed ?? simulation.state.velocity.z,
      })
      if (force || hud.cameraStage !== lunarCameraStage(frame) || frame.t - lastHudTime >= 0.095 || simulation.outcome && frame.t !== lastHudTime) {
        const snapshot = warp.snapshot
        const display = pendingWatchRate === undefined || pendingWatchRate === snapshot.config.watchRate ? snapshot
          : { ...snapshot, config: { ...snapshot.config, watchRate: pendingWatchRate } }
        hud.update(simulation, frame, fps, display, clock.alarms, alert?.text)
        lastHudTime = frame.t
      }
      scene.render({ ...frame, trajectory: simulation.telemetry }, wallDt)
      if (frame.rendezvous) hud.dockingHud.draw(frame.rendezvous, scene.cameras?.dockingView)
      const inset = hud.cameraInset
      if (inset.visible && scene.renderCameraInset(inset.canvas, inset.mode, inset.angles) && frame.rendezvous) {
        inset.drawOptical(frame.rendezvous)
      }
    } else {
      const x = -3, y = 5, height = 1.28
      scene.render({ ...frame, ascent: undefined, rendezvous: undefined, position: { x, y, z: simulation.terrain.heightAt(x, y) + height },
        ...(isOrbitalLunarProfile(frame.profile) ? { profile: undefined, referenceOrbits: undefined, attitude: Q.identity(), sphericalAltitudeM: height,
          opticalScan: undefined, opticalScanStartedAt: undefined, coarseHazardMap: undefined, coarseTarget: undefined } : {}),
        altitudeM: height, sampling: undefined, mainThrottle: 0, gammaCutoff: undefined, scan: undefined, scanStartedAt: undefined, hazardMap: undefined,
        manualSite: undefined, target: undefined, plannedPath: [], plannedPathBreaks: undefined, legCompression: [0, 0, 0, 0], rcsThrottle: { x: 0, y: 0, z: 0 } }, wallDt)
    }
  }

  function prepare(config: LunarSimConfig) {
    audio.silence(true)
    alert = undefined
    const sameRun = flying && config.profile === simulation.config.profile &&
      config.initialPropellantKg === simulation.config.initialPropellantKg &&
      config.rendezvousStartM === simulation.config.rendezvousStartM &&
      config.ascentGuidance === simulation.config.ascentGuidance && config.ascentThrustBiasPct === simulation.config.ascentThrustBiasPct
    simulation = createLunarSimulation(config)
    warp.reset(LUNAR_RATES[config.profile], lunarDefaultMaxRate(config.profile))
    if (!sameRun) {
      warp.setEnabled(isOrbitalLunarProfile(config.profile))
      clock.presetAlarms(lunarAlarms(simulation.estimatedSchedule))
    }
    syncAlarms()
    if (warp.enabled) simulation.setTimeScale(warp.snapshot.config.watchRate)
    scene.setTerrain(simulation.terrain)
    scene.reset()
  }

  function start(config: LunarSimConfig, playing: boolean) {
    batch.dismiss()
    editor.dismiss()
    hud.clearTransient()
    prepare(config)
    if (playing) audio.unlock()
    flying = true
    hud.setFlightVisible(true)
    hud.selectCamera(0)
    simulation.setPaused(!playing)
    onFlight()
    draw(true)
  }

  function home() {
    audio.silence(true)
    editor.dismiss()
    batch.dismiss()
    simulation.setPaused(true)
    flying = false
    alert = undefined
    warp.reset()
    hud.clearTransient()
    hud.setFlightVisible(false)
    scene.setCameraMode('ORBIT')
    scene.reset()
    draw(true)
  }

  function dismissOverlay() {
    const dialog = document.querySelector('dialog[open]')
    if (dialog === editor.element) editor.dismiss()
    else if (dialog === batch.element) batch.dismiss()
    else if (dialog && !hud.element.contains(dialog)) shared.dismissOverlay()
    else return hud.closeTransient()
    return true
  }

  const cameraInput = {
    getContext(target?: EventTarget | null): CameraInputContext {
      if (!flying || viewport.closest('[inert]')) return 'blocked'
      const dialog = document.querySelector('dialog[open]')
      if (dialog) return dialog.classList.contains('ui-reset-confirm') ? 'confirmReset' : 'overlay'
      const focus = target instanceof Element ? target : document.activeElement
      return focus?.closest('input, textarea, select, [contenteditable="true"], .lunar-camera-inset canvas') ? 'blocked' : 'SIMULATION'
    },
    applyViewInput(yaw: number, pitch: number, zoom: number) { scene.applyViewInput(yaw, pitch, zoom) },
    resetView() { scene.resetView() },
    togglePlayback() { audio.unlock(); hud.handleShortcut('togglePause') },
    cycleCamera(dir: -1 | 1) { hud.handleShortcut(dir > 0 ? 'nextCamera' : 'prevCamera') },
    toggleCleanView() { hud.handleShortcut('toggleCleanView') },
    stepTimeScale(dir: -1 | 1) { hud.handleShortcut(dir > 0 ? 'speedUp' : 'speedDown') },
    dismissOverlay, confirmReset: hud.confirmReset,
    handleGamepadAction(action: XboxAction) {
      const dialog = document.querySelector('dialog[open]')
      if (action === 'dismissOrBack') dismissOverlay()
      else if (action === 'toggleHelp') {
        if (!dialog || dialog.classList.contains('ui-help-modal')) shared.handleGamepadAction(action)
      } else if (action === 'toggleDecisionLog') {
        if (!dialog || dialog.classList.contains('lunar-decision-modal')) hud.handleShortcut(action)
      } else if (!dialog && (action === 'rewind15s' || action === 'resetFlight' || action === 'toggleMute')) {
        hud.handleShortcut(action)
      }
    },
  }

  function dockingKey(event: KeyboardEvent) {
    const key = event.code ? event.code.replace(/^Key/, '') : event.key.toUpperCase()
    if (event.type === 'keyup') {
      hud.dockingHud.press(key, false)
      return
    }
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey ||
      (simulation.state.phase !== 'LOR_APPROACH' && simulation.state.phase !== 'LOR_FINAL_CAPTURE') ||
      cameraInput.getContext(event.target) !== 'SIMULATION') return
    const rv = simulation.frame.rendezvous
    if (!rv || simulation.outcome || rv.docked || key !== 'M' && (!rv.manualControl || key !== 'C' && !hud.dockingHud.hasKey(key))) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.repeat) return
    if (key === 'M') toggleManualDocking(!rv.manualControl)
    else if (key === 'C') {
      simulation.setManualDockingInput({ fineMode: !rv.fineMode })
      draw(true)
    } else hud.dockingHud.press(key, true)
  }

  function keyDown(event: KeyboardEvent) {
    if (!flying || event.defaultPrevented || event.repeat || event.isComposing || viewport.closest('[inert]')) return
    const dialog = document.querySelector('dialog[open]')
    const action = matchKeyboard(event, bindings.current.keyboard)
    if (event.key === 'Escape') {
      if (dismissOverlay()) event.preventDefault()
      return
    }
    // 持续视角键和两种复位键由共享 cameraInput 独占。
    if (usesNativeActivation(event) || action === 'resetView' || action === 'resetViewAlt') return
    const target = event.target
    if (target instanceof Element) {
      const editing = target.closest('input, textarea, select, [contenteditable="true"]')
      const nonText = editing?.matches('input[type="checkbox"], input[type="range"], select')
      if (editing && !(nonText && action === 'toggleCleanView')) return
    }
    if (dialog && !(action === 'toggleDecisionLog' && dialog.classList.contains('lunar-decision-modal'))) return
    const command = action ?? playbackSpeedShortcut(event)
    if (command && hud.handleShortcut(command)) event.preventDefault()
  }
  let tap: PointerEvent | undefined
  function beginPick(event: PointerEvent) {
    tap = awaitingSite && event.button === 0 && event.isPrimary && event.target instanceof HTMLCanvasElement ? event : undefined
  }
  function cancelPick() { tap = undefined }
  function trackPick(event: PointerEvent) {
    if (tap && Math.hypot(event.clientX - tap.clientX, event.clientY - tap.clientY) >= 6) cancelPick()
  }
  function finishPick(event: PointerEvent) {
    trackPick(event)
    const start = tap
    cancelPick()
    if (!start || !awaitingSite || event.button !== 0 || event.pointerId !== start.pointerId || event.target !== start.target) return
    const point = scene.pickGroundPoint(event.clientX, event.clientY)
    if (point) previewSite(point.x, point.y)
  }
  function resetView(event: MouseEvent) {
    if (flying && event.target instanceof HTMLCanvasElement) scene.resetView()
  }
  function unlockAudio() { if (flying) audio.unlock() }
  window.addEventListener('click', unlockAudio, true)
  window.addEventListener('keydown', unlockAudio, true)
  window.addEventListener('keydown', dockingKey, true)
  window.addEventListener('keyup', dockingKey, true)
  window.addEventListener('blur', hud.dockingHud.clearInput)
  document.addEventListener('visibilitychange', hud.dockingHud.clearInput)
  window.addEventListener('keydown', keyDown)
  viewport.addEventListener('pointerdown', beginPick)
  viewport.addEventListener('pointermove', trackPick)
  viewport.addEventListener('pointerup', finishPick)
  viewport.addEventListener('pointercancel', cancelPick)
  viewport.addEventListener('dblclick', resetView)

  return {
    scene, start, home, prepare, cameraInput,
    defaults: defaultLunarSimConfig,
    ...import.meta.env.MODE === 'toy' && {
      suspend() {
        const current = simulation, paused = current.paused
        current.setPaused(true)
        cancelPick()
        hud.dockingHud.clearInput()
        audio.silence(true)
        return () => { if (flying && simulation === current) current.setPaused(paused) }
      },
    },
    openBatch(config: LunarSimConfig) { batch.open(config, document.activeElement instanceof HTMLElement ? document.activeElement : undefined) },
    frame(wallDt: number, currentFps: number) {
      fps = currentFps
      const now = performance.now()
      let refresh = !!alert && now >= alert.expiresMs
      if (refresh) alert = undefined
      if (flying && !simulation.paused && !simulation.outcome) {
        const timeS = simulation.state.t
        const elapsed = Math.min(wallDt, TIMING.maxFrameTime)
        const rate = tickWarp(elapsed)
        if (rate !== null) simulation.setTimeScale(rate)
        const alarm = advanceToAlarm(clock, playback, {
          timeS, wallDt: elapsed, physicsDt: LUNAR_PHYSICS_DT,
          allowRealTime: true, leadSeconds: warp.enabled || simulation.timeScale > 1 ? warp.leadInSeconds : 0,
        })
        if (alarm) {
          const watchRate = warp.enabled ? warp.onAlarmTriggered(alarm, simulation.state.t) : 1
          simulation.setTimeScale(watchRate)
          alert = { text: alarmReachedText(alarm, watchRate, warp.enabled), expiresMs: now + 3500 }
          refresh = true
        }
        if (simulation.outcome) warp.reset()
      }
      draw(refresh, wallDt)
    },
    dispose() {
      window.removeEventListener('click', unlockAudio, true)
      window.removeEventListener('keydown', unlockAudio, true)
      window.removeEventListener('keydown', dockingKey, true)
      window.removeEventListener('keyup', dockingKey, true)
      window.removeEventListener('blur', hud.dockingHud.clearInput)
      document.removeEventListener('visibilitychange', hud.dockingHud.clearInput)
      audio.dispose()
      window.removeEventListener('keydown', keyDown)
      viewport.removeEventListener('pointerdown', beginPick)
      viewport.removeEventListener('pointermove', trackPick)
      viewport.removeEventListener('pointerup', finishPick)
      viewport.removeEventListener('pointercancel', cancelPick)
      viewport.removeEventListener('dblclick', resetView)
      hud.dispose()
      batch.dispose()
      editor.dispose()
      batch.element.remove()
      editor.element.remove()
      scene.dispose()
    },
  }
}
