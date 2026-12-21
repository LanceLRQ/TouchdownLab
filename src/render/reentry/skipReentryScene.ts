import * as THREE from 'three'
import { EARTH } from '@/core/constants'
import { SIZIWANG_LZ } from '@/core/reentry/change5Returner'
import type { SkipReentryRenderFrame } from '@/core/reentry/types'
import { enuToThreeVector3, preciseGeodeticOffsetEnu } from '../adapters'
import { CloudLayer } from '../clouds'
import { FloatingOrigin } from '../floatingOrigin'
import { Change5OrbiterModel } from '../lunar/change5OrbiterModel'
import { PostProcessingPipeline } from '../postprocessing'
import { createSceneContext, type SceneContext } from '../scene'
import { SkyAtmosphere } from '../sky'
import { WorldScenery } from '../world'
import { Change5ReturnerModel } from './change5ReturnerModel'
import { SkipReentryCameraRig, type SkipReentryCameraMode } from './skipReentryCameras'

// 让分离处的地球边缘与四子王旗同时向阳，保持地表、云影、月相共用同一光向。
const sunlight = new THREE.Vector3(-1, .66, .4).normalize()
const moon = new THREE.Vector3(-.404, .338, -.85).normalize()
const up = new THREE.Vector3(0, 1, 0)
const { smoothstep } = THREE.MathUtils

class FlightPath {
  readonly object = new THREE.Group()
  readonly history = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, opacity: .94, depthWrite: false, fog: false,
  }))
  readonly prediction = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({
    color: 0xffdd95, dashSize: 76000, gapSize: 42000, transparent: true, opacity: .88, depthWrite: false, fog: false,
  }))
  readonly marker = new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]),
    new THREE.PointsMaterial({ size: 6, sizeAttenuation: false, color: new THREE.Color(3, 2, 1), fog: false }))
  // 实飞每半秒固化一个点，最后一个点始终跟随返回器。
  private readonly positions = new THREE.BufferAttribute(new Float32Array(8192 * 3), 3).setUsage(THREE.DynamicDrawUsage)
  private readonly colors = new THREE.BufferAttribute(new Float32Array(8192 * 3), 3).setUsage(THREE.DynamicDrawUsage)
  private count = 0
  private lastSample = -Infinity
  private lastTime = -Infinity
  private profile?: SkipReentryRenderFrame['predictedProfile']

  constructor() {
    this.history.name = 'flight-history'
    this.prediction.name = 'npc-prediction'
    this.history.frustumCulled = this.prediction.frustumCulled = false
    this.history.geometry.setAttribute('position', this.positions).setAttribute('color', this.colors)
    this.history.geometry.setDrawRange(0, 0)
    this.object.add(this.history, this.prediction, this.marker)
  }

  update(frame: SkipReentryRenderFrame) {
    if (frame.t < this.lastTime) {
      this.count = 0
      this.lastSample = -Infinity
    }
    this.lastTime = frame.t
    const { x, y, z } = enuToThreeVector3(frame.positionEnu, this.marker.position)
    const i = this.count
    this.positions.setXYZ(i, x, y, z)
    if (frame.blackout) {
      if (frame.phase === 'SECOND_ENTRY') this.colors.setXYZ(i, 4.5, .76, .11)
      else this.colors.setXYZ(i, 2.2, .43, 4)
    } else this.colors.setXYZ(i, .12, 1.48, 2.5)
    if (frame.t - this.lastSample >= .5 && this.count < this.positions.count - 1) {
      this.lastSample = frame.t
      this.count++
    }
    this.positions.needsUpdate = this.colors.needsUpdate = true
    this.history.geometry.setDrawRange(0, i + 1)

    if (this.profile === frame.predictedProfile || !frame.predictedProfile.length && !this.profile?.length) {
      this.prediction.visible = frame.predictedProfile.length > 1
      return
    }
    this.profile = frame.predictedProfile
    const points = this.profile.map(p => {
      const offset = preciseGeodeticOffsetEnu(SIZIWANG_LZ, {
        latitude: p.latDeg, longitude: p.lonDeg, elevation: p.altitudeM,
      }, EARTH.equatorialRadius, EARTH.polarRadius)
      return new THREE.Vector3(offset.east, offset.up, -offset.north)
    })
    this.prediction.visible = points.length > 1
    this.prediction.geometry.dispose()
    this.prediction.geometry = new THREE.BufferGeometry().setFromPoints(points)
    if (this.prediction.visible) this.prediction.computeLineDistances()
  }

  dispose() {
    for (const line of [this.history, this.prediction, this.marker]) {
      line.geometry.dispose()
      line.material.dispose()
    }
    this.object.clear()
    this.profile = undefined
  }
}

