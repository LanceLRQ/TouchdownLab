import * as THREE from 'three'
import { EARTH } from '@/core/constants'
import { CHANGE5_RETURNER_SPEC, SIZIWANG_LZ } from '@/core/reentry/change5Returner'
import type { SkipReentryRenderFrame } from '@/core/reentry/types'
import { enuToThreeVector3 } from '../adapters'

export type SkipReentryCameraMode = 'FOLLOW' | 'PLASMA' | 'ORBIT' | 'CHUTE_CAM' | 'SURFACE'

const { clamp, lerp, smoothstep, degToRad, radToDeg } = THREE.MathUtils
const radius = EARTH.equatorialRadius
const earth = new THREE.Vector3(0, -radius - SIZIWANG_LZ.elevation, 0)
const observer = new THREE.Vector3(36, 2.4, 27)
const neutral = { yaw: 0, pitch: 0, zoom: 0, panX: 0, panY: 0 }
const keys = Object.keys(neutral) as (keyof typeof neutral)[]

export class SkipReentryCameraRig {
  readonly camera = new THREE.PerspectiveCamera(46, 1, .04, 4e7)
  private currentMode: SkipReentryCameraMode = 'FOLLOW'
  get mode() { return this.currentMode }
  private readonly target = { ...neutral }
  private readonly offset = { ...neutral }
  private readonly focus = new THREE.Vector3()
  private readonly radial = new THREE.Vector3()
  private readonly direction = new THREE.Vector3()
  private readonly flow = new THREE.Vector3()
  private readonly side = new THREE.Vector3()
  private readonly scratch = new THREE.Vector3()
  private readonly rotation = new THREE.Quaternion()
  private readonly lastCenter = new THREE.Vector3()
  private transition?: { relative: THREE.Vector3; rotation: THREE.Quaternion; fov: number; elapsed: number }
  private initialized = false
  private height = 1
  private listeners?: AbortController
  private readonly pointers = new Map<number, THREE.Vector2>()

  setMode(mode: SkipReentryCameraMode) {
    if (mode === this.mode) return
    const { position, quaternion, fov } = this.camera
    if (this.initialized) this.transition = {
      relative: position.clone().sub(this.lastCenter), rotation: quaternion.clone(), fov, elapsed: 0,
    }
    this.currentMode = mode
    this.resetOffset()
    Object.assign(this.offset, neutral)
  }

  /** 与全局键盘/Xbox 桥接共用弧度、对数距离和复位语义。平移用视口高度的比例。 */
  applyInput(delta: Partial<typeof neutral>) {
    const t = this.target
    t.yaw -= delta.yaw ?? 0
    t.pitch = clamp(t.pitch + (delta.pitch ?? 0), -1.48, 1.48)
    t.zoom = clamp(t.zoom + (delta.zoom ?? 0), -2.4, 2.8)
    t.panX += delta.panX ?? 0
    t.panY += delta.panY ?? 0
  }

  applyViewInput(yaw: number, pitch: number, zoom: number) { this.applyInput({ yaw, pitch, zoom }) }
  resetView() { this.resetOffset() }
  resetOffset() { Object.assign(this.target, neutral) }

  resize(width: number, height: number) {
    this.height = Math.max(1, height)
    this.camera.aspect = Math.max(1, width) / this.height
    this.camera.updateProjectionMatrix()
  }

