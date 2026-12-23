import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { afterEach, expect, it, vi } from 'vitest'
import { createMarsSimulation } from '@/sim/marsSimulation'
import { MarsCameraRig } from './render/mars/marsCameras'
import { MARS_SUN } from './render/mars/marsSky'
import { Tianwen1Model } from './render/mars/tianwen1Model'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('退出任务后才载入的 GLB 会释放，不会重新挂回场景', async () => {
  const bytes = readFileSync(new URL('../public/models/tianwen1-orbiter.glb', import.meta.url))
  const glb = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '')
  const mesh = glb.scene.getObjectByProperty('isMesh', true) as THREE.Mesh
  const dispose = vi.spyOn(mesh.geometry, 'dispose')
  const flight = createMarsSimulation({ profile: 'TW1_ORBIT_SEP' })
  const model = new Tianwen1Model(flight.terrain)
  vi.stubGlobal('document', {})
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementationOnce(async () => {
    model.dispose()
    return glb
  })
  model.update(flight.frame)
  await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce())
  expect(glb.scene.parent).toBeNull()
})

it('内置环绕器在组合飞行和抬轨时均保持电池面朝向太阳', () => {
  const flight = createMarsSimulation({ profile: 'TW1_ORBIT_SEP' })
  const model = new Tianwen1Model(flight.terrain)
  try {
    const panels = model.orbiter.getObjectsByProperty('name', 'orbiter-array')
    expect(panels).toHaveLength(6)
    for (const t of [0, 30, 45]) {
      flight.stepBy(t - flight.state.t)
      model.update(flight.frame)
      model.group.updateMatrixWorld(true)
      const axis = new THREE.Vector3(1, 0, 0).applyQuaternion(model.orbiter.quaternion)
      const sun = MARS_SUN.clone().projectOnPlane(axis).normalize()
      for (const panel of panels) {
        const cell = panel.children.find(child => child instanceof THREE.Mesh && child.geometry instanceof THREE.PlaneGeometry)!
        expect(cell.getWorldDirection(new THREE.Vector3()).dot(sun)).toBeCloseTo(1, 6)
      }
    }
  } finally { model.dispose() }
})

it('两器分离才加载 Blender 资产，翼阵对日、喷口对齐，回拨恢复组合体', async () => {
  const bytes = readFileSync(new URL('../public/models/tianwen1-orbiter.glb', import.meta.url))
  const glb = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '')
  const nozzle = glb.scene.getObjectByName('TW1_3000N')!
  const local = new THREE.Box3().setFromObject(nozzle, true)
  const cells: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] = []
  glb.scene.traverse(node => {
    if (node instanceof THREE.Mesh && node.material.name === 'TW1_Solar') cells.push(node)
  })
  expect(cells).toHaveLength(6)
  // 模拟开发时异步加载器与主场景来自不同的 Three.js 模块实例。
  Object.setPrototypeOf(cells[0], THREE.Object3D.prototype)
  const release = vi.spyOn(cells[0].geometry, 'dispose')
  const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(glb)
  const flight = createMarsSimulation({ profile: 'TW1_ORBIT_SEP' })
  const model = new Tianwen1Model(flight.terrain)
  const { orbiter, lander } = model
  vi.stubGlobal('document', {})
  vi.stubEnv('BASE_URL', '/demo/')
  try {
    model.update(createMarsSimulation({ profile: 'TW1_FULL_EDL' }).frame)
    expect(orbiter.visible).toBe(false)
    model.update(flight.frame)
    await vi.waitFor(() => expect(glb.scene.parent).toBe(orbiter))
    expect(orbiter.getObjectByName('orbiter-bus')!.visible).toBe(false)
    expect(cells[0].material.map).toBeInstanceOf(THREE.DataTexture)
    expect(cells[0].castShadow && cells[0].receiveShadow).toBe(true)
    const wings = glb.scene.getObjectByName('TW1_Wings')!
    expect(wings.children.filter(o => o.name.startsWith('TW1_Array_'))).toHaveLength(6)
    const plume = orbiter.getObjectByName('avoidance-plume')!
    expect(local.max.y).toBeCloseTo(plume.position.y, 4)
    const rig = new MarsCameraRig(flight.terrain, model)
    const panelNormal = new THREE.Vector3(), sun = new THREE.Vector3()
    let last = 0
    for (const t of [0, 15, 15.05, 18, 22, 25, 30, 35, 40, 45, 48, 295.5]) {
      flight.stepBy(t - flight.state.t)
      const frame = flight.frame
      model.update(frame)
      model.group.updateMatrixWorld(true)
      const distance = orbiter.position.distanceTo(lander.position)
      expect(distance).toBeGreaterThanOrEqual(last - .0001)
      last = distance
      if (t <= 15) expect(distance).toBeCloseTo(2.943, 5)
      sun.copy(MARS_SUN).applyQuaternion(orbiter.quaternion.clone().invert()).setX(0).normalize()
      panelNormal.set(0, 1, 0).applyQuaternion(wings.quaternion)
      expect(panelNormal.dot(sun)).toBeCloseTo(1, 6)
      expect(plume.visible).toBe(t >= 45 && t < 295)
      for (const [width, height, top, bottom, right] of [
        [1440, 900, 54, 220, 330], [390, 844, 120, 321, 0], [844, 390, 54, 208, 276],
        [390, 422, 120, 161, 0], [390, 422, 79, 173, 234], [390, 360, 107, 183, 0],
      ]) {
        rig.resize(width, height)
        rig.hudInsets = { top, bottom, right }
        for (const mode of ['FOLLOW', 'ONBOARD'] as const) {
          if (mode === 'FOLLOW' && distance > 40) continue
          rig.setMode(mode)
          const camera = rig.update(frame)
          if (mode === 'ONBOARD' && frame.orbiter!.thrustN) {
            const tip = new THREE.Vector3(0, -1, 0).applyMatrix4(plume.matrixWorld).project(camera)
            expect((1 - tip.y) * height / 2).toBeGreaterThan(top)
          }
          for (const x of [-6.63, 6.63]) for (const z of [-.9, .9]) {
            const p = new THREE.Vector3(x, 0, z).applyMatrix4(wings.matrixWorld).project(camera)
            const px = (1 + p.x) * width / 2, py = (1 - p.y) * height / 2
            expect(Math.min(px, width - right - px, py - top, height - bottom - py),
              `${mode} T+${t} ${width}×${height} (${px}, ${py})`).toBeGreaterThan(0)
          }
        }
      }
    }
    flight.rewindTo(0)
    model.update(flight.frame)
    expect(orbiter.position.distanceTo(lander.position)).toBeCloseTo(2.943, 5)
    expect(plume.visible).toBe(false)
    expect(load).toHaveBeenCalledExactlyOnceWith('/demo/models/tianwen1-orbiter.glb')
  } finally {
    model.dispose()
  }
  expect(release).toHaveBeenCalledOnce()
})
