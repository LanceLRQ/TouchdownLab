import type { LunarPhase, LunarRendezvous } from '@/core/lunar/types'
import { clamp } from '@/core/math'
import { bi } from '@/i18n'
import type { LunarInsetCameraMode, LunarOrbitInsetAngles } from '@/render/lunar/lunarSceneController'
import { broadcastButton as button, numberText } from './broadcastUi'
import { ChevronDown, createIcon } from './icons'
import { bindLocale, el, setText } from './localizedDom'

const INITIAL_ANGLES = { azimuth: -0.48, elevation: 0.28, zoom: 1 }

export function createLunarCameraInset() {
  const element = el('details', 'tw2-pip lunar-camera-inset')
  const summary = el('summary', 'tw2-pip__summary')
  summary.append(el('span', undefined, ['画中画相机', 'PiP camera']), createIcon(ChevronDown, { size: 13 }))
  const modes = el('div', 'lunar-camera-inset__modes')
  modes.setAttribute('role', 'group')
  bindLocale(modes, ['相机模式', 'Camera mode'], 'aria-label')
  const pad = button(['着陆器回望', 'Pad view'], () => select('PAD_LOOKBACK'))
  pad.dataset.mode = 'PAD_LOOKBACK'
  pad.hidden = true
  const optical = button(['光学靶标', 'Target'], () => select('DOCKING_OPTICAL'))
  optical.dataset.mode = 'DOCKING_OPTICAL'
  optical.hidden = true
  const lcam = button(['机载下视 LCAM', 'LCAM'], () => select('LCAM'))
  const moon = button(['3D 环月', '3D Moon'], () => select('ORBIT_3D'))
  lcam.dataset.mode = 'LCAM'
  moon.dataset.mode = 'ORBIT_3D'
  modes.append(lcam, pad, optical, moon)
  const canvas = el('canvas')
  canvas.width = 288
  canvas.height = 180
  const overlay = el('canvas', 'lunar-optical-overlay')
  overlay.width = canvas.width
  overlay.height = canvas.height
  overlay.hidden = true
  const image = el('div', 'lunar-camera-inset__image')
  image.append(canvas, overlay)
  const caption = el('span', 'lunar-camera-inset__caption')
  element.append(summary, modes, image, caption)

  let intersecting = typeof IntersectionObserver === 'undefined'
  const observer = intersecting ? undefined : new IntersectionObserver(([entry]) => { intersecting = entry.isIntersecting })
  observer?.observe(canvas)
  const angles: LunarOrbitInsetAngles = { ...INITIAL_ANGLES }
  let mode: LunarInsetCameraMode = 'LCAM'
  let altitude = 0
  let manual = false
  let adjustableLcam = false
  let pointer: { id: number; x: number; y: number } | undefined
  function label() {
    overlay.hidden = mode !== 'DOCKING_OPTICAL'
    caption.hidden = !overlay.hidden
    setText(caption, mode === 'PAD_LOOKBACK' ? bi('着陆器回望 · 拖动旋转', 'PAD · Drag to rotate')
      : mode === 'ORBIT_3D' ? bi('3D ORBIT · 拖动旋转', '3D ORBIT · Drag to rotate')
      : 'LCAM · ALT ' + (altitude >= 1000 ? numberText(altitude / 1000, 1) + ' km' : numberText(altitude, 1) + ' m'))
  }
  function select(next: LunarInsetCameraMode, user = true) {
    manual = user
    mode = next
    pointer = undefined
    const movable = mode !== 'LCAM' || adjustableLcam
    for (const item of [lcam, pad, optical, moon]) item.setAttribute('aria-pressed', String(item.dataset.mode === mode))
    canvas.tabIndex = movable ? 0 : -1
    bindLocale(canvas, movable ? ['拖动或按方向键旋转，双击或按 Home 复位', 'Drag or use arrow keys to rotate. Double-click or press Home to reset.']
      : ['机载下视 LCAM', 'LCAM'], 'aria-label')
    label()
  }
  function rotate(x: number, y: number) {
    angles.azimuth = (angles.azimuth - x) % (2 * Math.PI)
    angles.elevation = clamp(angles.elevation + y, -1.45, 1.45)
  }
  canvas.onpointerdown = event => {
    if (canvas.tabIndex < 0 || event.button !== 0 || pointer) return
    canvas.setPointerCapture(event.pointerId)
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY }
  }
  canvas.onpointermove = event => {
    if (pointer?.id !== event.pointerId) return
    rotate((event.clientX - pointer.x) * .012, (event.clientY - pointer.y) * .012)
    pointer.x = event.clientX
    pointer.y = event.clientY
  }
  canvas.onwheel = event => {
    if (canvas.tabIndex < 0) return
    event.preventDefault()
    angles.zoom = clamp((angles.zoom ?? 1) * Math.exp(clamp(event.deltaY, -160, 160) * .0035), .5, 1.4)
  }
  canvas.onlostpointercapture = () => { pointer = undefined }
  canvas.ondblclick = () => { if (canvas.tabIndex === 0) Object.assign(angles, INITIAL_ANGLES) }
  canvas.onkeydown = event => {
    if (canvas.tabIndex < 0) return
    switch (event.key) {
      case 'ArrowLeft': rotate(-.12, 0); break
      case 'ArrowRight': rotate(.12, 0); break
      case 'ArrowUp': rotate(0, .12); break
      case 'ArrowDown': rotate(0, -.12); break
      case 'Home': Object.assign(angles, INITIAL_ANGLES); break
      default: return
    }
    event.preventDefault()
  }
  select('LCAM', false)
  return {
    element, canvas, angles,
    get mode() { return mode },
    get visible() { return element.open && !element.hidden && intersecting },
    update(orbital: boolean, altitudeM: number, ascentPhase?: LunarPhase, rv?: LunarRendezvous, fullMission = false) {
      const ascent = !!ascentPhase
      const docking = !!rv && rv.stage !== 'FAR_PHASING'
      const hideLcam = ascent || !!rv
      if (ascent === pad.hidden || docking === optical.hidden || hideLcam !== lcam.hidden || adjustableLcam !== fullMission) {
        adjustableLcam = fullMission
        lcam.hidden = hideLcam
        optical.hidden = !docking
        pad.hidden = !ascent
        Object.assign(angles, INITIAL_ANGLES)
        select(rv ? docking ? 'DOCKING_OPTICAL' : 'ORBIT_3D' : ascent ? 'PAD_LOOKBACK' : 'LCAM', false)
      }
      if (ascent && !manual) {
        // Switch before the ascender recedes below the launch site's horizon.
        const next = ascentPhase === 'ASCENT_ORBIT_INSERT' || ascentPhase === 'ASCENT_COAST' ? 'ORBIT_3D' : 'PAD_LOOKBACK'
        if (mode !== next) select(next, false)
      }
      if (rv && mode === 'DOCKING_OPTICAL') drawOptical(overlay, rv, angles.zoom ?? 1)
      altitude = altitudeM
      moon.disabled = !orbital
      if (!orbital && mode !== 'LCAM') select('LCAM')
      else label()
    },
    dispose() { observer?.disconnect() },
  }
}

