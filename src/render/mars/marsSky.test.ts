import * as THREE from 'three'
import { expect, it, vi } from 'vitest'
import { MARS_BODY } from '@/core/bodies'
import { FloatingOrigin } from '../floatingOrigin'
import { MarsSkyAtmosphere, marsLighting } from './marsSky'

it('高空星空、双组分散射与太阳晕在同一个地平线遮蔽测试下积分', () => {
  const sky = new MarsSkyAtmosphere()
  const { material, geometry } = sky.object
  expect(geometry.attributes.position.count).toBe(3)
  expect(material.depthFunc).toBe(THREE.EqualDepth)
  expect(material.depthWrite).toBe(false)
  expect(material.fragmentShader).toContain('3396.19')
  expect(material.fragmentShader).toContain('R + 120.')
  expect(material.fragmentShader).toContain('10.8')
  expect(material.fragmentShader).toContain('phaseHG')
  expect(material.fragmentShader).toContain('if (!ground)')
  const objects = [geometry, material, sky.reflections]
  const events = objects.map(value => vi.spyOn(value, 'dispose'))
  sky.dispose()
  for (const dispose of events) expect(dispose).toHaveBeenCalledOnce()
})

it('浮动原点前后大气视线一致，主画面与伞监各用自己的投影矩阵', () => {
  const sky = new MarsSkyAtmosphere(), scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(48, 1.6)
  scene.add(sky.object)
  const origin = new FloatingOrigin(scene)
  const u = sky.object.material.uniforms
  sky.update(camera, { dustOpacity: .1 })
  expect(u.eye.value.length()).toBeCloseTo(MARS_BODY.equatorialRadius / 1000, 1)
  camera.position.set(720000, 49000, 13000)
  sky.update(camera, { dustOpacity: .25 })
  const eye = u.eye.value.clone()
  expect(eye.length()).toBeGreaterThan(3516)
  camera.fov = 33
  camera.updateProjectionMatrix()
  origin.render(camera, true, () => sky.update(camera, { dustOpacity: .94 }))
  expect(u.eye.value.distanceTo(eye)).toBeLessThan(1e-8)
  expect(u.dust.value).toBe(.94)
  expect(u.inverseProjection.value.equals(camera.projectionMatrixInverse)).toBe(true)
  sky.dispose()
})

it('沙尘升高时直射光减弱、漫射与赭色雾加强，轨道保留清晰的全球纹理', () => {
  const clear = marsLighting(0, .1), storm = marsLighting(0, 1)
  expect(storm.sunIntensity).toBeLessThan(clear.sunIntensity)
  expect(storm.skyIntensity).toBeGreaterThan(clear.skyIntensity)
  expect(storm.fogDensity).toBeGreaterThan(clear.fogDensity)
  expect(storm.fogColor.r).toBeGreaterThan(storm.fogColor.g)
  expect(storm.fogColor.g).toBeGreaterThan(storm.fogColor.b)
  expect(marsLighting(125000, 1).fogDensity).toBeLessThan(1e-8)
})
