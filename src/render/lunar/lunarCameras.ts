import * as THREE from 'three'
import { MOON_BODY } from '@/core/bodies'
import { isOrbitalLunarProfile, type LunarRenderFrame, type LunarRendezvous } from '@/core/lunar/types'
import type { TerrainField } from '@/core/terrain'
import type { Viewport } from '../cameras'
import type { Change4Model } from './change4Model'
import { LUNAR_HDA_LAYER, LUNAR_OPTICAL_VOLUME_LAYER } from './hdaVisualizer'
import { horizonHeight, LUNAR_HORIZON_EDGE_M } from './lunarSurface'

export type LunarCameraMode = 'FOLLOW' | 'LCAM' | 'HEATMAP' | 'SURFACE' | 'ORBIT' | 'PAD_LOOKBACK' | 'DOCKING_OPTICAL' | 'SPLIT'
type SingleMode = Exclude<LunarCameraMode, 'SPLIT'>
type View = { camera: THREE.PerspectiveCamera | THREE.OrthographicCamera; viewport: Viewport; mode: SingleMode }

export function lunarCameraStage(frame: LunarRenderFrame) {
  if (frame.rendezvous) return frame.rendezvous.stage === 'FAR_PHASING' ? 'far' : 'near'
  return frame.ascent ? 'ascent' : 'landing'
}

export const LUNAR_LENS_LIMITS = {
  LCAM: { angle: .45, minZoom: .35, maxZoom: 1.6 },
  DOCKING_OPTICAL: { angle: .25, minZoom: .35, maxZoom: 2 },
}

const neutral = { yaw: 0, pitch: 0, zoom: 1, panX: 0, panY: 0, panZ: 0 }
const { clamp, lerp, smoothstep } = THREE.MathUtils

class ViewOffset {
  private readonly target = { ...neutral }
  readonly current = { ...neutral }
  private minPitch: number
  private maxPitch: number
  private minZoom: number
  private maxZoom: number

  constructor(private readonly lens?: { angle: number; minZoom: number; maxZoom: number }) {
    this.maxPitch = lens?.angle ?? Math.PI
    this.minPitch = -this.maxPitch
    this.minZoom = lens?.minZoom ?? 0
    this.maxZoom = lens?.maxZoom ?? Infinity
  }

  apply(yaw: number, pitch: number, zoom: number) {
    const t = this.target
    t.yaw -= yaw
    if (this.lens) t.yaw = clamp(t.yaw, -this.lens.angle, this.lens.angle)
    t.pitch = clamp(t.pitch + pitch, this.minPitch, this.maxPitch)
    t.zoom = clamp(t.zoom * Math.exp(zoom), this.minZoom, this.maxZoom)
  }

  pan(x: number, y: number, z = 0) {
    this.target.panX += x
    this.target.panY += y
    this.target.panZ += z
  }

  limitPan(x: number, y?: number) {
    for (const view of [this.target, this.current]) {
      if (y !== undefined) {
        view.panX = clamp(view.panX, -x, x)
        view.panY = clamp(view.panY, -y, y)
      } else {
        const length = Math.hypot(view.panX, view.panY, view.panZ)
        if (length > x) {
          view.panX *= x / length
          view.panY *= x / length
          view.panZ *= x / length
        }
      }
    }
  }

  // 轨道臂长与仰角随构图变化，输入时也使用最近一帧的边界，避免反向拖动出现死区。
  setBounds(minPitch: number, maxPitch: number, minZoom: number, maxZoom: number) {
    this.minPitch = minPitch
    this.maxPitch = maxPitch
    this.minZoom = minZoom
    this.maxZoom = maxZoom
    this.target.pitch = clamp(this.target.pitch, minPitch, maxPitch)
    this.target.zoom = clamp(this.target.zoom, minZoom, maxZoom)
    this.current.pitch = clamp(this.current.pitch, minPitch, maxPitch)
    this.current.zoom = clamp(this.current.zoom, minZoom, maxZoom)
  }

  update(dt: number) {
    const t = this.target, c = this.current
    if (dt <= 0) return Object.assign(c, t)
    const rotation = 1 - Math.exp(-dt / .065)
    const delta = t.yaw - c.yaw
    c.yaw += Math.atan2(Math.sin(delta), Math.cos(delta)) * rotation
    c.pitch = lerp(c.pitch, t.pitch, rotation)
    c.panX = lerp(c.panX, t.panX, rotation)
    c.panY = lerp(c.panY, t.panY, rotation)
    c.panZ = lerp(c.panZ, t.panZ, rotation)
    if (c.zoom !== t.zoom) c.zoom = Math.exp(lerp(Math.log(c.zoom), Math.log(t.zoom), 1 - Math.exp(-dt / .08)))
    return c
  }