  update(frame: SkipReentryRenderFrame, wallDt: number, reducedMotion = false) {
    const { camera, direction, focus, radial, flow, side, scratch, offset } = this
    const snap = wallDt <= 0 || reducedMotion || !this.initialized
    for (const key of keys) {
      const weight = snap ? 1 : 1 - Math.exp(-wallDt / (key === 'zoom' ? .08 : .065))
      offset[key] = lerp(offset[key], this.target[key], weight)
    }
    this.initialized = true
    const { altitudeM, mainInflation, drogueInflation, orbiter } = frame
    // createParachuteCluster 在充气率 28% 时已拉直吊绳。换伞时从减速伞构图连续拉远。
    const main = smoothstep(mainInflation, 0, .28)
    const drogue = frame.phase === 'MAIN_CHUTE_DESCENT' || mainInflation > 0
      ? 1 - main : smoothstep(drogueInflation, 0, .28)
    enuToThreeVector3(frame.positionEnu, focus)
    focus.y += CHANGE5_RETURNER_SPEC.heightM / 2
    this.lastCenter.copy(focus)
    radial.subVectors(focus, earth).normalize()
    camera.up.copy(radial)
    enuToThreeVector3(frame.airflowDirectionEnu, flow)
    if (frame.descentRightEnu) enuToThreeVector3(frame.descentRightEnu, side)
    else side.crossVectors(flow, radial).normalize()
    const zoom = Math.exp(offset.zoom)
    const fit = Math.max(1, 1 / camera.aspect)
    let distance: number
    camera.fov = 46
    switch (this.mode) {
      case 'ORBIT': {
        focus.copy(earth)
        camera.up.set(0, 0, -1)
        // 低空仍保留全球视场，长弧落在朝向观测者的半球。
        direction.copy(radial).lerp(scratch.set(-.38, .83, .41), .38).normalize()
        camera.fov = 49
        const span = radius * (2.85 + .48 * smoothstep(altitudeM, 0, 5e6))
        distance = Math.max(radius * 1.035, span * fit * zoom)
        break
      }
      case 'SURFACE': {
        camera.up.set(0, 1, 0)
        const span = 7 + 22 * main + 8 * drogue + 120 * smoothstep(altitudeM, 15e3, 100e3)
        focus.y += 5.7 * main + 1.9 * drogue
        distance = direction.subVectors(observer, focus).length()
        direction.normalize()
        camera.fov = clamp(radToDeg(2 * Math.atan(span / (2 * distance))) * zoom * fit, .008, 55)
        break
      }
      case 'CHUTE_CAM': {
        const q = frame.attitudeEnu
        this.rotation.set(q.x, q.z, -q.y, q.w)
        direction.set(0, 1, 0).applyQuaternion(this.rotation)
        camera.up.set(0, 0, -1).applyQuaternion(this.rotation)
        distance = clamp((3.3 + 5.7 * main) * zoom, 1.15, 4.3 + 5.7 * main)
        break
      }
      case 'PLASMA':
        direction.copy(flow).addScaledVector(side, .75).normalize()
        distance = Math.max(1.4, 2.8 * zoom * fit)
        break
      case 'FOLLOW': {
        const high = smoothstep(altitudeM, 2e5, 4.4e6)
        const low = 1 - smoothstep(altitudeM, 15000, 42000)
        const fire = smoothstep(frame.heatFluxWpm2, 35000, 650000)
        direction.copy(side).addScaledVector(flow, -.47).addScaledVector(radial, .12)
          .lerp(scratch.set(.15, -.55, .824), high)
          .lerp(scratch.set(.76, .24, .61), low).normalize()
        focus.addScaledVector(flow, -1.35 * fire)
        // 抬高焦点抵消俯视透视，让充满的伞衣与舱底落在结果横幅和仪表带之间。
        focus.y += 7.1 * main + 2 * drogue
        distance = 4.6 + 4.7 * fire + 5 * drogue + 25 * main
        if (orbiter && high > 0) {
          const delta = enuToThreeVector3(orbiter.relativePositionEnu, scratch)
          const separation = delta.length()
          const wide = (1 - smoothstep(separation, 65, 340)) * high
          focus.addScaledVector(delta, .5 * wide).addScaledVector(radial, 1.1 * wide)
          distance = lerp(distance, 16 + 1.35 * separation, wide)
        }
        distance = Math.max(1.45, distance * fit * zoom)
      }
    }

    // 在当前视线的正交基内平移。地面望远镜只转镜头，不移动三脚架。
    side.crossVectors(camera.up, direction).normalize()
    if (side.lengthSq() < 1e-8) side.set(1, 0, 0)
    const scale = 2 * distance * Math.tan(degToRad(camera.fov / 2))
    scratch.crossVectors(direction, side).multiplyScalar(scale * offset.panY).addScaledVector(side, scale * offset.panX)
    const pitch = Math.asin(clamp(direction.dot(camera.up), -1, 1))
    if (offset.pitch) direction.applyAxisAngle(side, pitch - clamp(pitch + offset.pitch, -1.56, 1.56))
    direction.applyAxisAngle(camera.up, offset.yaw)
    if (this.mode === 'SURFACE') {
      camera.position.copy(observer)
      focus.copy(observer).addScaledVector(direction, -distance).add(scratch)
    } else {
      focus.add(scratch)
      camera.position.copy(focus).addScaledVector(direction, distance)
      if (frame.altitudeAglM < 20000) camera.position.y = Math.max(.3, camera.position.y)
    }
    camera.lookAt(focus)
    const blend = this.transition
    if (blend && !snap) {
      blend.elapsed += wallDt
      const weight = smoothstep(blend.elapsed, 0, .35)
      camera.position.lerp(scratch.copy(blend.relative).add(this.lastCenter), 1 - weight)
      camera.quaternion.slerp(blend.rotation, 1 - weight)
      camera.fov = lerp(blend.fov, camera.fov, weight)
      if (weight === 1) this.transition = undefined
    } else this.transition = undefined
    camera.far = Math.max(altitudeM + 2.5 * radius, camera.position.distanceTo(earth) + 1.1 * radius,
      lerp(1.6e7, 4e7, smoothstep(altitudeM, 0, 5e6)))
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    return camera
  }

