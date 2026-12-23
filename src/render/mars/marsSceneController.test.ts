// @vitest-environment jsdom
import * as THREE from 'three'
import { expect, it, vi } from 'vitest'
import { defaultMarsConfig, MarsTerrainField } from '@/core/mars'
import { WORLD_OFFSET_UNIFORM } from '../floatingOrigin'
import { marsFrame } from './marsFrame.fixture'
import { MarsSceneController } from './marsSceneController'

const gpu = vi.hoisted(() => ({
  draw: vi.fn(), quality: vi.fn(), dispose: vi.fn(), disposeRenderer: vi.fn(), resize: vi.fn(),
}))
vi.mock('three', async importOriginal => {
  const three = await importOriginal<typeof import('three')>()
  return {
    ...three,
    WebGLRenderer: class {
      domElement = document.createElement('canvas')
      shadowMap = {}
      forceContextLoss = vi.fn()
      dispose = gpu.disposeRenderer
      setPixelRatio = vi.fn()
      getPixelRatio = () => 1
      setSize = gpu.resize
    },
    PMREMGenerator: class {
      fromScene() { return new three.WebGLRenderTarget() }
      dispose() {}
    },
  }
})
vi.mock('../postprocessing', () => ({
  PostProcessingPipeline: class {
    renderViewport = gpu.draw
    setQuality = gpu.quality
    dispose = gpu.dispose
  },
}))

const hover = marsFrame({ phase: 'HOVER_HDA', t: 350, positionEnu: { x: 3, y: -7, z: 100 },
  heatshieldAttached: false, backshellAttached: false, legDeployRatio: 1, throttle: .45, scanProgress: .55 })
const inset = { x: 900, y: 50, width: 480, height: 270 }

it('实飞轨迹分段着色，NPC 预测对齐，动态阴影随开伞与抛罩收放，回拨移除未来航段', () => {
  const scene = new MarsSceneController(document.createElement('div'))
  const { trajectory, world } = scene
  const sun = world.group.parent!.children.find(item => item instanceof THREE.DirectionalLight)!
  const { ribbon, prediction } = trajectory
  scene.setCameraMode('ORBIT')
  gpu.draw.mockImplementationOnce((_: number, camera: THREE.Camera) => {
    expect(camera.position.length()).toBe(0)
    expect(WORLD_OFFSET_UNIFORM.value.length()).toBeGreaterThan(1e6)
    expect(trajectory.group.visible && trajectory.marker.visible).toBe(true)
  })
  scene.update(marsFrame())
  expect(sun.shadow.camera.right).toBeLessThan(4)
  expect(WORLD_OFFSET_UNIFORM.value.length()).toBe(0)
  const entry = marsFrame({ t: 100, positionEnu: { x: 45000, y: -100, z: 52000 }, heatFluxWpm2: 430000,
    predictedProfile: [{ t: 100, speedMps: 4200, altitudeM: 52500, remainingM: 45000 }, hover] })
  scene.update(entry)
  expect(prediction.visible && prediction.material.isLineDashedMaterial).toBe(true)
  expect(new THREE.Vector3().fromBufferAttribute(prediction.geometry.attributes.position, 0)).toEqual(trajectory.marker.position)
  expect(prediction.geometry.attributes.lineDistance.getX(1)).toBeGreaterThan(45000)
  scene.update(marsFrame({ phase: 'PARACHUTE_DESCENT', t: 239, positionEnu: { x: 920, y: 5, z: 7100 },
    chuteAttached: true, chuteInflation: 1, chuteTimeS: 232, mortarCapEjected: true }))
  expect(sun.shadow.camera.right).toBeGreaterThan(20)
  scene.setCameraMode('FOLLOW')
  const detail = marsFrame({ phase: 'HEATSHIELD_JETTISON', t: 265, positionEnu: { x: 920, y: 5, z: 5100 },
    chuteAttached: true, chuteInflation: 1, chuteTimeS: 232, heatshieldAttached: false, legDeployRatio: .5,
    heatshieldDebris: { kind: 'HEATSHIELD', releasedAtS: 253, positionEnu: { x: 910, y: 0, z: 4900 },
      velocityEnu: { x: 1, y: 1, z: -120 }, releaseAttitudeEnu: { x: 0, y: 0, z: 0, w: 1 } } })
  scene.update(detail, 0, undefined, { top: 58, bottom: 200 })
  expect(scene.cameras.hudInsets?.bottom).toBe(200)
  expect(sun.shadow.camera.right).toBeLessThan(9)
  scene.update(hover)
  expect(sun.shadow.camera.right).toBeGreaterThan(4)
  expect(sun.shadow.camera.right).toBeLessThan(9)
  expect(ribbon.geometry.instanceCount).toBe(4)
  const colors = ribbon.geometry.attributes.instanceColorStart
  expect(colors.getZ(0)).toBeGreaterThan(colors.getY(0))
  expect(colors.getX(1)).toBeGreaterThan(colors.getX(3))
  expect(colors.getY(3)).toBeGreaterThan(colors.getX(3))
  scene.setTrajectoryVisible(false)
  gpu.draw.mockImplementationOnce(() => expect(trajectory.group.visible).toBe(false))
  scene.update(entry)
  expect(ribbon.geometry.instanceCount).toBe(1)
  scene.update(marsFrame({ t: 0 }))
  scene.update({ ...hover, t: 0, profile: 'TW1_HOVER_HDA' })
  expect(ribbon.geometry.instanceCount).toBe(0)
  scene.dispose()
}, 20000)