function avoidancePlume() {
  const geometry = new THREE.LatheGeometry([[.29, 0], [.4, .46], [.56, 1.3], [.93, 3.7], [1.28, 6.4]]
    .map(([r, y]) => new THREE.Vector2(r, y)), 24)
  const colors = []
  for (let i = 0; i < geometry.attributes.position.count; i++) {
    const y = geometry.attributes.position.getY(i)
    const hot = 1 - smoothstep(y, 0, 1.3)
    colors.push(.5 + 3 * hot, 1 + 1.9 * hot, 2.6 - hot, (1 - y / 6.4) ** 3)
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4))
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ transparent: true, vertexColors: true,
    depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }))
  mesh.name = 'avoidance-plume'
  mesh.position.y = 5.04
  mesh.visible = false
  return mesh
}

export class SkipReentryScene {
  readonly world = new WorldScenery({ recoveryMode: 'RTLS', droneShipSite: null, targetSite: SIZIWANG_LZ }, sunlight)
  readonly sky = new SkyAtmosphere(sunlight)
  readonly clouds = new CloudLayer(sunlight)
  readonly returner = new Change5ReturnerModel()
  readonly orbiter = new Change5OrbiterModel()
  readonly cameras = new SkipReentryCameraRig()
  readonly trajectory = new FlightPath()
  private readonly plume = avoidancePlume()
  private readonly rescue = new THREE.SpotLight(0xfff1dc, 0, 54, .55, .52)
  private night = false
  private readonly context: SceneContext
  private readonly pipeline: PostProcessingPipeline
  private readonly origin: FloatingOrigin
  private readonly viewport = { x: 0, y: 0, width: 1, height: 1 }
  private readonly relative = new THREE.Vector3()
  private readonly radial = new THREE.Vector3()
  private readonly exhaust = new THREE.Vector3()
  private readonly burn = new THREE.Quaternion()
  private trajectoryVisible = true
  private disposed = false

  constructor(container: HTMLElement) {
    // 共用地球场景的 WebGL2、对数深度、AgX、环境光和上下文恢复。
    this.context = createSceneContext(container)
    const { scene, renderer } = this.context
    this.pipeline = new PostProcessingPipeline(renderer, scene)
    const { object, bus } = this.orbiter
    // 月轨交会模型还包含简化返回器、样品推杆和捕获爪。
    for (const child of object.children) child.visible = child === bus
    bus.getObjectByName('CE5_RETURNER')!.visible = false
    bus.add(this.plume)
    // 阴影窗口跟随 1.26 m 返回器，收窄深度范围以保留喷口和环带的接触阴影。
    this.context.shadowRig.setConfig({ halfExtentMinM: 2, halfExtentMaxM: 22, lightDistanceM: 40,
      cameraNearM: 1, cameraFarM: 80, depthBias: -.00001, pcfRadius: 1.2 })
    this.context.shadowRig.setSunDirection(sunlight)
    this.sky.setMoon({ visible: false, direction: moon, phaseLightDir: sunlight })
    scene.add(this.sky.object, this.clouds.object, this.world.object, this.returner.object, object, this.trajectory.object)
    this.rescue.name = 'skip-rescue-light'
    scene.add(this.rescue, this.rescue.target)
    this.origin = new FloatingOrigin(scene)
    renderer.domElement.style.touchAction = 'none'
    this.cameras.attachPointerControls(renderer.domElement)
    this.resize(container.clientWidth, container.clientHeight)
    this.setNightMode(false)
    this.trajectory.object.visible = false
  }

  setMode(mode: SkipReentryCameraMode) {
    this.cameras.setMode(mode)
    this.trajectory.object.visible = this.trajectoryVisible && mode === 'ORBIT'
  }

  setTrajectoryVisible(visible: boolean) {
    this.trajectoryVisible = visible
    this.trajectory.object.visible = visible && this.cameras.mode === 'ORBIT'
  }

