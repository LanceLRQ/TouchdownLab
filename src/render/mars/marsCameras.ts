import * as THREE from 'three'
import { MARS_BODY } from '@/core/bodies'
import { TIANWEN1_SPEC, UTOPIA_LZ, type MarsRenderFrame, type MarsTerrainField } from '@/core/mars'
import { MARS_LEG_DELAY_S, MARS_LEG_DURATION_S } from '@/core/mars/types'
import { V } from '@/core/math'
import { enuToThreeVector3 } from '../adapters'
import { MARS_AXIS, MARS_CENTER } from './marsWorld'
import { LCAM_ORIGIN, placeOrbiter, type Tianwen1Model } from './tianwen1Model'

export type MarsCameraMode = 'FOLLOW' | 'AERO_CHUTE' | 'ONBOARD' | 'SURFACE' | 'HAZARDS' | 'ORBIT' | 'SELFIE'
export type MarsInsetMode = 'ORBITER' | 'TRIM' | 'CHUTE' | 'LCAM' | 'MAST'
export interface MarsHudInsets { top: number; bottom: number; right?: number }
export const ORBITER_PAIR_DISTANCE_M = 40

export function marsInsetMode(f: MarsRenderFrame): MarsInsetMode {
  if (f.orbiter && (f.phase === 'ORBIT_APPROACH' || f.phase === 'ORBITER_SEPARATION' || f.phase === 'ENTRY_COAST')) return 'ORBITER'
  if (f.touchdown || f.phase === 'TOUCHDOWN' || f.phase === 'ROVER_EGRESS') return 'MAST'
  // 大底退出两个直径后，在下视相机 54° 视场内约占半幅，切换时能同时看到地面。
  if (f.chuteAttached && f.heatshieldDebris &&
    V.distance(f.positionEnu, f.heatshieldDebris.positionEnu) < 2 * TIANWEN1_SPEC.diameterM) return 'CHUTE'
  if (!f.heatshieldAttached) return 'LCAM'
  return f.chuteAttached ? 'CHUTE' : 'TRIM'
}

const { clamp, lerp, smoothstep, radToDeg, degToRad } = THREE.MathUtils
const neutral = { yaw: 0, pitch: 0, zoom: 0, panX: 0, panY: 0 }
const keys = Object.keys(neutral) as (keyof typeof neutral)[]
const radius = MARS_BODY.equatorialRadius
const up = new THREE.Vector3(0, 1, 0)
const north = new THREE.Vector3(0, 0, -1)

export class MarsCameraRig {
  readonly camera = new THREE.PerspectiveCamera(44, 1, .025, 2e7)
  readonly insetCamera = new THREE.PerspectiveCamera(44, 16 / 9, .025, 2e7)
  private selected: MarsCameraMode = 'FOLLOW'
  private previousMode: MarsCameraMode = 'FOLLOW'
  private selfieActive = false
  private target = { ...neutral }
  private offset = { ...neutral }
  private insetOffset = { ...neutral }
  private height = 1
  hudInsets?: MarsHudInsets
  chuteCloseup = 0
  private listeners?: AbortController
  private readonly pointers = new Map<number, THREE.Vector2>()
  private readonly focus = new THREE.Vector3()
  private readonly center = new THREE.Vector3()
  private readonly arm = new THREE.Vector3()
  private readonly right = new THREE.Vector3()
  private readonly scratch = new THREE.Vector3()
  private readonly attitude = new THREE.Quaternion()
  private readonly head = new THREE.Quaternion()
  private readonly orbiter = new THREE.Object3D()

  constructor(private readonly terrain: Pick<MarsTerrainField, 'heightAt'>,
    private readonly model?: Pick<Tianwen1Model, 'mastCamera'>) {}

  get mode() { return this.selected }

  setMode(mode: MarsCameraMode) {
    if (mode === this.selected) return
    if (mode === 'ONBOARD') this.previousMode = this.selected
    this.selected = mode
    Object.assign(this.offset, neutral)
    this.resetView()
  }

  swapInsetCamera() {
    const next = this.insetMode
    if (next === 'ONBOARD') this.previousMode = this.selected
    this.selected = next
    const saved = this.offset
    this.offset = this.insetOffset
    this.insetOffset = saved
    Object.assign(this.target, this.offset)
  }

