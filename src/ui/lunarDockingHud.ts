import { relativeAttitudeEulerDeg } from '@/control/lunarManualRcs'
import { CHANGE5_SPEC } from '@/core/lunar/lunarVehicles'
import type { DockingCaptureDiagnostic, LunarRendezvous } from '@/core/lunar/types'
import { Q, RAD, V } from '@/core/math'
import { bi, type BilingualText } from '@/i18n'
import { dockingProjection, type LunarCameraMode } from '@/render/lunar/lunarCameras'
import { broadcastButton as button, canvasSurface, numberText } from './broadcastUi'
import { bindLocale, el, setText } from './localizedDom'
import type { LunarHudCallbacks } from './lunarUi'

const tol = CHANGE5_SPEC.rendezvous.captureTol
const diagnostics: Record<DockingCaptureDiagnostic, BilingualText> = {
  LATERAL_OFFSET: ['横向偏心超限', 'Lateral offset too large'],
  AXIAL_TOO_FAST: ['闭合速度过快', 'Closing speed too high'],
  AXIAL_TOO_SLOW: ['闭合速度过慢', 'Closing speed too low'],
  LATERAL_SPEED: ['横向速度超限', 'Lateral speed too high'],
  ATTITUDE_ERROR: ['姿角偏差超限', 'Attitude error too large'],
}

export function captureDiagnosticText(issues: readonly DockingCaptureDiagnostic[]) {
  return issues.map(issue => bi(...diagnostics[issue])).join(' · ')
}

