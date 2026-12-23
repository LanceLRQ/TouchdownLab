import * as THREE from 'three'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { MARS_BODY } from '@/core/bodies'
import { MarsTerrainField, defaultMarsConfig, type MarsRenderFrame } from '@/core/mars'
import { enuToThreeVector3, threeToEnuVector3 } from '../adapters'
import type { Viewport } from '../cameras'
import { FloatingOrigin } from '../floatingOrigin'
import { PostProcessingPipeline } from '../postprocessing'
import { createSceneContext, type RenderQuality, type SceneOptions } from '../scene'
import { MarsCameraRig, marsInsetMode, ORBITER_PAIR_DISTANCE_M, type MarsCameraMode, type MarsHudInsets } from './marsCameras'
import { MarsEffects } from './marsEffects'
import { MarsSkyAtmosphere, MARS_SUN } from './marsSky'
import { MarsWorld } from './marsWorld'
import { Tianwen1Model } from './tianwen1Model'

const capacity = 8192
const orbiterShadowRadiusM = 7.5

class MarsTrajectory {
  readonly group = new THREE.Group()
  readonly ribbon = new LineSegments2(new LineSegmentsGeometry(), new LineMaterial({
    vertexColors: true, linewidth: 2.6, transparent: true, opacity: .86, depthWrite: false, fog: false,
  }))
  readonly prediction = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({
    color: new THREE.Color(2, 1.27, .32), transparent: true, opacity: .9, depthWrite: false, fog: false,
  }))
  readonly marker = new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]),
    new THREE.PointsMaterial({ size: 15, sizeAttenuation: false, color: new THREE.Color(2, 2, 1),
      transparent: true, depthWrite: false, fog: false }))
  readonly orbiterMarker = new THREE.Points(this.marker.geometry, this.marker.material.clone())
  private readonly times = new Float64Array(capacity)
  private readonly start = new THREE.Vector3()
  private count = 0
  private profile?: MarsRenderFrame['predictedProfile']

  constructor() {
    this.marker.material.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
        float r = 2. * length(gl_PointCoord - .5);
        diffuseColor.a *= (1. - smoothstep(.24, .43, r)) + .45 * (1. - smoothstep(.05, .12, abs(r - .84)));
        #include <opaque_fragment>
      `)
    }
    this.orbiterMarker.material.onBeforeCompile = this.marker.material.onBeforeCompile
    this.orbiterMarker.material.color.setRGB(.24, 1.7, 2.2)
    this.orbiterMarker.material.size = 13
    this.orbiterMarker.visible = false
    this.ribbon.name = 'mars-flight-history'
    this.ribbon.geometry.setPositions(new Float32Array(capacity * 6))
    this.ribbon.geometry.setColors(new Float32Array(capacity * 6))
    this.ribbon.geometry.instanceCount = 0
    this.ribbon.frustumCulled = false
    this.prediction.name = 'mars-npc-prediction'
    this.group.add(this.ribbon, this.prediction, this.marker, this.orbiterMarker)
  }

  update(f: MarsRenderFrame) {
    const p = enuToThreeVector3(f.positionEnu, this.marker.position)
    const g = this.ribbon.geometry
    const { instanceStart, instanceEnd, instanceColorStart, instanceColorEnd } = g.attributes
    if (f.t === 0) this.count = 0
    while (this.count && this.times[this.count - 1] > f.t) this.count--
    const i = this.count - 1
    if (i >= 0) {
      this.start.fromBufferAttribute(instanceStart, i)
      instanceEnd.setXYZ(i, p.x, p.y, p.z)
      const color = f.chuteAttached ? [2.2, .72, .13] : f.throttle > 0 ? [.15, 1.65, .77]
        : f.heatFluxWpm2 > 35000 ? [2.1, .24, 1.3] : [.16, .88, 1.65]
      for (const attr of [instanceColorStart, instanceColorEnd]) attr.setXYZ(i, color[0], color[1], color[2])
      g.instanceCount = i + Number(this.start.distanceToSquared(p) > .0001)
      instanceEnd.needsUpdate = instanceColorEnd.needsUpdate = true
    } else g.instanceCount = 0
    if (this.count < capacity && (i < 0 || f.t - this.times[i] >= .25 && g.instanceCount > i)) {
      instanceStart.setXYZ(this.count, p.x, p.y, p.z)
      this.times[this.count++] = f.t
    }
    const profile = f.predictedProfile
    this.prediction.visible = profile.length > 1
    if (!this.prediction.visible || this.profile === profile) return
    this.profile = profile
    // NPC 只输出剩余大圆航程和高度。按当前进场方位还原垂直剖面，并将首点对准实飞位置。
    const r = MARS_BODY.equatorialRadius
    const bearing = new THREE.Vector3(p.x, 0, p.z).normalize()
    const points = profile.map(sample => {
      const angle = sample.remainingM / r
      const radial = r + sample.altitudeM
      return bearing.clone().multiplyScalar(radial * Math.sin(angle)).setY(radial * Math.cos(angle) - r)
    })
    const error = p.clone().sub(points[0])
    const span = Math.max(1, profile[0].remainingM)
    points.forEach((point, j) => point.addScaledVector(error, profile[j].remainingM / span))
    this.prediction.material.dashSize = span / 40
    this.prediction.material.gapSize = span / 60
    this.prediction.geometry.dispose()
    this.prediction.geometry = new THREE.BufferGeometry().setFromPoints(points)
    this.prediction.computeLineDistances()
  }

  dispose() {
    this.orbiterMarker.material.dispose()
    for (const item of [this.marker, this.prediction, this.ribbon]) {
      item.geometry.dispose()
      item.material.dispose()
    }
    this.group.clear()
  }
}

export class MarsSceneController {
  readonly model: Tianwen1Model
  readonly world: MarsWorld
  readonly sky = new MarsSkyAtmosphere()
  readonly cameras: MarsCameraRig
  readonly effects: MarsEffects
  readonly trajectory = new MarsTrajectory()
  private readonly viewport = { x: 0, y: 0, width: 1, height: 1 }
  private readonly context: ReturnType<typeof createSceneContext>
  private readonly pipeline: PostProcessingPipeline
  private readonly origin: FloatingOrigin
  private readonly fill: THREE.HemisphereLight
  private readonly fog = new THREE.FogExp2(0xe4b082)
  private readonly focus = new THREE.Vector3()
  private readonly scratch = new THREE.Vector3()
  private frame?: MarsRenderFrame
  private showTrajectory?: boolean
  private landedTrajectory?: boolean
  private disposed = false

  constructor(container: HTMLElement, terrain = new MarsTerrainField(defaultMarsConfig()), options?: SceneOptions) {
    this.context = createSceneContext(container, options)
    const { scene, renderer, shadowRig, sun } = this.context
    this.pipeline = new PostProcessingPipeline(renderer, scene)
    if (options?.initialQuality) this.pipeline.setQuality(options.initialQuality)
    this.world = new MarsWorld(terrain)
    this.model = new Tianwen1Model(terrain)
    this.effects = new MarsEffects(terrain, this.world.groundMesh)
    this.cameras = new MarsCameraRig(terrain, this.model)
    this.cameras.attachPointerControls(renderer.domElement)
    this.fill = scene.children.find(child => child instanceof THREE.HemisphereLight)!
    this.fill.color.setHex(0xffdcbb)
    this.fill.groundColor.setHex(0xc16b45)
    sun.color.setHex(0xfff2df)
    scene.environment = this.sky.reflections
    scene.fog = this.fog
    shadowRig.setConfig({ halfExtentMinM: 2.45, halfExtentMaxM: 35, lightDistanceM: 90,
      cameraNearM: .5, cameraFarM: 180, normalBiasTexels: .82, depthBias: -.000014, pcfRadius: 1 })
    shadowRig.setSunDirection(MARS_SUN)
    scene.add(this.world.group, this.model.group, this.effects.group, this.trajectory.group, this.sky.object)
    this.origin = new FloatingOrigin(scene)
    this.resize(container.clientWidth, container.clientHeight)
  }

  update(frame: MarsRenderFrame, wallDt = 0, inset?: HTMLCanvasElement, hudInsets?: MarsHudInsets) {
    this.frame = frame
    // 触地只重置一次，随后切换驶离阶段、机位或画中画都保留用户选择。
    if (frame.phase === 'TOUCHDOWN' || frame.phase === 'ROVER_EGRESS') this.landedTrajectory ??= false
    else this.landedTrajectory = undefined
    this.world.update(frame)
    this.model.update(frame)
    this.effects.update(frame)
    this.trajectory.update(frame)
    this.cameras.hudInsets = hudInsets
    const camera = this.cameras.update(frame, wallDt)
    const p = enuToThreeVector3(frame.positionEnu, this.focus)
    const { rover, chuteInflation, backshellDebris, orbiter } = frame
    const release = backshellDebris ? 1 - THREE.MathUtils.smoothstep(frame.t - backshellDebris.releasedAtS, 0, 3) : 0
    const closeup = this.cameras.mode === 'FOLLOW' || this.cameras.mode === 'AERO_CHUTE'
    const wide = Math.max(chuteInflation * (closeup ? 1 - this.cameras.chuteCloseup : 1), release)
    const span = p.distanceTo(enuToThreeVector3(rover.positionEnu, this.scratch))
    p.lerp(this.scratch, .5 * rover.rolloff)
    if (wide) {
      const q = frame.attitudeEnu
      p.addScaledVector(this.scratch.set(0, 1, 0).applyQuaternion(new THREE.Quaternion(q.x, q.z, -q.y, q.w)), 18 * wide)
    }
    const separation = orbiter ? p.distanceTo(this.model.orbiter.position) : Infinity
    if (separation <= ORBITER_PAIR_DISTANCE_M) {
      // 同框时用两器中点和半间距包住整副太阳翼，避免转姿中途离开阴影贴图。
      p.lerp(this.model.orbiter.position, .5)
      this.context.shadowRig.updateWindow(p, separation / 2 + orbiterShadowRadiusM)
    } else {
      this.context.shadowRig.update(p, 4 + 46 * wide + 5 * frame.legDeployRatio + span * rover.rolloff)
    }
    // 先在同一帧缓冲区拷贝小窗，再以主视口完整覆盖，避免额外 WebGL 上下文和同步读回。
    const drewInset = inset && this.renderInset(inset, inset.width, inset.height)
    this.draw(frame, camera, this.cameras.mode, this.viewport, 0, drewInset && !frame.backshellAttached && !rover.selfieCameraEnu)
  }

  /** 同一调用栈内重绘主视口并读回，避免为每帧保留 WebGL 绘图缓冲。 */
  capturePhoto() {
    if (!this.frame) return ''
    this.draw(this.frame, this.cameras.camera, this.cameras.mode, this.viewport, 0)
    return this.context.renderer.domElement.toDataURL('image/png')
  }

  private draw(frame: MarsRenderFrame, camera: THREE.PerspectiveCamera, mode: MarsCameraMode, viewport: Viewport, slot: number, reuseShadow = false) {
    const { scene, sun, shadowRig } = this.context
    const onboard = mode === 'ONBOARD' ? marsInsetMode(frame) : undefined
    const orbiterShadow = onboard === 'ORBITER' && frame.orbiter?.separated &&
      this.model.orbiter.position.distanceToSquared(this.model.lander.position) > ORBITER_PAIR_DISTANCE_M ** 2
    const half = sun.shadow.camera.right
    const autoShadow = sun.shadow.autoUpdate
    const { hda, plume } = this.effects
    const hdaVisible = hda.visible, plumeVisible = plume.visible
    const { group: track, marker, orbiterMarker } = this.trajectory
    const trackVisible = track.visible, markerVisible = marker.visible
    const tripod = this.model.selfieCamera, tripodVisible = tripod.visible
    try {
      if (mode === 'SELFIE') tripod.visible = false
      if (mode === 'ORBIT' || mode === 'SELFIE' || frame.phase === 'ROVER_EGRESS' ||
        mode === 'ONBOARD' && frame.manualSite.status !== 'AWAITING') hda.visible = false
      if (onboard === 'LCAM') plume.visible = false
      // 两器远离后，只有跟拍环绕器的视口需要覆盖其约 13 m 翼展的独立阴影窗口。
      if (orbiterShadow) shadowRig.updateWindow(this.model.orbiter.position, orbiterShadowRadiusM)
      // 航迹属于进入舱，不在跟拍环绕器的近景中叠加。
      track.visible = onboard !== 'ORBITER' && (this.landedTrajectory ?? this.showTrajectory ?? (mode === 'ORBIT'))
      marker.visible = mode === 'ORBIT'
      if (track.visible && marker.visible && frame.orbiter?.separated) {
        // 在浮动原点平移前按本视口换算像素间距。标记保留真实深度，由火星表面遮挡。
        orbiterMarker.position.copy(this.model.orbiter.position)
        const { x, y } = this.scratch.copy(marker.position).project(camera)
        const p = this.scratch.copy(orbiterMarker.position).project(camera)
        const gap = Math.hypot((p.x - x) * viewport.width, (p.y - y) * viewport.height) / 2
        orbiterMarker.visible = gap >= (marker.material.size + orbiterMarker.material.size) / 2 + 2
      }
      this.origin.render(camera, true, () => {
        // 动力下降时两视口的投影物与阴影窗口相同。只按主视口浮动原点重算采样矩阵。
        if (reuseShadow) {
          sun.shadow.autoUpdate = false
          sun.shadow.updateMatrices(sun)
        }
        const lighting = this.sky.update(camera, frame)
        sun.intensity = lighting.sunIntensity
        this.fill.intensity = lighting.skyIntensity
        this.fog.color.copy(lighting.fogColor)
        // 仰拍时仅有一层低空尘埃，不能把地表密度沿整段轨道距离积分。
        this.fog.density = mode === 'SURFACE'
          ? Math.min(lighting.fogDensity, (.26 + frame.dustOpacity * .57) / Math.max(frame.altitudeAglM, 1))
          : lighting.fogDensity
        scene.environmentIntensity = lighting.environment
        this.pipeline.renderViewport(slot, camera, viewport, { lightweight: slot === 1 })
      })
    } finally {
      sun.shadow.autoUpdate = autoShadow
      if (orbiterShadow) shadowRig.updateWindow(this.focus, half)
      hda.visible = hdaVisible
      plume.visible = plumeVisible
      track.visible = trackVisible
      marker.visible = markerVisible
      orbiterMarker.visible = false
      tripod.visible = tripodVisible
    }
  }

  /** 同一 WebGL 画布，CSS 像素，左下为原点。主视口与小窗使用独立的后处理缓冲。 */
  renderInset(viewport: Viewport): boolean
  renderInset(canvas: HTMLCanvasElement, width: number, height: number): boolean
  renderInset(target: Viewport | HTMLCanvasElement, width = 0, height = 0) {
    if (target instanceof HTMLCanvasElement) {
      const drawing = target.getContext('2d')
      if (!drawing || !width || !height) return false
      const renderer = this.context.renderer, source = renderer.domElement
      const scale = Math.min(1, source.width / width, source.height / height)
      const w = Math.floor(width * scale), h = Math.floor(height * scale), ratio = renderer.getPixelRatio()
      if (!this.renderInset({ x: 0, y: 0, width: w / ratio, height: h / ratio })) return false
      drawing.drawImage(source, 0, source.height - h, w, h, 0, 0, target.width, target.height)
      return true
    }
    const viewport = target
    if (!this.frame || viewport.width <= 0 || viewport.height <= 0) return false
    this.cameras.resizeInset(this.frame, viewport.width / viewport.height)
    this.draw(this.frame, this.cameras.insetCamera, this.cameras.insetMode, viewport, 1)
    return true
  }

  pickGroundPoint(clientX: number, clientY: number) {
    if (!this.frame) return
    const rect = this.context.renderer.domElement.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const x = (clientX - rect.left) / rect.width, y = (clientY - rect.top) / rect.height
    if (x < 0 || y < 0 || x > 1 || y > 1) return
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(2 * x - 1, 1 - 2 * y), this.cameras.camera)
    const hit = ray.intersectObject(this.world.groundMesh, false)[0]
    if (hit) return threeToEnuVector3(hit.point)
  }

  resize(width: number, height: number) {
    const view = this.viewport
    view.width = Math.max(1, width)
    view.height = Math.max(1, height)
    this.context.resize(view.width, view.height)
    this.cameras.resize(view.width, view.height)
  }

  setQuality(quality: RenderQuality) {
    this.context.setQuality(quality)
    this.pipeline.setQuality(quality)
  }

  setCameraMode(mode: MarsCameraMode) { this.cameras.setMode(mode) }
  getCameraMode() { return this.cameras.mode }
  swapInsetCamera() { this.cameras.swapInsetCamera() }
  resetView() { this.cameras.resetView() }
  applyViewInput(yaw: number, pitch: number, zoom: number) { this.cameras.applyViewInput(yaw, pitch, zoom) }
  setHdaOverlayVisible(visible: boolean) { this.effects.setHdaOverlayVisible(visible) }
  setTrajectoryVisible(visible: boolean) {
    this.showTrajectory = visible
    if (this.landedTrajectory !== undefined) this.landedTrajectory = visible
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.frame = undefined
    this.cameras.dispose()
    this.effects.dispose()
    this.model.dispose()
    this.world.dispose()
    this.trajectory.dispose()
    this.context.scene.environment = null
    this.sky.dispose()
    const { root } = this.origin
    root.clear()
    root.removeFromParent()
    this.pipeline.dispose()
    this.context.dispose()
  }
}
