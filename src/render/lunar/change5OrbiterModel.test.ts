import * as THREE from 'three'
import { expect, it, vi } from 'vitest'
import type { LunarRendezvous } from '@/core/lunar/types'
import { Q, V } from '@/core/math'
import { Change5OrbiterModel } from './change5OrbiterModel'
import { LunarCameraRig } from './lunarCameras'
import { Change5StackModel } from './change5StackModel'

const position = V.create(25000, 19000, 190000)
const attitude = Q.fromEuler(.39, -.62, .21)
const dockingFrame: LunarRendezvous = {
  orbiterPosition: position, orbiterAttitude: attitude, stage: 'COMPLETE', sensor: 'MECHANICAL',
  relativePosition: V.zero(), relativeVelocity: V.zero(), rangeM: 0, closingRateMps: 0, attitudeErrorRad: 0,
  lateralErrorM: 0, clawProgress: 1, docked: true, transferMm: 626,
}

it('三组 K 型钳口对齐上升器，上锁与推杆行程可回放，两器合计低于 25k 面并释放贴图', () => {
  const orbiter = new Change5OrbiterModel(), stack = new Change5StackModel()
  stack.update({ position, attitude, legCompression: [], rendezvous: dockingFrame })
  expect(stack.landerGroup.visible).toBe(false)
  const get = (name: string) => orbiter.object.getObjectByName('CE5_' + name)!
  const canister = get('TRANSFER_CANISTER')
  expect(get('RETURNER')).toBeDefined()
  orbiter.update({ ...dockingFrame, transferMm: 0, clawProgress: 0, docked: false })
  const start = canister.getWorldPosition(new THREE.Vector3())
  const claw = get('CLAW_0')
  const arm = claw.getObjectByName('RIGHT')!
  expect(arm.rotation.z).toBeCloseTo(0)
  let magnitude = 0
  for (const t of [1, 11, 21]) {
    orbiter.update({ ...dockingFrame, transferMm: 0, clawProgress: t / 21 })
    expect(Math.abs(arm.rotation.z)).toBeGreaterThan(magnitude)
    magnitude = Math.abs(arm.rotation.z)
  }
  for (const i of [0, 1, 2]) {
    const claw = get('CLAW_' + i)
    const rod = stack.object.getObjectByName('CE5_DOCK_ROD_' + i)!
    const offset = claw.worldToLocal(rod.getWorldPosition(new THREE.Vector3()))
    expect(offset.length()).toBeLessThan(1e-8)
    for (const side of ['LEFT', 'RIGHT']) {
      const jaw = claw.getObjectByName(side)!
      const tip = claw.worldToLocal(jaw.localToWorld(new THREE.Vector3(0, -.434, 0)))
      expect(Math.abs(tip.y)).toBeLessThan(.01)
      expect(Math.abs(tip.x)).toBeGreaterThan(.045)
      expect(Math.abs(tip.x)).toBeLessThan(.10)
    }
  }
  const rig = new LunarCameraRig(stack)
  const anchor = new THREE.Vector3(position.x, position.z, -position.y)
  for (const [width, height] of [[1280, 760], [390, 800]]) {
    rig.resize(width, height)
    rig.update({ t: 0, position, attitude, phase: 'LOR_SAMPLE_TRANSFER', altitudeM: 200000, legCompression: [],
      mainThrottle: 0, rcsThrottle: V.zero(), plannedPath: [], rendezvous: dockingFrame }, { heightAt: () => 0 }, anchor)
    const camera = rig.getActiveCameras()[0].camera
    const origin = camera.position.clone().add(anchor)
    for (const transferMm of [0, 156.5, 313, 626]) {
      orbiter.update({ ...dockingFrame, transferMm })
      orbiter.object.updateMatrixWorld()
      const sight = canister.getWorldPosition(new THREE.Vector3()).sub(origin).normalize()
      const hit = new THREE.Raycaster(origin, sight).intersectObject(orbiter.object)[0]
      expect(hit.object.parent!.name).toBe(transferMm === 626 ? 'CE5_RETURNER' : 'CE5_TRANSFER_CANISTER')
    }
  }
  rig.dispose()
  orbiter.update(dockingFrame)
  expect(canister.getWorldPosition(new THREE.Vector3()).distanceTo(start)).toBeCloseTo(.626, 9)
  orbiter.update({ ...dockingFrame, transferMm: 0, clawProgress: 0 })
  expect(canister.getWorldPosition(new THREE.Vector3()).distanceTo(start)).toBe(0)
  expect(arm.rotation.z).toBeCloseTo(0)
  let triangles = 0
  const resources = new Set<THREE.Material | THREE.BufferGeometry | THREE.Texture>()
  for (const model of [stack, orbiter]) model.object.traverse(child => {
    if (!(child instanceof THREE.Mesh)) return
    triangles += (child.geometry.index ?? child.geometry.attributes.position).count / 3
    resources.add(child.geometry).add(child.material)
    for (const map of [child.material.normalMap, child.material.map]) if (map) resources.add(map)
  })
  expect(triangles).toBeLessThan(25000)
  const disposals = Array.from(resources, item => vi.spyOn(item, 'dispose'))
  orbiter.dispose()
  stack.dispose()
  expect(orbiter.object.children).toHaveLength(0)
  for (const dispose of disposals) expect(dispose).toHaveBeenCalledOnce()
})