  get insetMode(): MarsCameraMode { return this.selected === 'ONBOARD' ? this.previousMode : 'ONBOARD' }

  resize(width: number, height: number) {
    this.height = Math.max(1, height)
    this.camera.aspect = Math.max(1, width) / this.height
    this.camera.updateProjectionMatrix()
  }

  applyViewInput(yaw: number, pitch: number, zoom: number) {
    this.target.yaw -= yaw
    this.target.pitch = clamp(this.target.pitch + pitch, -Math.PI, Math.PI)
    this.target.zoom = clamp(this.target.zoom + zoom, -3.2, 3.2)
  }

  resetView() {
    Object.assign(this.target, neutral)
    Object.assign(this.insetOffset, neutral)
  }

  update(frame: MarsRenderFrame, wallDt = 0) {
    const selfie = frame.rover.phase === 'SELFIE_CAMERA' && frame.rover.selfieReady
    if (selfie !== this.selfieActive) {
      if (selfie) this.setMode('SELFIE')
      else if (this.mode === 'SELFIE') this.setMode('FOLLOW')
      this.selfieActive = selfie
    }
    for (const key of keys) {
      const weight = wallDt > 0 ? 1 - Math.exp(-wallDt / (key === 'zoom' ? .08 : .065)) : 1
      this.offset[key] = lerp(this.offset[key], this.target[key], weight)
    }
    const q = frame.attitudeEnu
    this.attitude.set(q.x, q.z, -q.y, q.w)
    enuToThreeVector3(frame.positionEnu, this.center)
    if (frame.orbiter) placeOrbiter(this.orbiter, frame)
    // 抛大底窗口最早在开伞后 17 s 开启。退镜以实际分离时刻为准，回拨也走同一条曲线。
    const lockedAt = frame.heatshieldDebris
      ? frame.heatshieldDebris.releasedAtS + MARS_LEG_DELAY_S + MARS_LEG_DURATION_S : Infinity
    this.chuteCloseup = frame.chuteTimeS === undefined ? 0 :
      smoothstep(frame.t - frame.chuteTimeS, 13, 17) * (1 - smoothstep(frame.t - lockedAt, 1, 5))
    this.aim(this.camera, this.mode, frame, this.offset)
    this.aim(this.insetCamera, this.insetMode, frame, this.insetOffset)
    return this.camera
  }

  resizeInset(frame: MarsRenderFrame, aspect: number) {
    if (aspect === this.insetCamera.aspect) return
    this.insetCamera.aspect = aspect
    this.aim(this.insetCamera, this.insetMode, frame, this.insetOffset)
  }