it('环绕器全景标记按主副视口投影分开显示，切镜、隐藏航迹与回拨时无残留', () => {
  const scene = new MarsSceneController(document.createElement('div'))
  scene.resize(1280, 720)
  scene.setCameraMode('ORBIT')
  const { marker, orbiterMarker } = scene.trajectory
  const orbiter = { separated: true, positionEnu: { x: 200000, y: 0, z: 125000 },
    velocityEnu: { x: -4500, y: 0, z: 0 }, thrustN: 0, burnDirectionEnu: { x: 0, y: 0, z: 1 } }
  const far = marsFrame({ profile: 'TW1_ORBIT_SEP', phase: 'ENTRY_COAST', t: 600, orbiter })
  const stack = { ...far, t: 12, phase: 'ORBIT_APPROACH' as const, orbiter: { ...orbiter, separated: false } }
  const view = { ...inset, width: 1280, height: 720 }
  const visible: boolean[] = []
  gpu.draw.mockImplementation(() => visible.push(orbiterMarker.visible))
  scene.update(stack)
  scene.update({ ...far, t: 20, orbiter: { ...orbiter, positionEnu: { ...orbiter.positionEnu, x: 3 } } })
  scene.update(far)
  expect(visible).toEqual([false, false, true])
  expect(orbiterMarker.position).toEqual(scene.model.orbiter.position)
  expect(orbiterMarker.material.color).not.toEqual(marker.material.color)
  expect(orbiterMarker.material.depthTest).toBe(true)
  expect(orbiterMarker.material.depthWrite).toBe(false)
  expect(orbiterMarker.visible).toBe(false)
  const sun = scene.world.group.parent!.children.find(item => item instanceof THREE.DirectionalLight)!
  const target = sun.target.position.clone(), half = sun.shadow.camera.right
  // 分离约 13 秒后，环绕器中心距进入舱约 11.4 m，整个翼展仍在两器同框范围内。
  const near = { ...far, t: 28, phase: 'ORBITER_SEPARATION' as const, orbiter: {
    ...orbiter, positionEnu: { ...far.positionEnu, z: far.positionEnu.z + 8.45 },
  } }
  scene.update(near)
  for (const [body, radius] of [[scene.model.orbiter, 6.7], [scene.model.lander, 2.3]] as const) {
    expect(sun.target.position.distanceTo(body.position) + radius).toBeLessThan(sun.shadow.camera.right)
  }
  scene.update(far)
  scene.setTrajectoryVisible(true)
  gpu.draw.mockImplementationOnce(() => {
    expect(scene.trajectory.group.visible).toBe(false)
    expect(sun.target.position.distanceTo(scene.model.orbiter.position)).toBeLessThan(.02)
    expect(sun.shadow.camera.right).toBeGreaterThan(6.4)
    expect(orbiterMarker.visible).toBe(false)
  })
  scene.renderInset(inset)
  expect(sun.target.position).toEqual(target)
  expect(sun.shadow.camera.right).toBe(half)
  scene.swapInsetCamera()
  scene.update(far)
  scene.renderInset(inset)
  scene.renderInset(view)
  expect(visible.slice(-3)).toEqual([false, false, true])
  scene.setTrajectoryVisible(false)
  scene.renderInset(view)
  scene.setTrajectoryVisible(true)
  scene.update(stack)
  scene.renderInset(view)
  scene.update(marsFrame())
  scene.renderInset(view)
  expect(visible.slice(-5)).toEqual([false, false, false, false, false])
  const release = vi.spyOn(orbiterMarker.material, 'dispose')
  const shared = vi.spyOn(marker.geometry, 'dispose')
  scene.dispose()
  expect(release).toHaveBeenCalledOnce()
  expect(shared).toHaveBeenCalledOnce()
}, 20000)

