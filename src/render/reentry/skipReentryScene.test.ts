// @vitest-environment jsdom
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { expect, it, vi } from 'vitest'
import { EARTH } from '@/core/constants'
import { SIZIWANG_LZ } from '@/core/reentry/change5Returner'
import { WORLD_OFFSET_UNIFORM } from '../floatingOrigin'
import { EARTH_MESH_SINK_M, SKY_FRAGMENT_SHADER, SkyAtmosphere } from '../sky'
import { frame, separation } from './skipReentryFrame.fixture'
import { SkipReentryScene } from './skipReentryScene'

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

function uniforms(sky: SkyAtmosphere) {
  return (sky.object.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>).material.uniforms
}

it('渲染和声学生产模块没有穿透到仿真、物理、控制和制导层', () => {
  for (const layer of ['render', 'audio']) {
    const root = resolve('src', layer)
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue
      const source = readFileSync(resolve(root, file), 'utf8')
      expect(source, file).not.toMatch(/(?:from\s*|import\s*\(?\s*)['"](?:@\/|(?:\.\.\/)+)(?:physics|sim|guidance|control)\//)
    }
  }
})

it('着陆场只含解析球、薄雪草原、标靶和搜救车，几何外缘闭合，昼夜联动', () => {
  const scene = new SkipReentryScene(document.createElement('div'))
  const { world, sky } = scene
  expect(world.earthCenterY).toBe(-EARTH.equatorialRadius - SIZIWANG_LZ.elevation)
  expect(world.object.children.map(o => o.name)).toEqual(['earth', 'steppe-snow', 'siziwang-target', 'rescue-truck', 'rescue-truck'])
  const patch = world.object.getObjectByName('steppe-snow') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  const positions = patch.geometry.attributes.position
  expect(world.surfaceHeightAt(0, 0)).toBeCloseTo(0, 6)
  const outerY = world.earthCenterY + Math.sqrt((EARTH.equatorialRadius - EARTH_MESH_SINK_M) ** 2 - 30000 ** 2)
  expect(world.surfaceHeightAt(30000, 0)).toBeCloseTo(outerY, 6)
  expect(positions.getY(positions.count - 1)).toBeCloseTo(outerY, 3)
  expect(world.surfaceHeightAt(7000, 0)).not.toBeCloseTo(world.surfaceHeightAt(-7000, 0), 1)
  const lamps = world.object.getObjectsByProperty('name', 'site-floodlight') as THREE.SpotLight[]
  const beacons = world.object.getObjectsByProperty('name', 'siziwang-beacon') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[]
  expect(beacons).toHaveLength(4)
  expect(beacons[0].material.emissiveIntensity).toBeLessThan(1)
  expect(lamps).toHaveLength(2)
  expect(lamps[0].intensity).toBe(0)
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as THREE.WebGLProgramParametersWithUniforms
  patch.material.onBeforeCompile(shader, {} as THREE.WebGLRenderer)
  expect(shader.fragmentShader).toContain('float snow')
  expect(shader.fragmentShader).toContain('edgeKeep * distanceKeep')
  scene.setNightMode(true)
  expect(lamps.every(l => l.intensity > 6800 && l.penumbra > .5)).toBe(true)
  expect(beacons.every(b => b.material.emissiveIntensity > 1)).toBe(true)
  expect(shader.uniforms.uEarthNight.value).toBe(1)
  expect(uniforms(sky).uNight.value).toBe(1)
  scene.setNightMode(false)
  expect(lamps[0].intensity).toBe(0)
  expect(uniforms(sky).uNight.value).toBe(0)
  expect(beacons[0].material.emissiveIntensity).toBeLessThan(1)
  scene.dispose()
})

it('低空搜救灯在雪夜渐亮，跟随和地面长焦均覆盖偏离标靶的舱体与伞顶，切回日间及释放时清理', () => {
  const scene = new SkipReentryScene(document.createElement('div'))
  const light = scene.returner.object.parent!.getObjectByName('skip-rescue-light') as THREE.SpotLight
  const landing = frame({ phase: 'TOUCHDOWN', outcome: 'SAFE_TOUCHDOWN', t: 2734.48, mainInflation: 1,
    coverSeparated: true, altitudeM: 1050, altitudeAglM: 0, heatFluxWpm2: 0, positionEnu: { x: 128, y: 306, z: 0 } })
  scene.render(landing)
  expect(light.intensity).toBe(0)
  scene.setNightMode(true)
  scene.render({ ...landing, altitudeAglM: 1500 })
  expect(light.intensity).toBe(0)
  scene.render({ ...landing, altitudeAglM: 1350, positionEnu: { x: 210, y: 420, z: 1350 } })
  const fading = light.intensity
  expect(fading).toBeGreaterThan(0)
  expect(light.target.position.y).toBeGreaterThan(1350)
  for (const mode of ['FOLLOW', 'SURFACE'] as const) {
    scene.setMode(mode)
    scene.render(landing)
    expect(light.intensity).toBeGreaterThan(fading)
    const axis = light.target.position.clone().sub(light.position)
    const canopy = scene.returner.main.object.getObjectByName('canopy-0')!
    const top = canopy.localToWorld(new THREE.Vector3(0, .6, 0))
    for (const point of [scene.returner.object.position, top]) {
      const ray = point.clone().sub(light.position)
      expect(ray.angleTo(axis)).toBeLessThan(light.angle)
      expect(ray.length()).toBeLessThan(light.distance)
      expect(ray.dot(point.clone().sub(scene.cameras.camera.position))).toBeGreaterThan(0)
    }
  }
  scene.setNightMode(false)
  expect(light.intensity).toBe(0)
  const dispose = vi.spyOn(light, 'dispose')
  scene.dispose()
  expect(dispose).toHaveBeenCalledOnce()
  expect(light.parent).toBeNull()
  expect(light.target.parent).toBeNull()
})

it('远月默认关闭，分离与开普勒段月盘在视场内，轨道器随 ENU 推开并点火，远离后隐藏', () => {
  const legacy = new SkyAtmosphere()
  expect(uniforms(legacy).uMoonVisible.value).toBe(0)
  expect(SKY_FRAGMENT_SHADER).toContain('!hitsEarth && facing > 0.0')
  legacy.dispose()
  const scene = new SkipReentryScene(document.createElement('div'))
  scene.resize(1440, 900)
  const u = uniforms(scene.sky)
  const camera = scene.cameras.camera
  const plume = scene.orbiter.bus.getObjectByName('avoidance-plume')!
  scene.render(separation, 0)
  expect(plume.visible).toBe(true)
  expect(plume.position.y).toBe(5.04)
  expect(scene.orbiter.object.visible).toBe(true)
  const delta = scene.orbiter.object.position.clone().sub(scene.returner.object.position)
  expect(delta.distanceTo(new THREE.Vector3(-5.26, -7.68, 7.58))).toBeLessThan(1e-7)
  expect(scene.orbiter.bus.getObjectByName('CE5_RETURNER')!.visible).toBe(false)
  expect(u.uMoonAngularRadius.value).toBe(.0095)
  expect(u.uMoonPhaseLightDir.value.length()).toBeCloseTo(1)
  for (const current of [separation, frame({ phase: 'KEPLER_ARC', altitudeM: 117102, heatFluxWpm2: 11677,
    positionEnu: { x: -2004621, y: -2192135, z: -604348 }, airflowDirectionEnu: { x: .61, y: .65, z: .46 } })]) {
    scene.render(current, 0)
    expect(u.uMoonVisible.value).toBe(1)
    const direction = u.uMoonDirection.value as THREE.Vector3
    const p = direction.clone().multiplyScalar(1e7).add(camera.position).project(camera)
    expect(Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z))).toBeLessThan(1)
    const towardEarth = new THREE.Vector3(0, scene.world.earthCenterY, 0).sub(camera.position)
    expect(towardEarth.angleTo(direction)).toBeGreaterThan(Math.asin(EARTH.equatorialRadius / towardEarth.length()))
  }
  scene.render(frame({ orbiter: { ...separation.orbiter!, relativePositionEnu: { x: 100000, y: 0, z: 0 } } }))
  expect(scene.orbiter.object.visible).toBe(false)
  expect(plume.visible).toBe(false)
  expect(u.uMoonVisible.value).toBe(0)
  scene.dispose()
})

