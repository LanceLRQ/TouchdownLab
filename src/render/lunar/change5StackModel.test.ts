import * as THREE from 'three'
import { expect, it, vi } from 'vitest'
import { CHANGE5_SPEC } from '@/core/lunar/lunarVehicles'
import type { LunarRenderFrame } from '@/core/lunar/types'
import { Q, V } from '@/core/math'
import { Change5StackModel } from './change5StackModel'
import { LunarCameraRig } from './lunarCameras'

it('着上组合体四腿联动，机械臂抵达月表和封装舱，展旗可回退，模型完整释放', () => {
  const model = new Change5StackModel()
  const { object, landerGroup, ascenderGroup } = model
  const camera = new LunarCameraRig(model)
  const node = (name: string) => object.getObjectByName('CE5_' + name)!
  const point = (name: string) => node(name).getWorldPosition(new THREE.Vector3())
  const frame: LunarRenderFrame = {
    vehicle: 'CHANGE5', t: 0, phase: 'SURFACE_SAMPLING', altitudeM: 1.17,
    position: V.zero(), attitude: Q.identity(), legCompression: [0, .1, .2, .28],
    mainThrottle: 0, rcsThrottle: V.zero(), plannedPath: [],
  }
  expect(object.children).toEqual([landerGroup, ascenderGroup])
  expect(node('DEFLECTOR').parent).toBe(landerGroup)
  expect(node('ASCENT_NOZZLE').parent).toBe(ascenderGroup)
  expect(ascenderGroup.children.filter(child => child.name.startsWith('CE5_DOCK_ROD_'))).toHaveLength(3)
  model.update(frame)
  for (const [i, stroke] of frame.legCompression.entries()) {
    const foot = point('FOOTPAD_' + i)
    expect(foot.y).toBeCloseTo(CHANGE5_SPEC.footpadZ + stroke)
    foot.y += .105
    for (const prefix of ['STRUT_', 'BRACE_', 'BRACE_B_']) {
      const rod = node(prefix + i)
      expect(rod.localToWorld(new THREE.Vector3(0, rod.userData.restLengthM, 0)).distanceTo(foot)).toBeLessThan(1e-6)
    }
  }
  const drill = node('DRILL'), flag = node('FLAG')
  const folded = drill.scale.y
  const sample = { stage: 'DRILL', drillDepthM: 1, progress: 1 / 6, armProgress: 0, flagProgress: 0, sampleGrams: 0 } as const
  model.update({ ...frame, sampling: sample })
  expect(drill.scale.y).toBeGreaterThan(folded)
  expect(drill.rotation.y).toBeGreaterThan(0)
  expect(flag.visible).toBe(false)
  model.update({ ...frame, sampling: { ...sample, stage: 'SCOOP', armProgress: .28, drillDepthM: 2 } })
  expect(point('SCOOP').y - .2).toBeCloseTo(-frame.altitudeM, 1)
  model.update({ ...frame, sampling: { ...sample, stage: 'FLAG', armProgress: 1, flagProgress: .65 } })
  expect(point('SCOOP').distanceTo(point('SAMPLE_HATCH'))).toBeLessThan(.3)
  expect(flag.scale.x).toBeGreaterThan(0)
  expect(flag.scale.x).toBeLessThan(1)
  model.update({ ...frame, sampling: { ...sample, stage: 'COMPLETE', armProgress: 1, flagProgress: 1 } })
  expect(flag.scale.x).toBe(1)
  for (const [w, h] of [[1440, 900], [400, 800]]) {
    camera.resize(w, h)
    camera.update(frame, { heightAt: () => -frame.altitudeM })
    const view = camera.getActiveCameras()[0].camera
    view.updateMatrixWorld()
    const edge = flag.localToWorld(new THREE.Vector3(2, 0, 0)).project(view)
    expect(Math.max(Math.abs(edge.x), Math.abs(edge.y))).toBeLessThan(1)
  }
  camera.dispose()
  model.update(frame)
  expect(drill.scale.y).toBe(folded)
  expect(flag.visible).toBe(false)
  const resources = new Set<THREE.Material | THREE.BufferGeometry | THREE.Texture>()
  let triangles = 0
  object.traverse(child => {
    if (!(child instanceof THREE.Mesh)) return
    const { geometry, material } = child
    triangles += (geometry.index ?? geometry.attributes.position).count / 3
    resources.add(geometry).add(material)
    if (material.map) resources.add(material.map)
    if (material.normalMap) resources.add(material.normalMap)
  })
  expect(triangles).toBeLessThan(25_000)
  const disposed = [...resources].map(item => vi.spyOn(item, 'dispose'))
  model.dispose()
  expect(object.children).toHaveLength(0)
  for (const dispose of disposed) expect(dispose).toHaveBeenCalledOnce()
})