  reset(immediate = false) {
    Object.assign(this.target, neutral)
    if (immediate) Object.assign(this.current, neutral)
  }
}

export function lunarCameraRange(frame: LunarRenderFrame) {
  const fullDescent = isOrbitalLunarProfile(frame.profile)
  const altitude = Math.max(0, fullDescent ? frame.sphericalAltitudeM ?? frame.altitudeM : frame.altitudeM)
  const high = fullDescent ? THREE.MathUtils.smoothstep(altitude, 200, 1000) : 0
  const orbital = THREE.MathUtils.smoothstep(altitude, 6000, 15000)
  const near = 0.04 + 0.46 * high + 0.7 * orbital
  const horizon = Math.sqrt(altitude * (2 * MOON_BODY.equatorialRadius + altitude))
  const far = fullDescent ? Math.max(3400, 3 * horizon, 6_000_000 * orbital) : 3400
  return { fullDescent, altitude, high, orbital, near, far }
}

function perspective(fov: number, showHda = true) {
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.04, 3400)
  if (showHda) {
    camera.layers.enable(LUNAR_HDA_LAYER)
    camera.layers.enable(LUNAR_OPTICAL_VOLUME_LAYER)
  }
  return camera
}

/** Ground camera with a tracking lens. Both viewports share this pose, with independent offsets. */
export function aimPadCamera(camera: THREE.PerspectiveCamera, frame: LunarRenderFrame,
  terrain: Pick<TerrainField, 'heightAt'>, anchor: THREE.Vector3, yaw: number, pitch: number, zoom: number) {
  const pad = frame.ascent!.padPosition
  const angle = yaw + .42
  const east = pad.x - 7 * Math.sin(angle), north = pad.y + 7 * Math.cos(angle)
  camera.position.set(east, terrain.heightAt(east, north) + THREE.MathUtils.clamp(2 + pitch * 6, .45, 5), -north).sub(anchor)
  const { x, y, z } = frame.position
  const opening = 1 - THREE.MathUtils.smoothstep(frame.ascent!.clearanceM, 2, 12)
  const target = new THREE.Vector3(x, z + .31 - .98 * opening, -y).sub(anchor)
  const distance = camera.position.distanceTo(target)
  // Keep the horizon upright as the line of sight passes close to the zenith.
  camera.up.set(-Math.sin(angle), 1, -Math.cos(angle)).normalize()
  camera.lookAt(target)
  const span = Math.max(6.4 + 2.7 * opening, 8 / camera.aspect) * zoom
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.min(.95, span / (2 * distance))))
  camera.near = .04
  camera.far = Math.max(3400, distance * 2)
  camera.updateProjectionMatrix()
}

const DOCKING_CAMERA_OFFSET_M = 2.48

/** 对接轴和上升器在单位焦距像平面上的坐标，向右、向下为正。 */
export function dockingProjection(rv: LunarRendezvous, zoom: number, yaw: number, pitch: number, aspect: number) {
  const { relativePosition: p, rangeM, lateralErrorM } = rv
  // LVLH 在未偏转镜头中为 (右、上、深度) = (-y, z, x + 安装距离)，依次逆转偏航和俯仰。
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch)
  const depth = p.x + DOCKING_CAMERA_OFFSET_M
  const axisDepth = depth * cy * cp
  const axisX = sy / (cy * cp), axisY = sp / cp
  const forward = depth * cy + p.y * sy
  const targetDepth = forward * cp + p.z * sp
  const targetX = (depth * sy - p.y * cy) / targetDepth
  const targetY = (forward * sp - p.z * cp) / targetDepth
  // 远距离长焦的半视角可能不足 3°，偏转时给目标框和上下状态栏留出空间。
  const halfHeight = Math.max(1.35, 1 + lateralErrorM, Math.min(5.6, rangeM * .16))
  const tanHalfFov = Math.max(halfHeight * zoom / (rangeM + 1.46),
    Math.max(Math.abs(axisX), Math.abs(targetX)) / (.9 * aspect), Math.max(Math.abs(axisY), Math.abs(targetY)) / .7)
  return { axisX, axisY, axisDepth, targetX, targetY, tanHalfFov }
}

export function aimDockingCamera(camera: THREE.PerspectiveCamera, frame: LunarRenderFrame,
  anchor: THREE.Vector3, yaw: number, pitch: number, zoom: number) {
  const { orbiterPosition: p, orbiterAttitude: q } = frame.rendezvous!
  const orientation = new THREE.Quaternion(q.x, q.z, -q.y, q.w)
  const axis = new THREE.Vector3(0, -1, 0).applyQuaternion(orientation)
  camera.position.set(p.x, p.z, -p.y).sub(anchor).addScaledVector(axis, -DOCKING_CAMERA_OFFSET_M)
  camera.up.set(1, 0, 0).applyQuaternion(orientation)
  camera.lookAt(axis.add(camera.position))
  camera.rotateY(yaw)
  camera.rotateX(pitch)
  const { tanHalfFov } = dockingProjection(frame.rendezvous!, zoom, yaw, pitch, camera.aspect)
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(tanHalfFov))
  camera.near = .08
  camera.far = 6_000_000
  camera.updateProjectionMatrix()
}