function drawOptical(canvas: HTMLCanvasElement, rv: LunarRendezvous, zoom: number) {
  if (typeof CanvasRenderingContext2D === 'undefined') return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.width, h = canvas.height
  ctx.clearRect(0, 0, w, h)
  ctx.save()
  ctx.translate(w / 2, h / 2)
  const scale = h / (2 * Math.max(1.35, 1 + rv.lateralErrorM, Math.min(5.6, rv.rangeM * .16)) * zoom)
  const x = -rv.relativePosition.y * scale, y = -rv.relativePosition.z * scale
  ctx.strokeStyle = '#91f2d6'
  ctx.lineWidth = .85
  ctx.beginPath()
  for (let i = -7; i <= 7; i++) {
    const tick = i % 3 ? 2 : 5
    ctx.moveTo(i * 9, -tick)
    ctx.lineTo(i * 9, tick)
    ctx.moveTo(-tick, i * 9)
    ctx.lineTo(tick, i * 9)
  }
  ctx.moveTo(-70, 0)
  ctx.lineTo(70, 0)
  ctx.moveTo(0, -70)
  ctx.lineTo(0, 70)
  ctx.moveTo(scale * .12, 0)
  ctx.arc(0, 0, scale * .12, 0, 2 * Math.PI)
  ctx.stroke()
  ctx.strokeStyle = rv.lateralErrorM <= .12 ? '#66ffc0' : '#ffc055'
  ctx.lineWidth = 1.6
  ctx.strokeRect(x - 5, y - 5, 10, 10)
  ctx.restore()
  ctx.fillStyle = '#06151fce'
  ctx.fillRect(0, 0, w, 20)
  ctx.fillRect(0, h - 21, w, 21)
  ctx.fillStyle = '#a0f4df'
  ctx.font = 'bold 10px monospace'
  ctx.fillText(rv.sensor, 7, 14)
  ctx.fillText('RNG ' + rv.rangeM.toFixed(2) + ' m   ' + rv.closingRateMps.toFixed(3) + ' m/s', 105, 14)
  for (const [i, label] of [bi('捕获', 'CAPTURE'), bi('校正', 'ALIGN'), bi('锁紧', 'LOCK')].entries()) {
    ctx.fillStyle = rv.docked || rv.clawProgress * 21 >= [1, 11, 21][i] ? '#68ffbb'
      : rv.stage === ['CAPTURE', 'ALIGN', 'LOCK'][i] ? '#ffbe60' : '#91a2b6'
    ctx.fillRect(15 + 93 * i, h - 14, 6, 6)
    ctx.fillText(label, 28 + 93 * i, h - 7)
  }
}
