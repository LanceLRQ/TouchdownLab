import * as THREE from 'three'
import { expect, it, vi } from 'vitest'
import { CHANGE5_RETURNER_SPEC as spec } from '@/core/reentry/change5Returner'
import { Change5ReturnerModel } from './change5ReturnerModel'
import { frame, separation } from './skipReentryFrame.fixture'

it('含隐藏伞系及激波的完整面数小于 8000，钟形舱的尺寸与规格一致', () => {
  const model = new Change5ReturnerModel()
  let triangles = 0
  model.object.traverse(child => {
    if (child instanceof THREE.Mesh) triangles += (child.geometry.index ?? child.geometry.attributes.position).count / 3
  })
  expect(triangles).toBeLessThan(8000)
  expect(model.body.getObjectsByProperty('name', 'roll-rcs')).toHaveLength(4)
  const box = new THREE.Box3().setFromObject(model.body, true)
  box.union(new THREE.Box3().setFromObject(model.cover, true))
  const size = box.getSize(new THREE.Vector3())
  expect(size.x).toBeCloseTo(spec.diameterM, 5)
  expect(size.z).toBeCloseTo(spec.diameterM, 5)
  expect(size.y).toBeCloseTo(spec.heightM, 5)
  expect(model.shield.mesh.material.roughnessMap).toBeTruthy()
  expect(model.shield.mesh.material.bumpMap).toBeTruthy()
  model.dispose()
})

it('烧蚀保留，辐射与鞘套随双峰起落，喷口成对反向工作', () => {
  const m = new Change5ReturnerModel()
  const tile = m.shield.mesh.material
  m.update(separation)
  const cold = tile.color.r
  expect(m.plasma.visible).toBe(false)
  expect(tile.emissiveIntensity).toBe(0)
  const entry = frame({ bankRateDegS: 16, t: 0 })
  m.update(entry)
  expect(tile.emissiveIntensity).toBeGreaterThan(3)
  expect(tile.color.r).toBeLessThan(cold)
  expect(m.plasma.visible).toBe(true)
  const energy = m.plasma.material.uniforms.energy.value
  const jets = m.body.getObjectsByProperty('name', 'roll-rcs').flatMap(p => p.children.slice(1).map(port => port.children[0]))
  const left = jets.filter(jet => jet.visible)
  expect(left.length).toBe(4)
  m.update({ ...entry, dynamicPressurePa: 50, bankRateDegS: -16 })
  expect(m.plasma.material.uniforms.energy.value).toBeLessThan(energy)
  expect(left.every(jet => !jet.visible)).toBe(true)
  expect(jets.filter(jet => jet.visible)).toHaveLength(4)
  m.update(frame({ phase: 'KEPLER_ARC', altitudeM: 117000, heatFluxWpm2: 11000, charProgress: .66 }))
  expect(m.plasma.visible).toBe(false)
  expect(tile.emissiveIntensity).toBe(0)
  const baked = tile.color.r
  m.update(frame({ phase: 'SECOND_ENTRY', charProgress: 1 }))
  expect(m.plasma.visible).toBe(true)
  expect(tile.color.r).toBeLessThan(baked)
  m.dispose()
})

it('弹盖伞随盖飘离，减速伞切离，50 平米主伞先拉绳再充满并风摆', () => {
  const m = new Change5ReturnerModel()
  const chute = frame({ t: 300, coverSeparated: true, drogueInflation: .01, phase: 'DROGUE_DESCENT' })
  m.update(chute)
  const start = m.cover.position.clone()
  m.update({ ...chute, t: 302, drogueInflation: 1 })
  expect(m.cover.position.distanceTo(start)).toBeGreaterThan(3)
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
    for (const value of Object.values(child.material)) if (value instanceof THREE.Texture) resources.add(value)
  })
  const spies = [...resources].map(resource => vi.spyOn(resource, 'dispose'))
  m.dispose()
  m.dispose()
  for (const dispose of spies) expect(dispose).toHaveBeenCalledOnce()
  expect(m.object.children).toHaveLength(0)
})