export class LunarCameraRig {
  private readonly follow = perspective(43)
  private readonly lcam = perspective(56, false)
  private readonly surface = perspective(39, false)
  private readonly orbit = perspective(43)
  private readonly optical = perspective(45, false)
  private readonly pad = perspective(46, false)
  private readonly heatmap = new THREE.OrthographicCamera(-32, 32, 32, -32, 0.1, 300)
  private readonly listeners = new AbortController()
  private readonly pointers = new Map<number, { x: number; y: number }>()
  private panning = false
  private panScale = 0
  private globeBlend = 0
  private samplingTime?: number
  private samplingManual = false
  private followManual = false
  private wideReduction = 0
  private reducedMotion = false
  private stage?: ReturnType<typeof lunarCameraStage> | 'sampling'
  private previous?: THREE.PerspectiveCamera
  private readonly lastAnchor = new THREE.Vector3()
  private transition?: { position: THREE.Vector3; rotation: THREE.Quaternion; fov: number; elapsed: number }
  private readonly offsets = {
    LCAM: new ViewOffset(LUNAR_LENS_LIMITS.LCAM),
    FOLLOW: new ViewOffset(),
    HEATMAP: new ViewOffset(),
    SURFACE: new ViewOffset(),
    DOCKING_OPTICAL: new ViewOffset(LUNAR_LENS_LIMITS.DOCKING_OPTICAL),
    PAD_LOOKBACK: new ViewOffset(),
    ORBIT: new ViewOffset(),
  }
  private readonly target = new THREE.Vector3()
  private readonly radialUp = new THREE.Vector3()
  private readonly highFollow = new THREE.Vector3()
  private readonly lcamLook = new THREE.Vector3()
  private readonly panShift = new THREE.Vector3()
  private readonly cameras = {
    DOCKING_OPTICAL: this.optical, PAD_LOOKBACK: this.pad, FOLLOW: this.follow, LCAM: this.lcam, HEATMAP: this.heatmap, SURFACE: this.surface, ORBIT: this.orbit,
  }
  private readonly full: Viewport = { x: 0, y: 0, width: 1, height: 1 }
  private readonly left: Viewport = { ...this.full }
  private readonly right: Viewport = { ...this.full }
  private readonly single: View[] = [{ camera: this.follow, viewport: this.full, mode: 'FOLLOW' }]
  private readonly split: View[] = [
    { camera: this.follow, viewport: this.left, mode: 'FOLLOW' },
    { camera: this.lcam, viewport: this.right, mode: 'LCAM' },
  ]
  private mode: LunarCameraMode = 'FOLLOW'