it('高空近景用米级阴影窗口，环绕地球远景关闭投影', () => {
  const scene = new SkipReentryScene(document.createElement('div'))
  const sun = scene.returner.object.parent!.children.find(o => o instanceof THREE.DirectionalLight) as THREE.DirectionalLight
  scene.setMode('PLASMA')
  scene.render(frame())
  expect(sun.castShadow).toBe(true)
  expect(sun.shadow.camera.right).toBeLessThan(5)
  scene.setMode('ORBIT')
  scene.render(frame(), 0, true)
  expect(sun.castShadow).toBe(false)
  scene.dispose()
})

it('动态实飞光带、NPC 虚线、显隐、回退、浮动原点、画质与释放', () => {
  vi.clearAllMocks()
  const root = document.createElement('div')
  const scene = new SkipReentryScene(root)
  const path = scene.trajectory
  scene.setMode('ORBIT')
  scene.setQuality('fast')
  scene.resize(1440, 900)
  expect(gpu.quality).toHaveBeenLastCalledWith('balanced')
  expect(gpu.resize).toHaveBeenLastCalledWith(1440, 900, true)
  scene.setQuality('high')
  expect(gpu.quality).toHaveBeenLastCalledWith('high')
  const entry = frame({ predictedProfile: [frame(), frame({ altitudeM: 1050 })] })
  gpu.draw.mockImplementationOnce((_: number, camera: THREE.Camera) => {
    expect(camera.position.length()).toBe(0)
    expect(WORLD_OFFSET_UNIFORM.value.length()).toBeGreaterThan(1e6)
  })
  scene.render(separation)
  scene.render(entry)
  expect(WORLD_OFFSET_UNIFORM.value.length()).toBe(0)
  expect(scene.cameras.camera.aspect).toBe(1.6)
  expect(path.object.visible).toBe(true)
  expect(path.history.geometry.drawRange.count).toBe(2)
  expect(path.history.geometry.attributes.color.getZ(1)).toBeGreaterThan(3)
  expect(path.prediction.material.isLineDashedMaterial).toBe(true)
  expect(path.prediction.geometry.attributes.lineDistance.getX(1)).toBeCloseTo(60000)
  expect(path.prediction.geometry.attributes.position.getY(1)).toBeCloseTo(0, 4)
  const predictionDispose = vi.spyOn(path.prediction.geometry, 'dispose')
  scene.render({ ...entry, phase: 'SECOND_ENTRY', t: 450 })
  expect(path.history.geometry.attributes.color.getX(2)).toBeGreaterThan(3)
  expect(predictionDispose).not.toHaveBeenCalled()
  scene.setTrajectoryVisible(false)
  expect(path.object.visible).toBe(false)
  scene.render(separation)
  expect(path.history.geometry.drawRange.count).toBe(1)
  expect(predictionDispose).toHaveBeenCalledOnce()
  expect(path.prediction.visible).toBe(false)
  const resources = [scene.world, scene.sky, scene.clouds, scene.orbiter, scene.cameras, scene.returner, path,
    path.history.geometry, path.history.material, path.prediction.geometry, path.marker.material,
    (scene.orbiter.bus.getObjectByName('avoidance-plume') as THREE.Mesh).geometry]
  const spies = resources.map(r => vi.spyOn(r, 'dispose'))
  scene.dispose()
  scene.dispose()
  expect(root.children).toHaveLength(0)
  for (const dispose of [...spies, gpu.dispose, gpu.disposeRenderer]) expect(dispose).toHaveBeenCalledOnce()
})
