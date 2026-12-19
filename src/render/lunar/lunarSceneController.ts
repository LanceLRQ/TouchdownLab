import * as THREE from 'three'
import { MOON_BODY } from '@/core/bodies'
import { LUNAR_COARSE_CAMERA } from '@/core/lunar/lunarConstants'
import { isOrbitalLunarProfile, type LunarRenderFrame, type LunarStrategyGhost, type LunarTelemetrySample } from '@/core/lunar/types'
import { createFlatPadTerrain, type TerrainField } from '@/core/terrain'
import { PostProcessingPipeline } from '../postprocessing'
import type { RenderQuality } from '../quality'
import { createSceneContext, setSunShadowForAltitude, type SceneContext, type SceneOptions } from '../scene'
import { Change4Model } from './change4Model'
import { Change5OrbiterModel } from './change5OrbiterModel'
import { Change5StackModel } from './change5StackModel'
import { HdaVisualizer } from './hdaVisualizer'
import { aimDockingCamera, aimPadCamera, lunarCameraRange, LunarCameraRig, type LunarCameraMode } from './lunarCameras'
import { LunarPlume } from './lunarPlume'
import { LunarWorld } from './lunarWorld'

type TrailPoint = Pick<LunarTelemetrySample, 'position' | 'phase' | 't'>
const TRAIL_CAPACITY = 8192

type LunarPipeline = Pick<PostProcessingPipeline, 'renderViewport' | 'releaseSlotsFrom' | 'setQuality' | 'dispose'>
const localSun = new THREE.Vector3(-0.70, 0.34, -0.58).normalize()
const { x: sunEast, y: sunNorth, z: sunUp } = LUNAR_COARSE_CAMERA.sunDirection
const opticalSun = new THREE.Vector3(sunEast, sunUp, -sunNorth).normalize()

export interface LunarSceneOptions extends SceneOptions {
  modelUrl?: string
}

export type LunarInsetCameraMode = 'LCAM' | 'ORBIT_3D' | 'PAD_LOOKBACK' | 'DOCKING_OPTICAL'
export interface LunarOrbitInsetAngles { azimuth: number; elevation: number; zoom?: number }