  setNightMode(night: boolean) {
    this.night = night
    if (!night) this.rescue.intensity = 0
    this.context.setNightMode(night)
    this.world.setNightMode(night)
    this.sky.setNightMode(night)
    this.clouds.setNightMode(night)
  }

  setQuality(quality: 'high' | 'fast') {
    const value = quality === 'high' ? 'high' : 'balanced'
    this.context.setQuality(value)
    this.pipeline.setQuality(value)
  }

  resize(width: number, height: number) {
    this.viewport.width = Math.max(1, width)
    this.viewport.height = Math.max(1, height)
    this.context.resize(this.viewport.width, this.viewport.height)
    this.cameras.resize(this.viewport.width, this.viewport.height)
  }

  private updateOrbiter(frame: SkipReentryRenderFrame) {
    const { orbiter } = frame
    const { object, bus } = this.orbiter
    object.visible = !!orbiter && enuToThreeVector3(orbiter.relativePositionEnu, this.relative).length() < 5000
    this.plume.visible = object.visible && !!orbiter && orbiter.thrustN > 0
    if (!object.visible || !orbiter) return
    object.position.copy(this.returner.object.position).add(this.relative)
    // 分离前以对接面为参考，推开后绕本体中心转向，喷流背向规避速度。
    const deploy = smoothstep(this.relative.length(), 0, 6)
    bus.position.y = -1.57 - deploy * 1.91
    this.radial.copy(object.position)
    this.radial.y -= this.world.earthCenterY
    this.radial.normalize()
    object.quaternion.setFromUnitVectors(up, this.radial)
    if (orbiter.separated) {
      enuToThreeVector3(orbiter.relativeVelocityEnu, this.exhaust)
      if (this.exhaust.length() < 2) {
        // 点火前预先转向径向与轨道法向的角平分线。
        this.exhaust.crossVectors(this.radial, enuToThreeVector3(frame.velocityEnu, this.exhaust)).normalize().add(this.radial)
      }
      this.burn.setFromUnitVectors(up, this.exhaust.normalize().negate())
      object.quaternion.slerp(this.burn, smoothstep(frame.t, 20, 35))
    }
    this.plume.scale.y = .96 + .04 * Math.sin(frame.t * 29)
  }

  render(frame: SkipReentryRenderFrame, wallDt = 0, reducedMotion = false) {
    this.returner.update(frame)
    this.updateOrbiter(frame)
    this.world.update(frame.t)
    this.clouds.update(frame.t)
    this.sky.setMoon({ visible: frame.phase === 'KEPLER_ARC' || frame.phase === 'ORBITER_SEPARATION'
      || frame.phase === 'APPROACH_COAST' && frame.altitudeM > 200000 })
    this.trajectory.update(frame)
    this.trajectory.object.visible = this.trajectoryVisible && this.cameras.mode === 'ORBIT'
    const camera = this.cameras.update(frame, wallDt, reducedMotion)
    const { shadowRig, sun } = this.context
    const target = this.returner.object.position
    // 偏离标靶时仍照向舱体和伞衣之间，灯与目标共用浮动原点。
    const light = this.rescue
    light.intensity = this.night ? 2100 * (1 - smoothstep(frame.altitudeAglM, 900, 1500)) : 0
    if (light.intensity > 0) {
      light.position.set(target.x + 5, target.y + 18, target.z + 19)
      light.target.position.set(target.x, target.y + 6, target.z)
    }
    const distance = camera.position.distanceTo(target)
    sun.castShadow = distance < 100 || frame.altitudeAglM <= 600
    shadowRig.update(target, distance)
    this.clouds.updateForCamera(camera.position, this.world.earthCenterY)
    this.origin.render(camera, true, () => {
      this.sky.update(camera, true, this.world.earthCenterY)
      this.pipeline.renderViewport(0, camera, this.viewport)
    })
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.cameras.dispose()
    this.trajectory.dispose()
    this.orbiter.dispose()
    this.returner.dispose()
    this.world.dispose()
    this.clouds.dispose()
    this.sky.dispose()
    this.rescue.dispose()
    this.origin.root.clear()
    this.origin.root.removeFromParent()
    this.pipeline.dispose()
    this.context.dispose()
  }
}
