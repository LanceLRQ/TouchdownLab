import * as THREE from 'three'
import { expect, it, vi } from 'vitest'
import { CHANGE5_RETURNER_SPEC as spec } from '@/core/reentry/change5Returner'
import { Change5ReturnerModel } from './change5ReturnerModel'
import { frame, separation } from './skipReentryFrame.fixture'

it('含隐藏伞系及激波的完整面数小于 8000，钟形舱的尺寸与规格一致', () => {
  const model = new Change5ReturnerModel()
  let triangles = 0
  model.object.traverse(child => {
    if (child instanceof THREE.Mesh) {
      const g = child.geometry
      triangles += (g.index ?? g.attributes.position).count / 3 * (g instanceof THREE.InstancedBufferGeometry ? g.instanceCount : 1)
    }
  })
  expect(triangles).toBeLessThan(8000)
  expect(model.body.getObjectsByProperty('name', 'roll-rcs')).toHaveLength(4)
  const box = new THREE.Box3().setFromObject(model.body, true)
  box.union(new THREE.Box3().setFromObject(model.cover, true))
  const size = box.getSize(new THREE.Vector3())
  expect(size.x).toBeCloseTo(spec.diameterM, 5)
  expect(size.z).toBeCloseTo(spec.diameterM, 5)
  expect(size.y).toBeCloseTo(spec.heightM, 5)
  const side = model.body.getObjectByName('thermal-skin') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  for (const { material } of [model.shield.mesh, side]) {
    expect(material.map?.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(material.roughnessMap?.colorSpace).toBe(THREE.NoColorSpace)
    expect(material.normalMap?.colorSpace).toBe(THREE.NoColorSpace)
    expect(material.roughnessMap?.source).not.toBe(material.map?.source)
  }
  const lip = model.body.getObjectByName('shield-rim')!
  const ray = new THREE.Raycaster(new THREE.Vector3(0, -.39, 1), new THREE.Vector3(0, 0, -1))
  expect(ray.intersectObjects([side, lip])[0].object).toBe(lip)
  expect(side.receiveShadow && side.castShadow).toBe(true)
  expect(model.cover.children[0].receiveShadow).toBe(true)
  model.dispose()
})

it('首峰保留亮度余量，次峰更弱，回拨后气流、烧蚀和火星可复现', () => {
  const m = new Change5ReturnerModel()
  const tile = m.shield.mesh.material
  const first = frame({ heatFluxWpm2: 2548000, wallTemperatureK: 2696, t: 1287 })
  m.update(frame({ heatFluxWpm2: 1500000 }))
  const rising = tile.emissiveIntensity
  m.update(first)
  expect(tile.emissiveIntensity).toBeGreaterThan(rising)
  const sparks = m.plasma.getObjectByName('ablation-sparks') as THREE.Mesh<THREE.InstancedBufferGeometry>
  const wake = m.plasma.getObjectByName('plasma-trail') as THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  expect(m.plasma.getObjectByName('plasma-sheath')).toBeDefined()
  expect(wake.material.depthWrite).toBe(false)
  expect(wake.material.uniforms.uNoise.value).toBe(m.plasma.material.uniforms.uNoise.value)
  const positions = sparks.geometry.getAttribute('iPositionSize')
  const sample = positions.array.slice()
  expect(sparks.visible).toBe(true)
  expect(new THREE.Vector3(0, -1, 0).applyQuaternion(m.plasma.quaternion).distanceTo(m.shield.air)).toBeLessThan(1e-6)
  m.update({ ...first, t: 1287.1 })
  expect(positions.array).not.toEqual(sample)
  m.update(frame({ t: 2028, heatFluxWpm2: 654000, wallTemperatureK: 1919 }))
  expect(tile.emissiveIntensity).toBeLessThan(rising)
  m.update(separation)
  expect(m.plasma.visible).toBe(false)
  expect(sparks.visible).toBe(false)
  m.update(first)
  expect(positions.array).toEqual(sample)
  m.dispose()
})

it('烧蚀保留，辐射与鞘套随双峰起落', () => {
  const m = new Change5ReturnerModel()
  const tile = m.shield.mesh.material
  m.update(separation)
  const cold = tile.color.r
  expect(m.plasma.visible).toBe(false)
  expect(tile.emissiveIntensity).toBe(0)
  const entry = frame()
  m.update(entry)
  expect(tile.emissiveIntensity).toBeGreaterThan(3)
  expect(tile.color.r).toBeLessThan(cold)
  expect(m.plasma.visible).toBe(true)
  const energy = m.plasma.material.uniforms.energy.value
  m.update({ ...entry, dynamicPressurePa: 50 })
  expect(m.plasma.material.uniforms.energy.value).toBeLessThan(energy)
  m.update(frame({ phase: 'KEPLER_ARC', altitudeM: 117000, heatFluxWpm2: 11000, charProgress: .66 }))
  expect(m.plasma.visible).toBe(false)
  expect(tile.emissiveIntensity).toBe(0)
  const baked = tile.color.r
  m.update(frame({ phase: 'SECOND_ENTRY', charProgress: 1 }))
  expect(m.plasma.visible).toBe(true)
  expect(tile.color.r).toBeLessThan(baked)
  m.dispose()
})

it('四组滚转喷口贴口扩散、匀速关阀、制动换向，弹盖后停喷', () => {
  const m = new Change5ReturnerModel()
  const entry = frame({ bankRateDegS: 16, rcsThrottle: 1, t: 0 })
  m.update(entry)
  const jets = m.object.getObjectByName('roll-exhaust') as THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  const positions = jets.geometry.getAttribute('iPositionSize')
  const colors = jets.geometry.getAttribute('iColorAlpha')
  expect(jets.material.uniforms.uNoise.value).toBe(m.plasma.material.uniforms.uNoise.value)
  expect(jets.visible).toBe(true)
  const plume = jets.geometry.instanceCount / 4
  expect(plume).toBeGreaterThan(1)
  for (let i = 0; i < jets.geometry.instanceCount; i += plume) {
    const tip = i + plume - 1
    expect(positions.getW(tip)).toBeGreaterThan(positions.getW(i))
    expect(colors.getW(tip)).toBeLessThan(colors.getW(i))
  }
  expect(positions.getX(0)).toBeCloseTo(.1265)
  expect(positions.getZ(0)).toBeCloseTo(.443)
  expect(positions.getX(plume - 1)).toBeGreaterThan(positions.getX(0))
  m.update({ ...entry, rcsThrottle: 0 })
  expect(jets.visible).toBe(false)
  m.update({ ...entry, rcsThrottle: -1 })
  expect(jets.visible).toBe(true)
  expect(positions.getX(plume - 1)).toBeLessThan(positions.getX(0))
  expect(positions.getX(0)).toBeCloseTo(-.1265)
  m.update({ ...entry, coverSeparated: true })
  expect(jets.visible).toBe(false)
  m.dispose()
})

it('弹盖伞随盖飘离，减速伞切离，50 平米主伞先拉绳再充满并风摆', () => {
  const m = new Change5ReturnerModel()
  const chute = frame({ t: 300, coverSeparated: true, drogueInflation: .01, phase: 'DROGUE_DESCENT' })
  m.update(chute)
  const start = m.cover.position.clone()
  const inflated = { ...chute, t: 302, deploymentS: 2, drogueInflation: 1 }
  m.update(inflated)
  expect(m.cover.position.distanceTo(start)).toBeGreaterThan(3)
  const released = m.cover.position.clone()
  m.update(separation)
  m.update(inflated)
  expect(m.cover.position).toEqual(released)
  expect(m.cover.getObjectByName('cover-chute')!.scale.x).toBe(1)
  expect(m.drogue.object.visible).toBe(true)
  expect(m.drogue.object.getObjectByName('canopy-0')!.scale.x).toBeCloseTo(Math.sqrt(2 / Math.PI))
  expect(m.main.object.visible).toBe(false)
  const main = frame({ t: 380, coverSeparated: true, phase: 'MAIN_CHUTE_DESCENT', mainInflation: .3 })
  m.update(main)
  expect(m.cover.visible).toBe(false)
  expect(m.drogue.object.visible).toBe(false)
  const canopy = m.main.object.getObjectByName('canopy-0')!
  expect(canopy.scale.x).toBeLessThan(1)
  expect(canopy.position.y).toBeGreaterThan(9)
  m.update({ ...main, t: 384, mainInflation: 1 })
  expect(canopy.scale.x).toBeCloseTo(Math.sqrt(50 / Math.PI), 6)
  const center = canopy.getWorldPosition(new THREE.Vector3())
  m.update({ ...main, t: 385, mainInflation: 1 })
  expect(canopy.getWorldPosition(new THREE.Vector3()).distanceTo(center)).toBeGreaterThan(.01)
  m.dispose()
})

it('释放全部网格、绳索、共享材质和贴图各一次', () => {
  const m = new Change5ReturnerModel()
  const resources = new Set<THREE.Material | THREE.BufferGeometry | THREE.Texture>()
  m.object.traverse(child => {
    if (!(child instanceof THREE.Mesh || child instanceof THREE.LineSegments)) return
    resources.add(child.geometry)
    resources.add(child.material)
    if (child.material instanceof THREE.ShaderMaterial && child.material.uniforms.uNoise) {
      resources.add(child.material.uniforms.uNoise.value)
    }
    for (const value of Object.values(child.material)) if (value instanceof THREE.Texture) resources.add(value)
  })
  const spies = [...resources].map(resource => vi.spyOn(resource, 'dispose'))
  m.dispose()
  m.dispose()
  for (const dispose of spies) expect(dispose).toHaveBeenCalledOnce()
  expect(m.object.children).toHaveLength(0)
})