export function createLunarDockingHud(callbacks: LunarHudCallbacks) {
  const reticle = el('canvas', 'lunar-docking-reticle')
  reticle.setAttribute('aria-hidden', 'true')
  const panel = el('div', 'lunar-docking-panel')
  const envelope = el('div', 'lunar-docking-envelope')
  const angles = el('div', 'lunar-docking-angles')
  function indicator(label: string, unit: string, digits: number, max: number, min = 0) {
    const lamp = el('div', 'lunar-docking-lamp')
    const reading = el('strong')
    lamp.append(el('span', undefined, label), reading)
    envelope.append(lamp)
    return (value: number) => {
      const excess = Math.max(min - value, value - max)
      lamp.dataset.status = excess <= 0 ? 'ok' : excess <= max * .5 ? 'warn' : 'danger'
      setText(reading, numberText(value, digits) + ' ' + unit)
    }
  }
  const lateral = indicator('ΔYZ ≤ 12.0 cm', 'cm', 1, tol.lateralM * 100)
  const axial = indicator('Vx 0.05–0.25 m/s', 'm/s', 3, tol.axialMaxMps, tol.axialMinMps)
  const drift = indicator('Vyz ≤ 5.0 cm/s', 'cm/s', 1, tol.lateralSpeedMps * 100)
  const attitude = indicator('Δθ ≤ 3.5°', '°', 2, (tol.attitudeRad + 1e-12) * RAD)
  envelope.append(angles)
  const notice = el('aside', 'lunar-parking-notice lunar-docking-notice')
  const status = el('strong')
  const engage = button(['手动 RCS 对接 (M)', 'Manual RCS docking (M)'], () => callbacks.onToggleManualDocking?.(true))
  const release = button(['交回自动 (M)', 'Resume auto (M)'], () => callbacks.onToggleManualDocking?.(false))
  const skip = button(['跳至 30 m 停泊点', 'Skip to 30 m hold'], () => callbacks.onSkipToHold30m?.())
  const retry = button(['退回接管点重试', 'Retry from takeover'], () => callbacks.onRetryDocking?.())
  notice.append(status, engage, skip, release, retry)
  panel.append(envelope, notice)

  const pad = el('div', 'lunar-docking-pad')
  const translate = el('div'), modes = el('div'), rotate = el('div')
  for (const group of [translate, modes, rotate]) group.setAttribute('role', 'group')
  bindLocale(translate, ['平移', 'Translation'], 'aria-label')
  bindLocale(modes, ['控制模式', 'Control modes'], 'aria-label')
  bindLocale(rotate, ['姿态', 'Attitude'], 'aria-label')
  pad.append(translate, modes, rotate)
  const buttons = new Map<string, HTMLButtonElement>()
  // Each finger and physical key owns its press. Opposite commands cancel until either is released.
  const held = new Map<number | string, string>()
  function sendAxes() {
    const keys = new Set(held.values())
    for (const [key, item] of buttons) item.setAttribute('aria-pressed', String(keys.has(key)))
    function axis(positive: string, negative: string) {
      return keys.has(positive) === keys.has(negative) ? 0 : keys.has(positive) ? 1 : -1
    }
    callbacks.onManualDockingInput?.({
      forward: axis('W', 'S'), right: axis('D', 'A'), up: axis('Q', 'E'),
      pitch: axis('I', 'K'), yaw: axis('L', 'J'), roll: axis('O', 'U'), killRotation: keys.has('X'),
    })
  }
  function press(key: string, down: boolean, source: number | string = key) {
    if (down) held.set(source, key)
    else if (!held.delete(source)) return
    sendAxes()
  }
  function clearInput() {
    if (!held.size) return
    held.clear()
    sendAxes()
  }
  function thrust(group: HTMLElement, key: string, label: BilingualText) {
    const item = el('button', 'ui-button')
    item.type = 'button'
    item.dataset.key = key
    item.setAttribute('aria-keyshortcuts', key)
    item.setAttribute('aria-pressed', 'false')
    item.append(el('kbd', undefined, key), ' ', el('span', undefined, label))
    item.onpointerdown = event => {
      if (event.button !== 0) return
      event.preventDefault()
      item.setPointerCapture?.(event.pointerId)
      press(key, true, event.pointerId)
    }
    item.onpointerup = item.onpointercancel = item.onlostpointercapture = event => press(key, false, event.pointerId)
    buttons.set(key, item)
    group.append(item)
  }
  thrust(translate, 'W', ['靠近', 'Close'])
  thrust(translate, 'S', ['远离', 'Back'])
  thrust(translate, 'A', ['左', 'Left'])
  thrust(translate, 'D', ['右', 'Right'])
  thrust(translate, 'Q', ['上', 'Up'])
  thrust(translate, 'E', ['下', 'Down'])
  thrust(rotate, 'I', ['俯仰+', 'Pitch+'])
  thrust(rotate, 'K', ['俯仰−', 'Pitch−'])
  thrust(rotate, 'J', ['偏航−', 'Yaw−'])
  thrust(rotate, 'L', ['偏航+', 'Yaw+'])
  thrust(rotate, 'U', ['滚转−', 'Roll−'])
  thrust(rotate, 'O', ['滚转+', 'Roll+'])
  const fine = button(['精细档 (C)', 'Fine (C)'], () => callbacks.onManualDockingInput?.({ fineMode: fine.getAttribute('aria-pressed') !== 'true' }))
  const sas = button(['SAS 姿稳', 'SAS hold'], () => callbacks.onManualDockingInput?.({ sasEnabled: sas.getAttribute('aria-pressed') !== 'true' }))
  modes.append(fine, sas)
  thrust(modes, 'X', ['消旋', 'Despin'])
  reticle.hidden = panel.hidden = pad.hidden = true

  return {
    reticle, panel, pad, press, clearInput,
    hasKey: (key: string) => buttons.has(key),
    update(rv: LunarRendezvous | undefined, mode: LunarCameraMode, clean: boolean) {
      const near = rv && rv.stage !== 'FAR_PHASING' && !rv.docked
      const manual = !!rv?.manualControl
      reticle.hidden = !near || clean || mode !== 'DOCKING_OPTICAL'
      envelope.hidden = reticle.hidden && (!manual || clean)
      notice.hidden = !near || clean || rv.sensor === 'MECHANICAL'
      panel.hidden = notice.hidden && envelope.hidden
      pad.hidden = !manual || clean
      if (!manual) clearInput()
      if (!near || clean) return
      engage.hidden = manual
      skip.hidden = manual || rv.rangeM <= 35
      release.hidden = retry.hidden = !manual
      setText(status, manual ? bi('手动对接', 'Manual docking') : bi('自动交会', 'Auto approach'))
      fine.setAttribute('aria-pressed', String(!!rv.fineMode))
      sas.setAttribute('aria-pressed', String(rv.sasEnabled !== false))
      if (envelope.hidden) return
      const v = rv.relativeVelocity
      lateral(rv.lateralErrorM * 100)
      axial(-v.x)
      drift(Math.hypot(v.y, v.z) * 100)
      attitude(rv.attitudeErrorRad * RAD)
      const { pitchDeg, yawDeg, rollDeg } = relativeAttitudeEulerDeg(rv.relativeAttitude ?? Q.identity())
      const omega = rv.relativeOmega ?? V.zero()
      const axis = (angle: number, rate: number) => numberText(angle, 2) + '° ' + numberText(rate * RAD, 2) + '°/s'
      setText(angles, 'P ' + axis(pitchDeg, omega.y) + '   Y ' + axis(yawDeg, omega.x) + '   R ' + axis(rollDeg, omega.z))
    },
    draw(rv: LunarRendezvous, view?: { yaw: number; pitch: number; zoom: number }) {
      if (reticle.hidden || !reticle.clientWidth) return
      const surface = canvasSurface(reticle, reticle.clientHeight)
      if (!surface || !view) return
      const { ctx, width, height } = surface
      const { yaw, pitch, zoom } = view
      const { axisX, axisY, axisDepth, targetX, targetY, tanHalfFov } = dockingProjection(rv, zoom, yaw, pitch, width / height)
      const focal = height / (2 * tanHalfFov)
      const x = (targetX - axisX) * focal, y = (targetY - axisY) * focal
      const radius = tol.lateralM * focal / axisDepth
      const step = Math.min(width, height) / 48
      ctx.translate(width / 2 + axisX * focal, height / 2 + axisY * focal)
      ctx.strokeStyle = '#91f2d6'
      ctx.lineWidth = 1
      ctx.beginPath()
      for (let i = -8; i <= 8; i++) {
        const size = i % 4 ? 3 : 7
        ctx.moveTo(i * step, -size)
        ctx.lineTo(i * step, size)
        ctx.moveTo(-size, i * step)
        ctx.lineTo(size, i * step)
      }
      ctx.moveTo(-8 * step, 0)
      ctx.lineTo(8 * step, 0)
      ctx.moveTo(0, -8 * step)
      ctx.lineTo(0, 8 * step)
      ctx.moveTo(radius, 0)
      ctx.arc(0, 0, radius, 0, Math.PI * 2)
      ctx.stroke()
      ctx.lineWidth = 2
      ctx.strokeStyle = rv.lateralErrorM <= tol.lateralM ? '#66ffc0' : '#ffc055'
      ctx.strokeRect(x - 11, y - 11, 22, 22)
      // One second of relative drift, projected through the current lens.
      const predicted = V.add(rv.relativePosition, rv.relativeVelocity)
      const next = dockingProjection({ ...rv, relativePosition: predicted }, zoom, yaw, pitch, width / height)
      const px = (next.targetX - axisX) * focal, py = (next.targetY - axisY) * focal
      ctx.strokeStyle = '#87d7ff'
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(px, py)
      ctx.moveTo(px, py - 5)
      ctx.lineTo(px + 5, py)
      ctx.lineTo(px, py + 5)
      ctx.lineTo(px - 5, py)
      ctx.closePath()
      ctx.stroke()
    },
  }
}
