import type { LunarPhase } from '@/core/lunar/types'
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
  const lcam = button(['机载下视 LCAM', 'LCAM'], () => select('LCAM'))
  const moon = button(['3D 环月', '3D Moon'], () => select('ORBIT_3D'))
  lcam.dataset.mode = 'LCAM'
  moon.dataset.mode = 'ORBIT_3D'
  modes.append(lcam, pad, moon)
  const canvas = el('canvas')
  canvas.width = 288
  canvas.height = 180
  const caption = el('span', 'lunar-camera-inset__caption')
  element.append(summary, modes, canvas, caption)

  let intersecting = typeof IntersectionObserver === 'undefined'
  const observer = intersecting ? undefined : new IntersectionObserver(([entry]) => { intersecting = entry.isIntersecting })
  observer?.observe(canvas)
  const angles: LunarOrbitInsetAngles = { ...INITIAL_ANGLES }
  let mode: LunarInsetCameraMode = 'LCAM'
  let altitude = 0
  let manual = false
  let pointer: { id: number; x: number; y: number } | undefined
  function label() {
    setText(caption, mode === 'PAD_LOOKBACK' ? bi('着陆器回望 · 拖动旋转', 'PAD · Drag to rotate')
      : mode === 'ORBIT_3D' ? bi('3D ORBIT · 拖动旋转', '3D ORBIT · Drag to rotate')
      : 'LCAM · ALT ' + (altitude >= 1000 ? numberText(altitude / 1000, 1) + ' km' : numberText(altitude, 1) + ' m'))
  }
  function select(next: LunarInsetCameraMode, user = true) {
    manual = user
    mode = next
    pointer = undefined
    const movable = mode !== 'LCAM'
    for (const item of [lcam, pad, moon]) item.setAttribute('aria-pressed', String(item.dataset.mode === mode))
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
    if (mode === 'LCAM' || event.button !== 0 || pointer) return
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
    if (mode === 'LCAM') return
    event.preventDefault()
    angles.zoom = clamp((angles.zoom ?? 1) * Math.exp(clamp(event.deltaY, -160, 160) * .0035), .5, 1.4)
  }
  canvas.onlostpointercapture = () => { pointer = undefined }
  canvas.ondblclick = () => { if (mode !== 'LCAM') Object.assign(angles, INITIAL_ANGLES) }
  canvas.onkeydown = event => {
    if (mode === 'LCAM') return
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
    update(orbital: boolean, altitudeM: number, ascentPhase?: LunarPhase) {
      const ascent = !!ascentPhase
      if (ascent !== lcam.hidden) {
        lcam.hidden = ascent
        pad.hidden = !ascent
        Object.assign(angles, INITIAL_ANGLES)
        select(ascent ? 'PAD_LOOKBACK' : 'LCAM', false)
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