  private aim(camera: THREE.PerspectiveCamera, mode: MarsCameraMode, f: MarsRenderFrame, input: typeof neutral) {
    const { arm, center, focus, attitude, right, scratch, terrain } = this
    const fit = Math.max(1, 1 / camera.aspect)
    const zoom = Math.exp(input.zoom)
    const { rover, orbiter, altitudeAglM: h } = f
    camera.near = .025
    camera.far = 2e7
    camera.fov = 44
    camera.up.copy(up)
    focus.copy(center)
    let range: number
    const bars = camera === this.camera ? this.hudInsets : undefined
    let lift = 0, shift = 0
    if (mode === 'ONBOARD') {
      this.onboard(camera, f)
      camera.rotateY(input.yaw)
      camera.rotateX(clamp(input.pitch, -1.54, 1.54))
      camera.fov = clamp(camera.fov * zoom, 5, 112)
      camera.translateX(input.panX * 2)
      camera.translateY(input.panY * 2)
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      return
    }
    if (mode === 'ORBIT') {
      focus.copy(MARS_CENTER)
      arm.subVectors(center, focus).normalize().addScaledVector(north, -.48).normalize()
      camera.up.copy(north)
      camera.fov = 48
      range = radius * 2.86 * fit
      camera.near = 150
    } else if (mode === 'HAZARDS') {
      const grid = f.hazardMap ?? f.coarseMap
      const w = grid ? (grid.width - 1) * grid.spacingM : 50
      const h = grid ? (grid.height - 1) * grid.spacingM : 50
      if (grid) focus.set(grid.originX + w / 2, 0, -grid.originY - h / 2)
      focus.y = terrain.heightAt(focus.x, -focus.z)
      camera.up.copy(north)
      arm.copy(up)
      range = 1.45 * Math.max(w / camera.aspect, h)
    } else if (mode === 'SELFIE' && rover.selfieCameraEnu) {
      const p = enuToThreeVector3(rover.selfieCameraEnu, arm)
      const car = enuToThreeVector3(rover.positionEnu, scratch)
      car.y += .91
      focus.y -= .25
      const landerRay = right.subVectors(focus, p)
      const gap = landerRay.length()
      landerRay.divideScalar(gap)
      car.sub(p)
      const away = car.length()
      const spread = car.angleTo(landerRay)
      // 以两目标视线的角平分线取景，横向留足平台支腿与车翼宽度，竖屏保持同一水平视场。
      focus.copy(landerRay).add(car.normalize()).normalize()
      range = gap
      focus.multiplyScalar(range).add(p)
      arm.sub(focus).normalize()
      const width = spread + 2 * Math.atan2(2.85, Math.min(gap, away))
      camera.fov = Math.max(30, radToDeg(2 * Math.atan(Math.tan(width / 2) / camera.aspect)))
    } else if (mode === 'SURFACE') {
      // 远距离使用偏离星下点的地面长焦。沿椭球投影，避免相机埋入球面或从正下方看不到伞绳。
      const standoff = Math.hypot(10, h * .66)
      arm.copy(center).addScaledVector(right.set(.8, 0, .6), standoff)
      const far = smoothstep(h, 16000, 26000)
      if (far < 1) arm.y = terrain.heightAt(arm.x, -arm.z)
      if (far) {
        const a = radius + UTOPIA_LZ.elevation, b = MARS_BODY.polarRadius + UTOPIA_LZ.elevation
        scratch.copy(arm).setY(center.y)
        const radial = scratch.sub(MARS_CENTER)
        const polar = radial.dot(MARS_AXIS)
        const scale = 1 / Math.sqrt((radial.lengthSq() - polar * polar) / (a * a) + (polar / b) ** 2)
        arm.lerp(radial.multiplyScalar(scale).add(MARS_CENTER), far)
      }
      arm.y += 1.65
      camera.up.subVectors(arm, MARS_CENTER).normalize()
      focus.addScaledVector(scratch.set(0, 1, 0).applyQuaternion(attitude), 20 * f.chuteInflation)
      let span = 7 + 47 * f.chuteInflation + 3 * rover.rampDeploy
      if (orbiter) {
        const separation = scratch.subVectors(this.orbiter.position, center)
        const distance = separation.length()
        const stack = 1 - smoothstep(distance, ORBITER_PAIR_DISTANCE_M, 150)
        focus.addScaledVector(separation, stack * .5)
        span += stack * (10 + distance)
      }
      if (rover.rolloff) {
        const delta = enuToThreeVector3(rover.positionEnu, scratch).sub(center)
        focus.addScaledVector(delta, .5 * rover.rolloff)
        span += rover.rolloff * delta.length()
      }
      arm.sub(focus)
      range = arm.length()
      camera.fov = clamp(radToDeg(2 * Math.atan(span * fit / (2 * range))), .0001, 60)
      arm.normalize()
    } else {
      // 由当地法线和固定北向构造水平基。水平相对风速过零时方位不随叉积翻号。
      camera.up.subVectors(center, MARS_CENTER).normalize()
      right.crossVectors(north, camera.up).normalize()
      arm.crossVectors(right, camera.up)
      const high = smoothstep(h, 12000, 46000)
      const hot = smoothstep(f.heatFluxWpm2, 15000, 450000)
      const inspect = mode === 'AERO_CHUTE'
      const release = f.backshellDebris
      const attached = f.chuteAttached && f.backshellAttached
      const age = attached && f.chuteTimeS !== undefined ? f.t - f.chuteTimeS : Infinity
      const chute = attached ? clamp(age * TIANWEN1_SPEC.chute.mortarSpeedMps / TIANWEN1_SPEC.chute.lengthM, 0, 1)
        : release ? 1 - smoothstep(f.t - release.releasedAtS, 0, 2.5) : 0
      const closeup = chute * this.chuteCloseup
      const open = chute - closeup
      // 从进场、开伞、悬停到驶离，取景只随连续状态变化，不在阶段切换时跳机位。
      const scan = inspect ? 0 : smoothstep(h, 38, 85) * (1 - smoothstep(h, 110, 180))
      const burn = f.legDeployRatio * smoothstep(h, 1.5, 8) * (1 - closeup)
      const elevation = lerp(.32, .14, high) + .62 * smoothstep(h, 200000, 1000000)
      arm.addScaledVector(right, inspect ? -.95 : lerp(.64, -.45, high) - .58 * rover.rampDeploy)
        .addScaledVector(camera.up, lerp(inspect ? -.24 : elevation + .44 * rover.rampDeploy + .44 * scan, -.64, closeup)).normalize()
      const aft = scratch.set(Math.sin(f.chuteSwingRad), Math.cos(f.chuteSwingRad), 0)
      if (attached || !release) aft.applyQuaternion(attitude)
      focus.addScaledVector(aft, 20.6 * open + .41 * (1 - f.legDeployRatio) * (1 - closeup))
      focus.y -= (1 - open) * (1.18 * burn + .45 * h * scan)
      const near = (inspect ? 5.5 : 6.7) + hot * (inspect ? 2.1 : 4) + 2 * f.legDeployRatio
      range = lerp(near + 3.7 * burn + 1.55 * h * scan, lerp(70, 7.2, this.chuteCloseup), chute)
      let stack = 0
      if (orbiter) {
        const delta = scratch.subVectors(this.orbiter.position, center)
        const distance = delta.length()
        stack = 1 - smoothstep(distance, ORBITER_PAIR_DISTANCE_M, 150)
        focus.addScaledVector(delta, stack * .5)
        range = lerp(range, 14.5 + 1.32 * distance, stack)
      }
      if (rover.phase !== 'STOWED') {
        const delta = enuToThreeVector3(rover.positionEnu, scratch).sub(center)
        const drive = smoothstep(rover.rolloff, 0, 1)
        focus.addScaledVector(delta, .5 * drive)
        range += rover.rampDeploy * 1.2 + drive * delta.length() * .83
      }
      // 从两器同框到进入舱单飞都避开上下栏，抛背罩后平滑恢复全画幅。
      const framed = f.heatshieldAttached ? 1 : chute
      if (bars && framed) {
        const height = Math.max(.2, 1 - (bars.top + bars.bottom) / this.height)
        const side = stack * (bars.right ?? 0) / this.height
        const visible = Math.max(lerp(1, .92, stack) / height, (1 - .4 * open) / (camera.aspect - side))
        range *= lerp(fit, visible, framed)
        lift = .5 * framed * (bars.bottom - bars.top) / this.height
        shift = .5 * side
      } else range *= fit
    }
    const fixed = mode === 'SELFIE' && rover.selfieCameraEnu || mode === 'SURFACE'
    if (fixed) camera.fov = clamp(camera.fov * zoom, .0001, 115)
    else range = Math.max(mode === 'ORBIT' ? 1.04 * radius : 1.9, range * zoom)
    right.crossVectors(camera.up, arm).normalize()
    const pitch = Math.asin(clamp(arm.dot(camera.up), -1, 1))
    if (input.pitch) arm.applyAxisAngle(right, pitch - clamp(pitch + input.pitch, -1.57079, 1.57079))
    arm.applyAxisAngle(camera.up, input.yaw)
    right.crossVectors(camera.up, arm).normalize()
    const scale = range * 2 * Math.tan(degToRad(camera.fov / 2))
    focus.addScaledVector(right, (input.panX + shift) * scale)
      .addScaledVector(scratch.crossVectors(arm, right), (input.panY - lift) * scale)
    camera.position.copy(focus).addScaledVector(arm, range)
    if (mode !== 'ORBIT' && h < 3000) {
      const p = camera.position
      p.y = Math.max(p.y, terrain.heightAt(p.x, -p.z) + .13)
    }
    camera.lookAt(focus)
    camera.far = Math.max(2e7, range + radius * 2)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
  }

