import type { LunarPhase, LunarRendezvous } from '@/core/lunar/types'
import { clamp } from '@/core/math'
import { bi } from '@/i18n'
import { dockingProjection, LUNAR_LENS_LIMITS, type LunarCameraMode } from '@/render/lunar/lunarCameras'
import type { LunarInsetCameraMode, LunarOrbitInsetAngles } from '@/render/lunar/lunarSceneController'
import { broadcastButton as button, numberText } from './broadcastUi'
import { ChevronDown, createIcon, Maximize2 } from './icons'
import { bindLocale, el, setText } from './localizedDom'

const INITIAL_ANGLES = { azimuth: 0, elevation: 0, zoom: 1 }
const ORBIT_ANGLES = { azimuth: -.48, elevation: .28, zoom: 1 }

export function createLunarCameraInset(onSwapCamera: (next: LunarCameraMode) => LunarCameraMode) {
  const element = el('details', 'tw2-pip lunar-camera-inset')
  const summary = el('summary', 'tw2-pip__summary')
  summary.append(el('span', undefined, ['画中画相机', 'PiP camera']), createIcon(ChevronDown, { size: 13 }))
  const modes = el('div', 'lunar-camera-inset__modes')
  modes.setAttribute('role', 'group')
  bindLocale(modes, ['相机模式', 'Camera mode'], 'aria-label')
  const pad = button(['着陆器回望', 'Pad view'], () => select('PAD_LOOKBACK'))
  pad.hidden = true
  const optical = button(['光学靶标', 'Target'], () => select('DOCKING_OPTICAL'))
  optical.hidden = true
  const lcam = button(['机载下视 LCAM', 'LCAM'], () => select('LCAM'))
  const moon = button(['3D 环月', '3D Moon'], () => select('ORBIT_3D'))
  const cameras = [['LCAM', lcam], ['PAD_LOOKBACK', pad], ['DOCKING_OPTICAL', optical], ['ORBIT_3D', moon]] as const
  const swap = button(['与主画面互换', 'Swap with main view'], () => {
    const previous = onSwapCamera(mode === 'ORBIT_3D' ? 'ORBIT' : mode)
    const preferred = previous === 'ORBIT' ? 'ORBIT_3D' : previous
    const available = cameras.filter(([, item]) => !item.hidden && !item.disabled).map(([name]) => name)
    const next = available.find(name => name === preferred) ?? available.find(name => name !== mode)
    if (next && next !== mode) select(next)
  }, Maximize2, true)
  for (const [name, item] of cameras) {
    item.dataset.mode = name
    modes.append(item)
  }
  modes.append(swap)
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
  let pointer: { id: number; x: number; y: number } | undefined
  function label() {
    overlay.hidden = mode !== 'DOCKING_OPTICAL'
    caption.hidden = !overlay.hidden
    setText(caption, mode === 'PAD_LOOKBACK' ? bi('着陆器回望 · 拖动旋转', 'PAD · Drag to rotate')
      : mode === 'ORBIT_3D' ? bi('3D ORBIT · 拖动旋转', '3D ORBIT · Drag to rotate')
      : 'LCAM · ' + (altitude >= 1000 ? numberText(altitude / 1000, 1) + ' km' : numberText(altitude, 1) + ' m')
        + bi(' · 拖动或滚轮微调，双击复位', ' · Drag/scroll · Double-click to reset'))
  }
  function reset() { Object.assign(angles, mode === 'ORBIT_3D' ? ORBIT_ANGLES : INITIAL_ANGLES) }
  function select(next: LunarInsetCameraMode, user = true) {
    manual = user
    mode = next
    pointer = undefined
    reset()
    for (const [name, item] of cameras) item.setAttribute('aria-pressed', String(name === mode))
    canvas.tabIndex = 0
    bindLocale(canvas, mode === 'LCAM'
      ? ['机载下视 LCAM，拖动或按方向键微调，滚轮变焦，双击或按 Home 复位', 'LCAM. Drag or use arrow keys to aim. Scroll to zoom. Double-click or press Home to reset.']
      : ['拖动或按方向键旋转，滚轮变焦，双击或按 Home 复位', 'Drag or use arrow keys to rotate. Scroll to zoom. Double-click or press Home to reset.'], 'aria-label')
    label()
  }
  function rotate(x: number, y: number) {
    const limit = mode === 'LCAM' || mode === 'DOCKING_OPTICAL' ? LUNAR_LENS_LIMITS[mode].angle : undefined
    angles.azimuth = limit ? clamp(angles.azimuth - x, -limit, limit) : (angles.azimuth - x) % (2 * Math.PI)
    angles.elevation = clamp(angles.elevation + y, -(limit ?? 1.45), limit ?? 1.45)
  }
  canvas.onpointerdown = event => {
    if (event.button !== 0 || pointer) return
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
    event.preventDefault()
    const limits = mode === 'LCAM' || mode === 'DOCKING_OPTICAL' ? LUNAR_LENS_LIMITS[mode] : undefined
    angles.zoom = clamp((angles.zoom ?? 1) * Math.exp(clamp(event.deltaY, -160, 160) * .0035), limits?.minZoom ?? .5, limits?.maxZoom ?? 1.4)
  }
  canvas.onlostpointercapture = () => { pointer = undefined }
  canvas.ondblclick = reset
  canvas.onkeydown = event => {
    switch (event.key) {
      case 'ArrowLeft': rotate(-.12, 0); break
      case 'ArrowRight': rotate(.12, 0); break
      case 'ArrowUp': rotate(0, .12); break
      case 'ArrowDown': rotate(0, -.12); break
      case 'Home': reset(); break
      default: return
    }
    event.preventDefault()
  }
  select('LCAM', false)
  return {
    element, canvas, angles,
    get mode() { return mode },
    get visible() { return element.open && !element.hidden && intersecting },
    drawOptical(rv: LunarRendezvous) {
      if (mode === 'DOCKING_OPTICAL') drawOptical(overlay, rv, angles.zoom ?? 1, angles.azimuth, angles.elevation)
    },
    update(orbital: boolean, altitudeM: number, ascentPhase?: LunarPhase, rv?: LunarRendezvous) {
      const ascent = !!ascentPhase
      const docking = !!rv && rv.stage !== 'FAR_PHASING'
      const hideLcam = ascent || !!rv
      if (ascent === pad.hidden || docking === optical.hidden || hideLcam !== lcam.hidden) {
        lcam.hidden = hideLcam
        optical.hidden = !docking
        pad.hidden = !ascent
        select(rv ? docking ? 'DOCKING_OPTICAL' : 'ORBIT_3D' : ascent ? 'PAD_LOOKBACK' : 'LCAM', false)
      }
      if (ascent && !manual) {
        // Switch before the ascender recedes below the launch site's horizon.
        const next = ascentPhase === 'ASCENT_ORBIT_INSERT' || ascentPhase === 'ASCENT_COAST' ? 'ORBIT_3D' : 'PAD_LOOKBACK'
        if (mode !== next) select(next, false)
      }
      altitude = altitudeM
      moon.disabled = !orbital
      if (!orbital && mode !== 'LCAM') select('LCAM')
      else label()
    },
    dispose() { observer?.disconnect() },
  }
}

function drawOptical(canvas: HTMLCanvasElement, rv: LunarRendezvous, zoom: number, yaw: number, pitch: number) {
  if (typeof CanvasRenderingContext2D === 'undefined') return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.width, h = canvas.height
  ctx.clearRect(0, 0, w, h)
  ctx.save()
  const { axisX, axisY, axisDepth, targetX, targetY, tanHalfFov } = dockingProjection(rv, zoom, yaw, pitch, w / h)
  const focal = h / (2 * tanHalfFov)
  const tolerance = .12 * focal / axisDepth
  const x = (targetX - axisX) * focal, y = (targetY - axisY) * focal
  ctx.translate(w / 2 + axisX * focal, h / 2 + axisY * focal)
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
  ctx.moveTo(tolerance, 0)
  ctx.arc(0, 0, tolerance, 0, 2 * Math.PI)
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