it('真实 DEM 拾取、主副相机互换与图层还原，资源重复释放安全', () => {
  vi.clearAllMocks()
  const root = document.createElement('div')
  const terrain = new MarsTerrainField(defaultMarsConfig())
  const scene = new MarsSceneController(root, terrain)
  const { effects, cameras } = scene
  const canvas = root.querySelector('canvas')!
  canvas.getBoundingClientRect = () => new DOMRect(15, 27, 720, 450)
  scene.resize(1440, 900)
  scene.setQuality('balanced')
  expect(gpu.quality).toHaveBeenCalledWith('balanced')
  expect(gpu.resize).toHaveBeenLastCalledWith(1440, 900, true)
  expect(scene.pickGroundPoint(375, 252)).toBeUndefined()
  expect(scene.renderInset(inset)).toBe(false)
  const views: boolean[][] = []
  gpu.draw.mockImplementation(() => views.push([effects.hda.visible, effects.plume.visible]))
  scene.setCameraMode('HAZARDS')
  scene.update(hover)
  const hit = scene.pickGroundPoint(375, 252)!
  expect(hit.x).toBeCloseTo(3)
  expect(hit.y).toBeCloseTo(-7)
  expect(hit.z).toBeCloseTo(terrain.heightAt(3, -7), 2)
  expect(scene.pickGroundPoint(14, 252)).toBeUndefined()
  expect(scene.renderInset(inset)).toBe(true)
  expect(gpu.draw).toHaveBeenLastCalledWith(1, cameras.insetCamera, inset, { lightweight: true })
  const lens = cameras.insetCamera.position.clone()
  scene.swapInsetCamera()
  scene.update(hover)
  expect(scene.getCameraMode()).toBe('ONBOARD')
  expect(cameras.camera.position).toEqual(lens)
  expect(cameras.camera.aspect).toBe(1.6)
  expect(cameras.insetCamera.aspect).toBeCloseTo(16 / 9)
  scene.renderInset(inset)
  expect(views).toEqual([[true, true], [false, false], [false, false], [true, true]])
  scene.update({ ...hover, manualSite: { ...hover.manualSite, status: 'AWAITING' } })
  expect(views.at(-1)).toEqual([true, false])
  scene.swapInsetCamera()
  expect(scene.getCameraMode()).toBe('HAZARDS')
  scene.setHdaOverlayVisible(false)
  scene.update(hover)
  expect(views.at(-1)).toEqual([false, true])
  gpu.draw.mockImplementationOnce(() => { throw new Error('render failure') })
  expect(() => scene.renderInset(inset)).toThrow('render failure')
  expect(effects.plume.visible).toBe(true)
  expect(effects.hda.visible).toBe(false)
  expect(WORLD_OFFSET_UNIFORM.value.length()).toBe(0)
  const pip = document.createElement('canvas')
  const drawImage = vi.fn()
  Object.defineProperty(pip, 'getContext', { value: () => ({ drawImage }) })
  gpu.draw.mockClear()
  const sun = scene.world.group.parent!.children.find(item => item instanceof THREE.DirectionalLight)!
  const shadowPasses: boolean[] = []
  gpu.draw.mockImplementation(() => shadowPasses.push(sun.shadow.autoUpdate))
  scene.update(hover, .016, pip)
  expect(shadowPasses).toEqual([true, false])
  expect(sun.shadow.autoUpdate).toBe(true)
  expect(gpu.draw.mock.calls.map(call => call[0])).toEqual([1, 0])
  gpu.draw.mockReset()
  expect(drawImage).toHaveBeenCalledWith(canvas, 0, 0, 300, 150, 0, 0, 300, 150)
  const spies = [effects, cameras, scene.sky, scene.world, scene.model, scene.trajectory,
    scene.trajectory.ribbon.geometry, scene.trajectory.prediction.material].map(item => vi.spyOn(item, 'dispose'))
  scene.dispose()
  scene.dispose()
  expect(root.children).toHaveLength(0)
  for (const spy of [...spies, gpu.dispose, gpu.disposeRenderer]) expect(spy).toHaveBeenCalledOnce()
}, 20000)