  private onboard(camera: THREE.PerspectiveCamera, f: MarsRenderFrame) {
    const { center, attitude, focus, scratch, model } = this
    const p = camera.position
    switch (marsInsetMode(f)) {
      case 'ORBITER': {
        // 用本体坐标跟拍，进入舱离开后仍能观察环绕器调姿和抬轨。
        const { position, quaternion } = this.orbiter
        const bars = camera === this.camera ? this.hudInsets : undefined
        const side = (bars?.right ?? 0) / this.height
        const height = bars ? Math.max(.2, 1 - (bars.top + bars.bottom) / this.height) : 1
        const distance = position.distanceTo(center)
        const turn = smoothstep(distance, 6, 21)
        // 点火前给主喷管上方的真空羽流留出空间，关机后平滑收回。
        const cutoff = TIANWEN1_SPEC.orbiter.cutoffS
        const burn = smoothstep(distance, 15, 22) * (1 - smoothstep(f.t, cutoff, cutoff + 4))
        const range = Math.max(lerp(10.6, 13.5, burn) / height, 19.6 / (camera.aspect - side))
        p.set(.22, lerp(.58, -.38, turn), .86).normalize().multiplyScalar(range)
          .applyQuaternion(quaternion).add(position)
        camera.up.applyQuaternion(quaternion)
        camera.lookAt(position)
        camera.fov = 46
        camera.translateY(2.25 * burn)
        if (bars) {
          const half = range * Math.tan(degToRad(camera.fov / 2))
          camera.translateX(half * side)
          camera.translateY(half * (bars.top - bars.bottom) / this.height)
        }
        return
      }
      case 'TRIM':
        p.set(2.6, -1.35, 3.2)
        focus.set(0, .24, .62)
        camera.fov = 47
        break
      case 'CHUTE':
        p.set(.74, 1.97, 0)
        focus.set(Math.sin(f.chuteSwingRad) * 34, 1.93 + Math.cos(f.chuteSwingRad) * 34, 0)
        camera.up.set(1, 0, 0)
        camera.fov = 33
        break
      case 'LCAM':
        p.copy(LCAM_ORIGIN)
        focus.copy(p).addScaledVector(up, -1)
        camera.up.set(1, 0, 0)
        camera.fov = 54
        break
      case 'MAST': {
        const q = f.rover.attitudeEnu
        this.head.set(q.x, q.z, -q.y, q.w)
        p.set(.94, .77, 0).applyQuaternion(this.head).add(enuToThreeVector3(f.rover.positionEnu, scratch))
        if (model && f.rover.unfold > .75) {
          const weight = smoothstep(f.rover.unfold, .75, 1)
          p.lerp(model.mastCamera.getWorldPosition(scratch), weight)
          this.head.slerp(model.mastCamera.getWorldQuaternion(attitude.clone()), weight)
        }
        camera.up.applyQuaternion(this.head)
        focus.set(1, -.58 + .4 * f.rover.rolloff, 0).applyQuaternion(this.head)
        camera.lookAt(focus.add(p))
        camera.fov = 64
        return
      }
    }
    p.applyQuaternion(attitude).add(center)
    camera.up.applyQuaternion(attitude)
    camera.lookAt(focus.applyQuaternion(attitude).add(center))
  }