export class LunarSceneController {
  readonly lander = new Change4Model()
  private orbiter?: Change5OrbiterModel
  private readonly orbiterMarker = new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]),
    new THREE.PointsMaterial({ color: 0x62c9ff, size: 8, sizeAttenuation: false, toneMapped: false }))
  private stack?: Change5StackModel
  model: Change4Model | Change5StackModel = this.lander
  readonly world = new LunarWorld()
  readonly plume = new LunarPlume({ getAssetNozzlePose: name => this.model.getAssetNozzlePose(name) })
  readonly hda = new HdaVisualizer()
  readonly cameras: LunarCameraRig
  // Neutral light reflected by the regolith gives the foil a horizon to reflect.
  // The sky stays black. This linear radiance map is used only for material lighting.
  private readonly reflections: THREE.DataTexture
  private readonly focus = new THREE.Vector3()
  private terrain: TerrainField = createFlatPadTerrain()
  private fullDescent = false
  private readonly anchor = new THREE.Vector3()
  private frame?: LunarRenderFrame
  private readonly insetCamera = new THREE.PerspectiveCamera()
  private inset?: { target: THREE.WebGLRenderTarget; pixels: Uint8Array; image: ImageData }
  private lastInset?: LunarOrbitInsetAngles & Pick<LunarRenderFrame, 't' | 'phase' | 'vehicle'> & {
    mode: LunarInsetCameraMode; time: number; width: number; height: number
  }
  private trajectoryVisible = true
  private readonly circular = new THREE.LineLoop(new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0x82cfff, transparent: true, opacity: .62, depthWrite: false, toneMapped: false }))
  private readonly transfer = new THREE.LineLoop(new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0xffb24e, transparent: true, opacity: .81, depthWrite: false, toneMapped: false }))
  private readonly marker = new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]),
    new THREE.PointsMaterial({ color: 0xffffff, size: 6, sizeAttenuation: false, toneMapped: false }))
  private readonly trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.64, depthWrite: false,
  }))
  private readonly trailPositions = new THREE.Float32BufferAttribute(new Float32Array(TRAIL_CAPACITY * 3), 3).setUsage(THREE.DynamicDrawUsage)
  private readonly trailColors = new THREE.Float32BufferAttribute(new Float32Array(TRAIL_CAPACITY * 3), 3).setUsage(THREE.DynamicDrawUsage)
  private readonly trailSamples: TrailPoint[] = []

  constructor(private readonly context: SceneContext,
    private readonly pipeline: LunarPipeline = new PostProcessingPipeline(context.renderer, context.scene)) {
    this.cameras = new LunarCameraRig({ getLandingCameraPose: () => this.model.getLandingCameraPose() }, context.renderer.domElement)
    const radiance = new Uint8Array(64 * 32 * 4)
    for (let y = 0; y < 32; y++) {
      const belowHorizon = (15.5 - y) / 16
      for (let x = 0; x < 64; x++) {
        const azimuth = (x / 64 - 0.5) * 2 * Math.PI
        const sunward = 0.5 + 0.5 * (localSun.x * Math.cos(azimuth) + localSun.z * Math.sin(azimuth))
        const value = belowHorizon > 0 ? (26 + 22 * sunward) * (0.68 + 0.32 * belowHorizon) : 0
        radiance.set([value, value * 0.97, value * 0.90, 255], (y * 64 + x) * 4)
      }
    }
    this.reflections = new THREE.DataTexture(radiance, 64, 32)
    this.reflections.mapping = THREE.EquirectangularReflectionMapping
    this.reflections.magFilter = this.reflections.minFilter = THREE.LinearFilter
    this.reflections.needsUpdate = true
    context.setLightingProfile('DEEP_SPACE', {
      sunDirection: localSun,
      sunIntensity: 3.45, fillIntensity: 0.045, environmentIntensity: 0.025,
    })
    context.scene.environment = this.reflections
    context.scene.environmentIntensity = 0.62
    context.shadowRig.setConfig({
      halfExtentMinM: 8, halfExtentMaxM: 55, lightDistanceM: 240,
      cameraNearM: 1, cameraFarM: 480, normalBiasTexels: 0.8, depthBias: -0.00012, pcfRadius: 0.80,
    })
    this.model.object.add(this.plume.object)
    this.circular.name = 'lunar-circular-orbit'
    this.transfer.name = 'lunar-transfer-orbit'
    this.marker.name = 'lunar-lander-marker'
    this.circular.frustumCulled = this.transfer.frustumCulled = false
    this.orbiterMarker.visible = false
    this.orbiterMarker.name = 'CE5_ORBITER_MARKER'
    context.scene.add(this.orbiterMarker, this.circular, this.transfer, this.marker)
    this.trail.name = 'lunar-descent-trail'
    this.trail.renderOrder = 1
    this.trail.frustumCulled = false
    this.trail.geometry.setAttribute('position', this.trailPositions).setAttribute('color', this.trailColors).setDrawRange(0, 0)
    context.scene.add(this.trail, this.world.object, this.model.object, this.hda.object, this.plume.dust)
  }

  setTerrain(terrain: TerrainField): void {
    if (this.terrain === terrain) return
    this.terrain = terrain
    this.hda.setGroundGeometry(this.world.setTerrain(terrain))
    this.hda.reset()
    this.context.shadowRig.invalidate()
  }

  render(frame: LunarRenderFrame, wallDt?: number): void {
    const model = frame.vehicle === 'CHANGE5' ? (this.stack ??= new Change5StackModel()) : this.lander
    if (model !== this.model) {
      this.model.object.removeFromParent()
      this.model = model
      model.object.add(this.plume.object)
      this.context.scene.add(model.object)
      this.reset()
    }
    this.frame = frame
    const fullDescent = isOrbitalLunarProfile(frame.profile)
    if (fullDescent !== this.fullDescent) {
      this.fullDescent = fullDescent
      this.world.setCurvedHorizon(fullDescent)
      this.context.shadowRig.setSunDirection(fullDescent ? opticalSun : localSun)
    }
    const { x, y, z } = frame.position
    const anchor = this.anchor.set(x, z, -y)
    if (anchor.lengthSq() <= 20_000 ** 2) anchor.set(0, 0, 0)
    this.world.object.position.copy(anchor).negate()
    this.hda.object.position.copy(this.world.object.position)
    this.plume.dust.position.copy(this.world.object.position)
    if (frame.rendezvous) {
      if (!this.orbiter) {
        this.orbiter = new Change5OrbiterModel()
        this.context.scene.add(this.orbiter.object)
      }
      this.orbiter.update(frame.rendezvous)
      this.orbiter.object.position.sub(anchor)
      this.orbiterMarker.position.copy(this.orbiter.object.position)
    }
    if (this.orbiter) this.orbiter.object.visible = !!frame.rendezvous
    this.model.update(frame)
    this.model.object.position.sub(anchor)
    const plumeMount = (frame.ascent || frame.rendezvous) && model instanceof Change5StackModel ? model.ascenderGroup : model.object
    if (this.plume.object.parent !== plumeMount) plumeMount.add(this.plume.object)
    this.marker.position.set(x, z, -y).sub(anchor)
    this.plume.update(frame, this.terrain)
    this.hda.update(frame, this.terrain)
    this.cameras.update(frame, this.terrain, anchor, this.hda.showingGhosts, wallDt)
    if (fullDescent) this.updateTrajectory(frame)
    const shadowAltitude = fullDescent ? frame.sphericalAltitudeM ?? frame.altitudeM : frame.altitudeM
    setSunShadowForAltitude(this.context.sun, fullDescent ? shadowAltitude : 0)
    const views = this.cameras.getActiveCameras()
    for (const [slot, view] of views.entries()) {
      const { camera, viewport, mode } = view
      this.trail.visible = (!frame.rendezvous || mode === 'ORBIT') && fullDescent && this.trajectoryVisible && (mode === 'FOLLOW' || mode === 'SURFACE' || mode === 'ORBIT')
      this.circular.visible = this.transfer.visible = this.trail.visible && !!frame.referenceOrbits
      this.marker.visible = this.trail.visible && mode === 'ORBIT' && camera.near >= 1000
      this.orbiterMarker.visible = this.marker.visible && !!frame.rendezvous
      if (this.orbiter) this.orbiter.bus.visible = mode !== 'DOCKING_OPTICAL'
      this.world.update(camera)
      this.model.object.visible = mode !== 'HEATMAP'
      this.hda.setGroundOpacity(mode === 'HEATMAP' ? 0.53 : 0.085 + 0.39 * THREE.MathUtils.smoothstep(frame.altitudeM, 4, 32))
      if (this.context.sun.castShadow) {
        const groundView = mode === 'LCAM' || mode === 'HEATMAP'
        this.focus.set(x, groundView ? this.terrain.heightAt(x, y) : z - Math.min(frame.altitudeM * 0.45, 3), -y).sub(anchor)
        this.context.shadowRig.update(this.focus, camera.position.distanceTo(this.focus))
        this.context.renderer.shadowMap.needsUpdate = true
      }
      this.pipeline.renderViewport(slot, camera, viewport, { lightweight: mode === 'LCAM' })
    }
    this.model.object.visible = true
    this.pipeline.releaseSlotsFrom(views.length)
  }

  pickGroundPoint(clientX: number, clientY: number): { x: number; y: number } | undefined {
    const ground = this.world.groundMesh
    if (!ground || !this.frame) return
    const rect = this.context.renderer.domElement.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const views = this.cameras.getActiveCameras()
    const { camera, viewport } = views[0]
    const width = Math.max(...views.map(v => v.viewport.x + v.viewport.width))
    const height = Math.max(...views.map(v => v.viewport.y + v.viewport.height))
    const x = ((clientX - rect.left) / rect.width * width - viewport.x) / viewport.width
    const y = ((1 - (clientY - rect.top) / rect.height) * height - viewport.y) / viewport.height
    if (x < 0 || x > 1 || y < 0 || y > 1) return
    camera.updateMatrixWorld()
    ground.updateWorldMatrix(true, false)
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(2 * x - 1, 2 * y - 1), camera)
    const point = ray.intersectObject(ground, false)[0]?.point
    if (!point) return
    point.add(this.anchor)
    return { x: point.x, y: -point.z }
  }

  renderCameraInset(canvas: HTMLCanvasElement, mode: LunarInsetCameraMode, angles: LunarOrbitInsetAngles): boolean {
    const frame = this.frame
    if (!frame || !canvas.isConnected || !canvas.clientWidth || !canvas.clientHeight) return false
    const time = performance.now(), last = this.lastInset
    const { width, height } = canvas
    const { t, phase, vehicle } = frame
    if (last?.mode === mode && last.phase === phase && last.vehicle === vehicle && last.width === width && last.height === height
      && last.azimuth === angles.azimuth && last.elevation === angles.elevation && last.zoom === angles.zoom
      && (last.t === t || time - last.time < 33)) return false
    const drawing = canvas.getContext('2d')
    if (!drawing) return false
    if (this.inset && (this.inset.target.width !== width || this.inset.target.height !== height)) {
      this.inset.target.dispose()
      this.inset = undefined
    }
    const { target, pixels, image } = this.inset ??= {
      target: new THREE.WebGLRenderTarget(width, height, { colorSpace: THREE.SRGBColorSpace }),
      pixels: new Uint8Array(width * height * 4), image: drawing.createImageData(width, height),
    }
    const camera = this.insetCamera, globe = mode === 'ORBIT_3D'
    camera.aspect = width / height
    if (globe) {
      const centre = new THREE.Vector3(0, -MOON_BODY.equatorialRadius, 0).sub(this.anchor)
      camera.position.setFromSphericalCoords(5_600_000 * (angles.zoom ?? 1), Math.PI / 2 - angles.elevation, angles.azimuth).add(centre)
      camera.up.set(0, 1, 0)
      camera.lookAt(centre)
      camera.fov = 40
      camera.near = 1000
      camera.far = 10_000_000
    } else if (mode === 'DOCKING_OPTICAL' && frame.rendezvous) {
      aimDockingCamera(camera, frame, this.anchor, angles.azimuth, angles.elevation, angles.zoom ?? 1)
    } else if (mode === 'PAD_LOOKBACK' && frame.ascent) {
      aimPadCamera(camera, frame, this.terrain, this.anchor, angles.azimuth, angles.elevation, angles.zoom ?? 1)
    } else {
      const { position, direction, up } = this.model.getLandingCameraPose()
      const { near, far, high } = lunarCameraRange(frame)
      camera.position.copy(position)
      camera.up.copy(up)
      camera.lookAt(new THREE.Vector3().addVectors(position, direction))
      camera.rotateY(angles.azimuth)
      camera.rotateX(angles.elevation)
      camera.fov = (56 - 12 * high) * (angles.zoom ?? 1)
      camera.near = near
      camera.far = far
    }
    camera.updateProjectionMatrix()

    const { renderer, scene } = this.context
    const previous = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel()
    const autoClear = renderer.autoClear, shadows = renderer.shadowMap.enabled
    const tracks = [this.circular, this.transfer, this.trail, this.marker]
    if (frame.rendezvous) tracks.push(this.orbiterMarker)
    const objects = [...tracks, this.model.object, this.hda.object]
    if (this.orbiter) objects.push(this.orbiter.bus)
    const visible = objects.map(object => object.visible)
    const depthTest = tracks.map(track => track.material.depthTest)
    const markerOrder = this.marker.renderOrder
    try {
      // At this distance even perilune can project inside the lunar limb. Keep the full pass legible.
      for (const track of tracks) {
        track.visible = globe
        track.material.depthTest = false
      }
      this.marker.renderOrder = 2
      this.model.object.visible = mode === 'PAD_LOOKBACK' || mode === 'DOCKING_OPTICAL'
      if (this.orbiter) this.orbiter.bus.visible = mode !== 'DOCKING_OPTICAL'
      this.hda.object.visible = false
      renderer.autoClear = true
      renderer.shadowMap.enabled = false
      this.world.update(camera)
      renderer.setRenderTarget(target)
      renderer.render(scene, camera)
      renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels)
    } finally {
      renderer.setRenderTarget(previous, face, mip)
      renderer.autoClear = autoClear
      renderer.shadowMap.enabled = shadows
      objects.forEach((object, i) => { object.visible = visible[i] })
      tracks.forEach((track, i) => { track.material.depthTest = depthTest[i] })
      this.marker.renderOrder = markerOrder
      this.world.update(this.cameras.getActiveCameras().at(-1)!.camera)
    }
    const stride = width * 4
    for (let row = 0; row < height; row++) {
      image.data.set(pixels.subarray(row * stride, (row + 1) * stride), (height - 1 - row) * stride)
    }
    drawing.putImageData(image, 0, 0)
    this.lastInset = { mode, time, t, phase, vehicle, width, height, ...angles }
    return true
  }

  private updateTrajectory(frame: LunarRenderFrame): void {
    const telemetry = frame.trajectory
    // Subtract in double precision, before converting the line vertices to GPU floats.
    const anchor = this.anchor
    if (frame.referenceOrbits) {
      for (const key of ['circular', 'transfer'] as const) {
        const points = frame.referenceOrbits[key], geometry = this[key].geometry
        if (geometry.getAttribute('position')?.count !== points.length) {
          geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(points.length * 3), 3).setUsage(THREE.DynamicDrawUsage))
        }
        const vertices = geometry.getAttribute('position')
        for (let i = 0; i < points.length; i++) {
          const { x, y, z } = points[i]
          vertices.setXYZ(i, x - anchor.x, z - anchor.y, -y - anchor.z)
        }
        vertices.needsUpdate = true
      }
    }
    const samples = telemetry ?? this.trailSamples
    if (!telemetry) {
      const previous = samples.at(-1)
      if (previous && frame.t < previous.t) this.trailSamples.length = 0
      if (!previous || frame.t < previous.t || frame.t - previous.t >= 0.5) {
        this.trailSamples.push({ t: frame.t, phase: frame.phase, position: frame.position })
      }
    }
    const history = samples.length - Number(samples.at(-1)?.t === frame.t)
    const stride = Math.max(1, Math.ceil(history / (TRAIL_CAPACITY - 1)))
    let count = 0
    for (let i = 0; ; i += stride) {
      const { phase, position: { x, y, z } } = i < history ? samples[i] : frame
      const braking = phase === 'MAIN_BRAKING' || phase === 'PITCH_UP'
      this.trailPositions.setXYZ(count, x - anchor.x, z - anchor.y, -y - anchor.z)
      this.trailColors.setXYZ(count, braking ? 0.78 : 0.12, braking ? 0.48 : 0.67, braking ? 0.20 : 0.71)
      count++
      if (i >= history) break
    }
    this.trailPositions.needsUpdate = this.trailColors.needsUpdate = true
    this.trail.geometry.setDrawRange(0, count)
  }

  setTrajectoryVisible(visible: boolean): void {
    this.trajectoryVisible = visible
    if (!visible) this.trail.visible = this.circular.visible = this.transfer.visible = this.marker.visible = false
  }

  setStrategyGhosts(ghosts: readonly LunarStrategyGhost[]): void {
    this.hda.setStrategyGhosts(ghosts, this.terrain)
  }

  setHdaOverlayVisible(visible: boolean): void { this.hda.object.visible = visible }

  resetView(): void { this.cameras.reset() }

  applyViewInput(yawDeltaRad: number, pitchDeltaRad: number, zoomDelta: number): void {
    this.cameras.applyViewInput(yawDeltaRad, pitchDeltaRad, zoomDelta)
  }

  setReducedMotion(reduced: boolean): void { this.cameras.setReducedMotion(reduced) }

  setCameraMode(mode: LunarCameraMode): void { this.cameras.setMode(mode) }

  resize(width: number, height: number): void {
    this.context.resize(width, height)
    this.cameras.resize(width, height)
  }

  setQuality(quality: RenderQuality): void {
    this.context.setQuality(quality)
    this.pipeline.setQuality(quality)
  }

  reset(): void {
    this.frame = this.lastInset = undefined
    this.hda.reset()
    this.resetView()
    this.trailSamples.length = 0
    this.trail.geometry.setDrawRange(0, 0)
    this.context.shadowRig.invalidate()
  }

  dispose(): void {
    this.inset?.target.dispose()
    for (const line of [this.trail, this.circular, this.transfer, this.marker, this.orbiterMarker]) {
      line.geometry.dispose()
      line.material.dispose()
      line.removeFromParent()
    }
    this.cameras.dispose()
    this.pipeline.dispose()
    this.plume.dispose()
    this.lander.dispose()
    this.stack?.dispose()
    this.orbiter?.dispose()
    this.world.dispose()
    this.hda.dispose()
    this.context.scene.environment = null
    this.reflections.dispose()
    this.context.dispose()
  }
}

export function createLunarSceneController(container: HTMLElement, options?: LunarSceneOptions): LunarSceneController {
  const context = createSceneContext(container, options)
  let controller: LunarSceneController | undefined
  let pipeline: PostProcessingPipeline | undefined
  try {
    pipeline = new PostProcessingPipeline(context.renderer, context.scene)
    if (options?.initialQuality) pipeline.setQuality(options.initialQuality)
    controller = new LunarSceneController(context, pipeline)
    controller.resize(Math.max(1, container.clientWidth), Math.max(1, container.clientHeight))
    if (options?.modelUrl) void controller.lander.loadGlb(options.modelUrl)
    return controller
  } catch (error) {
    if (controller) controller.dispose()
    else {
      pipeline?.dispose()
      context.dispose()
    }
    throw error
  }
}