it('着陆自动隐藏航迹，手动恢复持续至驶离，合影重绘主视口并隐藏相机自身', () => {
  const root = document.createElement('div')
  const scene = new MarsSceneController(root)
  const touchdown = marsFrame({ t: 400, phase: 'TOUCHDOWN', outcome: 'SAFE_TOUCHDOWN',
    positionEnu: { x: 0, y: 0, z: 1.24 }, heatshieldAttached: false, backshellAttached: false, legDeployRatio: 1 })
  const egress = { ...touchdown, t: 402, phase: 'ROVER_EGRESS' as const }
  const views: boolean[][] = []
  gpu.draw.mockImplementation(() => views.push([
    scene.trajectory.group.visible, scene.effects.hda.visible, scene.model.selfieCamera.visible,
  ]))
  scene.setTrajectoryVisible(true)
  scene.update(hover)
  scene.update(touchdown)
  scene.renderInset(inset)
  scene.setTrajectoryVisible(true)
  scene.update(egress)
  scene.update(hover)
  scene.update(egress)
  expect(views.map(view => view[0])).toEqual([true, false, false, true, true, false])
  expect(views.at(-1)![1]).toBe(false)
  const rover = { ...egress.rover, phase: 'SELFIE_CAMERA' as const,
    positionEnu: { x: 0, y: 3.55, z: 0 }, selfieCameraEnu: { x: 6.5, y: 5.8, z: .45 } }
  scene.update({ ...egress, rover })
  expect(scene.getCameraMode()).toBe('FOLLOW')
  expect(views.at(-1)![2]).toBe(true)
  scene.update({ ...egress, rover: { ...rover, selfieReady: true } })
  expect(scene.getCameraMode()).toBe('SELFIE')
  expect(views.at(-1)![2]).toBe(false)
  scene.renderInset(inset)
  expect(views.at(-1)![2]).toBe(true)
  const png = 'data:image/png;base64,dHcx'
  const read = vi.spyOn(root.querySelector('canvas')!, 'toDataURL').mockReturnValue(png)
  expect(scene.capturePhoto()).toBe(png)
  expect(read).toHaveBeenCalledWith('image/png')
  expect(gpu.draw).toHaveBeenLastCalledWith(0, scene.cameras.camera, expect.anything(), { lightweight: false })
  expect(views.at(-1)).toEqual([false, false, false])
  expect(scene.model.selfieCamera.visible).toBe(true)
  scene.dispose()
}, 20000)