  attachPointerControls(canvas: HTMLElement) {
    this.dispose()
    const { signal } = this.listeners = new AbortController()
    const points = this.pointers
    let pan = false
    canvas.style.touchAction = 'none'
    canvas.addEventListener('contextmenu', e => e.preventDefault(), { signal })
    canvas.addEventListener('dblclick', () => this.resetView(), { signal })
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
        const [a, b] = points.values(), other = p === a ? b : a
        const before = p.distanceTo(other), after = Math.hypot(e.clientX - other.x, e.clientY - other.y)
        if (before && after) this.applyViewInput(0, 0, Math.log(before / after))
      }
      if (pan || points.size === 2) {
        this.target.panX -= dx / points.size
        this.target.panY += dy / points.size
      } else this.applyViewInput(dx * 2 * Math.PI, dy * Math.PI, 0)
      p.set(e.clientX, e.clientY)
    }, { signal })
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      canvas.addEventListener(type, e => points.delete(e.pointerId), { signal })
    }
    canvas.addEventListener('wheel', e => {
      e.preventDefault()
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.height : 1
      this.applyViewInput(0, 0, clamp(e.deltaY * unit, -160, 160) * .0035)
    }, { passive: false, signal })
  }

  dispose() {
    this.listeners?.abort()
    this.pointers.clear()
  }
}