  attachPointerControls(canvas: HTMLElement) {
    this.dispose()
    const { signal } = this.listeners = new AbortController()
    const points = this.pointers
    let pan = false
    canvas.addEventListener('contextmenu', e => e.preventDefault(), { signal })
    canvas.addEventListener('dblclick', () => this.resetOffset(), { signal })
    canvas.addEventListener('keydown', e => {
      if (e.key === '0' || e.key === 'Home') { e.preventDefault(); this.resetOffset() }
    }, { signal })
    canvas.addEventListener('pointerdown', e => {
      if (points.size >= 2 || e.button > 2) return
      pan = e.button !== 0 || e.shiftKey
      points.set(e.pointerId, new THREE.Vector2(e.clientX, e.clientY))
      canvas.setPointerCapture?.(e.pointerId)
      e.preventDefault()
    }, { signal })
    canvas.addEventListener('pointermove', e => {
      const p = points.get(e.pointerId)
      if (!p) return
      const dx = (e.clientX - p.x) / this.height, dy = (e.clientY - p.y) / this.height
      if (points.size === 2) {
        const [a, b] = points.values()
        const other = a === p ? b : a
        const before = p.distanceTo(other)
        const after = Math.hypot(e.clientX - other.x, e.clientY - other.y)
        if (before && after) this.applyInput({ zoom: Math.log(before / after), panX: -dx / 2, panY: dy / 2 })
      } else if (pan) this.applyInput({ panX: -dx, panY: dy })
      else this.applyInput({ yaw: dx * 2 * Math.PI, pitch: dy * Math.PI })
      p.set(e.clientX, e.clientY)
    }, { signal })
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      canvas.addEventListener(type, e => { points.delete(e.pointerId) }, { signal })
    }
    canvas.addEventListener('wheel', e => {
      e.preventDefault()
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.height : 1
      this.applyInput({ zoom: clamp(e.deltaY * unit, -160, 160) * .0035 })
    }, { passive: false, signal })
  }

  dispose() {
    this.listeners?.abort()
    this.pointers.clear()
  }
}