  constructor(private readonly model: Pick<Change4Model, 'getLandingCameraPose'>, private readonly element?: HTMLElement) {
    this.heatmap.up.set(0, 0, -1)
    this.heatmap.layers.enable(LUNAR_HDA_LAYER)
    this.offsets.HEATMAP.setBounds(0, 0, .25, 1.5)
    this.offsets.PAD_LOOKBACK.setBounds(-.25, .5, .35, 2)
    if (!element) return
    const { signal } = this.listeners
    element.addEventListener('contextmenu', event => {
      if (this.canPan && this.acceptsInput(event)) event.preventDefault()
    }, { signal })
    element.addEventListener('pointerdown', event => {
      if (!this.acceptsInput(event) || this.pointers.size >= 2 || (this.pointers.size && event.pointerType !== 'touch')) return
      const pan = event.button === 1 || event.button === 2 || (event.button === 0 && event.shiftKey)
      if (event.button !== 0 && !(pan && this.canPan)) return
      this.panning = this.mode === 'HEATMAP' || (pan && this.canPan)
      if (this.panning) event.preventDefault()
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      element.setPointerCapture(event.pointerId)
    }, { signal })
    element.addEventListener('pointermove', event => {
      const drag = this.pointers.get(event.pointerId)
      if (!drag) return
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y
      if (!dx && !dy) return
      if (this.pointers.size === 2) {
        const [a, b] = this.pointers.values()
        const other = a === drag ? b : a
        const prev = Math.hypot(drag.x - other.x, drag.y - other.y)
        const next = Math.hypot(event.clientX - other.x, event.clientY - other.y)
        if (prev && next) this.applyViewInput(0, 0, Math.log(prev / next))
        this.pan(dx / 2, dy / 2)
      } else if (this.panning) {
        this.pan(dx, dy)
      } else {
        const scale = 2 * Math.PI / this.getActiveCameras()[0].viewport.height
        this.applyViewInput(dx * scale, dy * scale, 0)
      }
      drag.x = event.clientX
      drag.y = event.clientY
    }, { signal })
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      element.addEventListener(type, event => {
        this.endDrag(event.pointerId)
      }, { signal })
    }
    element.addEventListener('wheel', event => {
      if (!this.acceptsInput(event)) return
      event.preventDefault()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.full.height : 1
      this.applyViewInput(0, 0, clamp(event.deltaY * unit, -160, 160) * .0035)
    }, { signal, passive: false })
  }

  private get offset() {
    return this.offsets[this.mode === 'SPLIT' ? 'FOLLOW' : this.mode]
  }

  /** Use the rendered lens, not the drag target, for the optical overlay. */
  get dockingView() {
    return this.mode === 'DOCKING_OPTICAL' && !this.transition ? this.offsets.DOCKING_OPTICAL.current : undefined
  }

  private get canPan() {
    return this.mode === 'HEATMAP' || this.mode === 'FOLLOW' || this.mode === 'SPLIT'
      || this.mode === 'ORBIT' && this.globeBlend < 1
  }

  private takeControl() {
    this.transition = undefined
    if (this.samplingTime !== undefined) this.samplingManual = true
    if (this.offset === this.offsets.FOLLOW) this.followManual = true
  }

  private pan(dx: number, dy: number) {
    if (!this.canPan) return
    this.takeControl()
    // 拖动时把屏幕位移转成世界位移，随后旋转仍绕新焦点。
    const shift = this.panShift.set(-dx * this.panScale, dy * this.panScale, 0)
    if (this.mode !== 'HEATMAP') shift.applyQuaternion(this.getActiveCameras()[0].camera.quaternion)
    this.offset.pan(shift.x, shift.y, shift.z)
  }

  private panCamera(camera: THREE.PerspectiveCamera, offset: typeof neutral, distance: number, fov: number) {
    this.panScale = 2 * distance * Math.tan(fov * Math.PI / 360) / this.getActiveCameras()[0].viewport.height
    this.panShift.set(offset.panX, offset.panY, offset.panZ)
    this.target.add(this.panShift)
    camera.position.add(this.panShift)
  }

  applyViewInput(yawDeltaRad: number, pitchDeltaRad: number, zoomDelta: number): void {
    if (!yawDeltaRad && !pitchDeltaRad && !zoomDelta) return
    this.takeControl()
    if (this.mode === 'HEATMAP') {
      this.offset.pan(yawDeltaRad * this.heatmap.top, pitchDeltaRad * this.heatmap.top)
      this.offset.apply(0, 0, zoomDelta)
    } else this.offset.apply(yawDeltaRad, pitchDeltaRad, zoomDelta)
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced
    if (reduced) this.transition = undefined
  }

  private acceptsInput(event: MouseEvent): boolean {
    if (this.mode !== 'SPLIT') return true
    const rect = this.element!.getBoundingClientRect()
    return event.clientX - rect.left < (rect.width || this.full.width) * this.left.width / this.full.width
      && event.clientY - rect.top < (rect.height || this.full.height) * this.left.height / this.full.height
  }

  private endDrag(pointerId?: number): void {
    for (const id of this.pointers.keys()) {
      if (pointerId !== undefined && pointerId !== id) continue
      this.pointers.delete(id)
      if (this.element?.hasPointerCapture(id)) this.element.releasePointerCapture(id)
    }
  }

  setMode(mode: LunarCameraMode): void {
    this.endDrag()
    if (mode !== this.mode) {
      const from = this.previous
      this.transition = from && !this.reducedMotion && mode !== 'SPLIT' && mode !== 'HEATMAP' ? {
        position: from.position.clone().add(this.lastAnchor), rotation: from.quaternion.clone(), fov: from.fov, elapsed: 0,
      } : undefined
      this.previous = undefined
    }
    this.mode = mode
    if (mode !== 'SPLIT') {
      this.single[0].camera = this.cameras[mode]
      this.single[0].mode = mode
    }
    this.resize(this.full.width, this.full.height)
  }

  resize(width: number, height: number): void {
    width = Math.max(1, width)
    height = Math.max(1, height)
    Object.assign(this.full, { width, height })
    if (width >= height) {
      const leftWidth = Math.floor(width / 2)
      Object.assign(this.left, { x: 0, y: 0, width: leftWidth, height })
      Object.assign(this.right, { x: leftWidth, y: 0, width: width - leftWidth, height })
    } else {
      const bottomHeight = Math.floor(height / 2)
      Object.assign(this.left, { x: 0, y: bottomHeight, width, height: height - bottomHeight })
      Object.assign(this.right, { x: 0, y: 0, width, height: bottomHeight })
    }
    for (const { camera, viewport } of this.getActiveCameras()) {
      if (!(camera instanceof THREE.PerspectiveCamera)) continue
      camera.aspect = Math.max(1, viewport.width) / Math.max(1, viewport.height)
      camera.updateProjectionMatrix()
    }
  }

  getActiveCameras(): readonly View[] {
    return this.mode === 'SPLIT' && this.left.width > 0 && this.right.height > 0 ? this.split : this.single
  }

  update(frame: LunarRenderFrame, terrain: Pick<TerrainField, 'heightAt'>, anchor = new THREE.Vector3(), showingGhosts = false, wallDt = 0): void {
    const stage = frame.sampling ? 'sampling' : lunarCameraStage(frame)
    if (this.stage && this.stage !== stage) {
      this.offsets.FOLLOW.reset(true)
      this.offsets.ORBIT.limitPan(0)
      this.offsets.HEATMAP.limitPan(0)
      this.followManual = false
      this.wideReduction = 0
      this.endDrag()
      this.transition = undefined
    }
    this.stage = stage
    const dt = this.reducedMotion ? 0 : wallDt
    const range = lunarCameraRange(frame)
    this.globeBlend = this.mode === 'ORBIT' && range.fullDescent ? smoothstep(range.altitude, 4000, 15000) : 0
    const sample = frame.sampling
    if (!sample) {
      this.samplingTime = undefined
      this.samplingManual = false
    } else if (!this.samplingManual) {
      const seconds = sample.stage === 'DRILL' ? sample.progress * 30 : sample.stage === 'SCOOP' ? 10 + 14 * sample.armProgress
        : sample.stage === 'FLAG' ? 24 + sample.flagProgress : 25
      this.samplingTime = dt > 0 && this.samplingTime !== undefined
        ? lerp(this.samplingTime, seconds, 1 - Math.exp(-dt / .12)) : seconds
    }
    this.updatePose(frame, terrain, anchor, showingGhosts, dt, range)
    const camera = this.globeBlend > 0 || this.mode === 'SPLIT' || this.mode === 'HEATMAP' ? undefined : this.cameras[this.mode]
    this.previous = camera
    this.lastAnchor.copy(anchor)
    const from = this.transition
    if (!from) return
    from.elapsed += dt
    if (!camera || dt <= 0 || from.elapsed >= .35) {
      this.transition = undefined
      return
    }
    // 过渡起点保存在世界坐标，漂浮原点每帧都可能变化。
    const weight = 1 - THREE.MathUtils.smoothstep(from.elapsed, 0, .35)
    camera.position.add(anchor).lerp(from.position, weight).sub(anchor)
    camera.quaternion.slerp(from.rotation, weight)
    camera.fov = lerp(camera.fov, from.fov, weight)
    camera.updateProjectionMatrix()
  }

  private aimSampling(t: number, attitude: LunarRenderFrame['attitude'], arm: THREE.Vector3) {
    const drill = smoothstep(t, 0, 3), scoop = smoothstep(t, 8, 13)
    const lift = smoothstep(t, 15, 19), deliver = smoothstep(t, 19, 23)
    const flag = smoothstep(t, 21, 24.4)
    // Y 向上。钻杆在 (-1.4, .47, -.38)，臂从 -Z 侧抬升，展旗正面方位为 -2.36。
    const rotation = new THREE.Quaternion(attitude.x, attitude.z, -attitude.y, attitude.w)
    const centre = this.highFollow.set(lerp(-1.4, -.3, scoop), -.35 + .48 * scoop + .96 * lift,
      lerp(-.38, -2.15 + 1.4 * deliver, scoop)).lerp(this.panShift.set(-.6, 1, .58), flag)
    this.target.addScaledVector(centre.applyQuaternion(rotation), drill)
    this.target.y -= .88 * drill
    const bearing = lerp(-1.86 - .17 * scoop - .15 * lift, -2.36, flag)
    const elevation = lerp(.15 + .13 * scoop + .24 * lift, .14, smoothstep(t, 23, 25))
    const distance = lerp(4.2 + 3.5 * scoop, 10.8, flag)
    const width = lerp(2.2 + 5 * scoop, 10.2, flag)
    arm.lerp(centre.setFromSphericalCoords(Math.max(distance, width / this.follow.aspect), Math.PI / 2 - elevation, bearing)
      .applyQuaternion(rotation), drill)
    this.follow.up.lerp(centre.set(0, 1, 0).applyQuaternion(rotation), drill).normalize()
  }

  private updatePose(frame: LunarRenderFrame, terrain: Pick<TerrainField, 'heightAt'>, anchor: THREE.Vector3,
    showingGhosts: boolean, dt: number, range: ReturnType<typeof lunarCameraRange>) {
    const globeBlend = this.globeBlend
    const rv = frame.rendezvous
    if (rv && this.mode === 'DOCKING_OPTICAL') {
      const offset = this.offsets.DOCKING_OPTICAL.update(dt)
      aimDockingCamera(this.optical, frame, anchor, offset.yaw, offset.pitch, offset.zoom)
      return
    }
    if (rv && this.mode === 'FOLLOW' && rv.stage !== 'FAR_PHASING') {
      this.offsets.FOLLOW.setBounds(-1.42, 1.1, .45, 6)
      const q = rv.orbiterAttitude
      const orientation = new THREE.Quaternion(q.x, q.z, -q.y, q.w)
      const approach = THREE.MathUtils.smoothstep(rv.rangeM, 0, 18)
      const wide = THREE.MathUtils.smoothstep(rv.rangeM, 0, 2)
      const base = (3.6 + 9 * wide + 2 * approach) * Math.max(1, 1.35 / this.follow.aspect)
      this.offsets.FOLLOW.limitPan(Math.min(.85 * base, 25))
      const offset = this.offsets.FOLLOW.update(dt)
      const distance = base * offset.zoom
      const portrait = 1 - THREE.MathUtils.smoothstep(this.follow.aspect, .45, 1.45)
      const bearing = offset.yaw - .16 - (.98 + .29 * portrait) * approach
      // At contact look between claws 0 and 1 to keep the moving canister in view.
      const elevation = THREE.MathUtils.clamp(offset.pitch + .28 + .73 * (1 - wide), -1.55, 1.55)
      const p = frame.position
      this.target.set(0, 1.2 + Math.min(4, .45 * rv.rangeM), 0).applyQuaternion(orientation)
        .add(new THREE.Vector3(p.x, p.z, -p.y).sub(anchor))
      this.follow.position.set(Math.sin(elevation), Math.cos(elevation) * Math.sin(bearing), Math.cos(elevation) * Math.cos(bearing))
        .applyQuaternion(orientation).multiplyScalar(distance).add(this.target)
      this.follow.up.set(1, 0, 0).applyQuaternion(orientation)
      this.follow.near = .03
      this.follow.far = 6_000_000
      this.follow.fov = 45
      this.panCamera(this.follow, offset, distance, this.follow.fov)
      this.follow.lookAt(this.target)
      this.follow.updateProjectionMatrix()
      return
    }
    if (this.mode === 'PAD_LOOKBACK' && frame.ascent) {
      const offset = this.offsets.PAD_LOOKBACK.update(dt)
      aimPadCamera(this.pad, frame, terrain, anchor, offset.yaw, offset.pitch, offset.zoom)
      return
    }
    const { x, y, z } = frame.position
    const radius = MOON_BODY.equatorialRadius
    const { fullDescent, altitude, high, orbital, near, far } = range
    const orbitFov = globeBlend > 0 ? lerp(43, THREE.MathUtils.radToDeg(2 * Math.atan(.11 / Math.min(1, this.orbit.aspect))), globeBlend) : 43
    let focusHeight = altitude
    const stack = frame.vehicle === 'CHANGE5'
    this.target.set(x, z + (frame.ascent ? .36 : stack ? .88 : .42), -y).sub(anchor)
    this.radialUp.set(x, z + radius, -y).normalize()
    if (this.mode === 'FOLLOW' || this.mode === 'SPLIT') {
      const h = fullDescent ? Math.min(altitude, 200) : altitude
      this.follow.position.set(x - 7.6 - h * 0.014, z + 2.15 + h * 0.012, -y - 6.5 - h * 0.012).sub(anchor)
      if (frame.ascent) {
        const opening = 1 - THREE.MathUtils.smoothstep(frame.ascent.clearanceM, 3, 14)
        this.target.y -= 1.1 * opening
        this.follow.position.z -= 1.6 * opening
      }
      this.follow.up.set(0, 1, 0)
      if (high > 0) {
        this.highFollow.set(-7 * this.radialUp.y, 7 * this.radialUp.x, -14)
        this.highFollow.addScaledVector(this.radialUp, 3.6 - this.highFollow.dot(this.radialUp)).add(this.target)
        this.follow.position.lerp(this.highFollow, high)
        this.follow.up.lerp(this.radialUp, high).normalize()
      }
      // Pull away continuously during pitch-up to frame both the exposure and its ground footprint.
      const exit = clamp((altitude - 110) / 340, 0, 1)
      const envelope = exit ** 3 * (10 - 15 * exit + 6 * exit ** 2)
      this.wideReduction = lerp(this.wideReduction, this.followManual ? .25 : 0, dt > 0 ? 1 - Math.exp(-dt / .35) : 1)
      const wide = fullDescent && !frame.ascent ? (1 - smoothstep(altitude, 2400, 5500))
        * envelope * (1 - this.wideReduction) : 0
      this.follow.position.x -= 0.66 * altitude * wide
      this.follow.position.y += 0.44 * altitude * wide
      this.follow.position.z -= 1.42 * altitude * wide
      const drop = 0.49 * altitude * wide
      this.target.y -= drop
      focusHeight -= drop
    }
    if (this.mode === 'SURFACE') {
      const pad = frame.ascent?.padPosition
      const east = pad ? pad.x - 15 : (frame.target?.x ?? 0) - 6.1
      const north = pad ? pad.y + 10 : (frame.target?.y ?? 0) + 7.1
      this.surface.position.set(east, terrain.heightAt(east, north) + (pad ? 2.5 : 1.65), -north).sub(anchor)
      this.surface.up.set(0, 1, 0).lerp(this.radialUp, high).normalize()
      // 高空在星下点附近仰拍，避免从着陆场隔着月球看探测器。
      this.highFollow.set(-this.radialUp.y, this.radialUp.x, -1).setLength(altitude * .25)
        .addScaledVector(this.radialUp, 4 - altitude).add(this.target)
      this.surface.position.lerp(this.highFollow, high)
    }
    if (this.mode === 'ORBIT') {
      this.orbit.position.set(-5.7, 1.8, -6.2).add(this.target)
    }
    const mode = this.mode === 'SPLIT' ? 'FOLLOW' : this.mode
    if (mode === 'FOLLOW' || mode === 'ORBIT' || mode === 'SURFACE') {
      const camera = this.cameras[mode]
      // 每帧在默认取景的切平面上叠加用户输入，锚点平移不会累积到视角。
      const arm = camera.position.sub(this.target)
      // Keep the extended arm and raised flag in both narrow and split views.
      if (stack && this.mode !== 'SURFACE') arm.multiplyScalar(Math.max(1.08, 1.55 / camera.aspect))
      if (this.mode === 'FOLLOW' && this.samplingTime !== undefined) {
        this.aimSampling(this.samplingTime, frame.attitude, arm)
        focusHeight = altitude + this.target.y + anchor.y - z
      }
      const localDist = arm.length()
      if (globeBlend > 0) {
        // A long lens normal to the orbit keeps the 15 km perilune outside the apparent lunar limb.
        const length = Math.exp(lerp(Math.log(localDist), Math.log(20_000_000), globeBlend))
        arm.normalize().lerp(this.highFollow.set(0, 0, -1), globeBlend).setLength(length)
      }
      const base = arm.length(), vertical = arm.dot(camera.up)
      const elevation = Math.asin(THREE.MathUtils.clamp(vertical / base, -1, 1))
      const limit = Math.PI / 2 - .005
      const localMax = Math.max(120, 4 * localDist, 15 * altitude * orbital)
      const max = Math.exp(lerp(Math.log(localMax), Math.log(45_000_000), globeBlend))
      const min = Math.exp(lerp(Math.log(2.1), Math.log(radius + 150_000), globeBlend))
      this.offsets[mode].setBounds(-limit - elevation, limit - elevation, min / base, max / base)
      this.offsets[mode].limitPan(Math.min(.85 * base, 25) * (1 - globeBlend))
      const offset = this.offsets[mode].update(dt)
      const distance = base * offset.zoom
      if (globeBlend > 0) {
        // 对数拉远的前半程臂长仍只有几十米。按基准臂长推迟焦点下沉，避免穿过月面。
        const centre = this.highFollow.set(0, -radius, 0).sub(anchor)
        this.target.lerp(centre, globeBlend * smoothstep(base, 0, 2 * radius))
      }
      // 广角时焦点已下移，沿当地法线最多下降到焦点下方的月面切平面。
      const floor = lerp(Math.min(3, focusHeight * .003) - focusHeight, -distance, globeBlend)
      const lift = Math.max(distance * Math.sin(elevation + offset.pitch), floor)
      arm.addScaledVector(camera.up, -vertical).applyAxisAngle(camera.up, offset.yaw)
        .setLength(Math.sqrt(distance ** 2 - lift ** 2)).addScaledVector(camera.up, lift).add(this.target)
      if (mode !== 'SURFACE') this.panCamera(camera, offset, distance, mode === 'FOLLOW' ? 43 + 9 * high : orbitFov)
      if (globeBlend > 0 && globeBlend < 1) {
        const radial = this.panShift.copy(arm).sub(this.highFollow)
        if (radial.length() < radius + 1) arm.copy(radial.setLength(radius + 1)).add(this.highFollow)
      }
      // 偏心特写绕到焦点背面时，2.1 m 的臂长不再保证相机位于机身外。
      if (frame.sampling || offset.panX || offset.panY || offset.panZ) {
        const body = this.highFollow.set(x, z, -y).sub(anchor)
        const delta = this.panShift.copy(arm).sub(body)
        if (delta.length() < 1.21) arm.copy(delta.setLength(1.21)).add(body)
      }
      const east = arm.x + anchor.x, north = -arm.z - anchor.z
      if (globeBlend < 1 && arm.y + anchor.y > -radius && Math.max(Math.abs(east), Math.abs(north)) <= LUNAR_HORIZON_EDGE_M) {
        arm.y = Math.max(arm.y, horizonHeight(terrain, east, north) + .5 - anchor.y)
      }
      camera.lookAt(this.target)
    }
    let lcamZoom = 1
    if (this.mode === 'LCAM' || this.mode === 'SPLIT') {
      const pose = this.model.getLandingCameraPose()
      this.lcam.position.copy(pose.position)
      this.lcam.up.copy(pose.up)
      this.lcamLook.copy(pose.direction)
      if (fullDescent) {
        // Rectified nadir framing above the optical gate; recover the body-mounted view on approach.
        const nadir = THREE.MathUtils.smoothstep(altitude, 250, 2000)
        this.radialUp.set(-x, -z - radius, y).normalize()
        this.lcam.position.addScaledVector(this.radialUp, 9 * nadir)
        this.lcamLook.lerp(this.radialUp, nadir).normalize()
        this.lcam.up.lerp(this.highFollow.set(0, 0, -1), nadir).normalize()
      }
      this.lcam.lookAt(this.lcamLook.add(this.lcam.position))
      if (this.mode === 'LCAM') {
        const offset = this.offsets.LCAM.update(dt)
        lcamZoom = offset.zoom
        this.lcam.rotateY(offset.yaw)
        this.lcam.rotateX(offset.pitch)
      }
    }
    if (this.mode === 'HEATMAP') {
      const coarse = frame.phase === 'COARSE_AVOIDANCE'
      const optical = coarse ? frame.opticalScan : undefined
      const grid = coarse ? frame.coarseHazardMap : frame.hazardMap
      // A 45 m rescan centers on one strategy. Keep all four sites in the comparison view.
      const source = showingGhosts && !coarse ? undefined : grid ?? optical
      const spacing = source?.spacingM ?? 1
      const width = grid?.width ?? optical?.resolution ?? 59
      const height = grid?.height ?? optical?.resolution ?? 59
      const spanX = (width - (source && coarse ? 0 : 1)) * spacing
      const spanY = (height - (source && coarse ? 0 : 1)) * spacing
      const ghosts = showingGhosts && !coarse
      this.offsets.HEATMAP.limitPan(ghosts ? 35 : spanX / 2, ghosts ? 35 : spanY / 2)
      const offset = this.offsets.HEATMAP.update(dt)
      const east = (source ? source.originX + (width - 1) * spacing / 2 : 0) + offset.panX
      const north = (source ? source.originY + (height - 1) * spacing / 2 : 0) + offset.panY
      const ground = terrain.heightAt(east, north)
      const aspect = this.full.width / this.full.height
      const halfH = (ghosts ? 35 * Math.max(1, 1 / aspect) : Math.max(spanX / aspect, spanY) * .59) * offset.zoom
      this.panScale = 2 * halfH / this.full.height
      this.heatmap.left = -(this.heatmap.right = aspect * halfH)
      this.heatmap.bottom = -(this.heatmap.top = halfH)
      this.heatmap.position.set(east, ground + (showingGhosts ? 225 : 150), -north).sub(anchor)
      this.heatmap.lookAt(east - anchor.x, ground - anchor.y, -north - anchor.z)
      this.heatmap.updateProjectionMatrix()
    }
    for (const { camera } of this.getActiveCameras()) {
      if (!(camera instanceof THREE.PerspectiveCamera)) continue
      const fov = camera === this.follow ? 43 + 9 * high : camera === this.lcam ? (56 - 12 * high) * lcamZoom : camera === this.orbit ? orbitFov : 39
      const clipNear = lerp(near, 1000, smoothstep(globeBlend, .32, .85))
      const clipFar = globeBlend > 0 ? Math.max(far * (1 - globeBlend), this.orbit.position.distanceTo(this.target) + 2_100_000 * globeBlend) : far
      if (camera.near === clipNear && camera.far === clipFar && camera.fov === fov) continue
      camera.fov = fov
      camera.near = clipNear
      camera.far = clipFar
      camera.updateProjectionMatrix()
    }
  }

  reset(): void {
    this.endDrag()
    this.transition = undefined
    this.samplingManual = this.followManual = false
    for (const offset of Object.values(this.offsets)) offset.reset(offset !== this.offset)
  }

  dispose(): void {
    this.endDrag()
    this.listeners.abort()
  }
}
