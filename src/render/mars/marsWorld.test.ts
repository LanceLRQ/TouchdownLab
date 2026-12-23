import * as THREE from 'three'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { MARS_BODY } from '@/core/bodies'
import { defaultMarsConfig, MarsTerrainField, TIANWEN1_SPEC, UTOPIA_LZ } from '@/core/mars'
import { marsFrame } from './marsFrame.fixture'
import { MARS_AXIS, MARS_CENTER, MarsWorld } from './marsWorld'

describe('乌托邦平原', () => {
  const terrain = new MarsTerrainField(defaultMarsConfig({ customObstacles: [
    { id: 'angular', kind: 'BOULDER', x: 3.13, y: -2.077, radiusM: .34, heightM: .4, azimuthRad: 1.05 },
  ] }))
  const world = new MarsWorld(terrain)
  afterAll(() => world.dispose())

  it('所有 DEM 顶点直接采样地形场，尖角岩块支持射线拾取，表面和装饰石块均投射阴影', () => {
    const mesh = world.groundMesh, pos = mesh.geometry.getAttribute('position')
    expect(pos.count).toBeGreaterThan(70000)
    let max = 0
    for (let i = 0; i < pos.count; i++) {
      max = Math.max(max, Math.abs(pos.getY(i) - terrain.heightAt(pos.getX(i), -pos.getZ(i))))
    }
    expect(max).toBeLessThan(.000001)
    const ray = new THREE.Raycaster(new THREE.Vector3(3.13, 9, 2.077), new THREE.Vector3(0, -1, 0))
    expect(ray.intersectObject(mesh)[0].point.y).toBeCloseTo(terrain.heightAt(3.13, -2.077), 5)
    expect(mesh.receiveShadow && mesh.castShadow && world.pebbles.castShadow).toBe(true)
    expect(world.pebbles.count).toBeGreaterThan(1000)
  })

  it('地平线精确拼合边界，外层曲面服从火星长短半轴', () => {
    const dem = world.groundMesh.geometry.getAttribute('position'), globe = world.globe.geometry.getAttribute('position')
    const v = new THREE.Vector3(), boundary = new Set<string>()
    for (let i = 0; i < dem.count; i++) {
      v.fromBufferAttribute(dem, i)
      if (Math.max(Math.abs(v.x), Math.abs(v.z)) === 2048) boundary.add(v.toArray().join(','))
    }
    const count = boundary.size
    expect(count).toBeGreaterThan(300)
    for (let i = 0; i < count; i++) boundary.delete(v.fromBufferAttribute(globe, i).toArray().join(','))
    expect(boundary.size).toBe(0)
    const a = MARS_BODY.equatorialRadius + UTOPIA_LZ.elevation, b = MARS_BODY.polarRadius + UTOPIA_LZ.elevation
    for (let i = 11 * count; i < globe.count; i += 1073) {
      v.fromBufferAttribute(globe, i).sub(MARS_CENTER)
      const h = v.dot(MARS_AXIS)
      expect((v.lengthSq() - h * h) / a ** 2 + (h / b) ** 2).toBeCloseTo(1, 6)
    }
  })

  it('双道车辙随倒车维持轮距，贴合高程并支持快照回拨', () => {
    const f = marsFrame({ altitudeAglM: 0 })
    f.rover.tracks = [0,.05,.1].map(x => ({ x, y: 3, z: 0, yawRad: 0 }))
    world.update(f)
    f.rover.tracks.push({ x: .05, y: 3, z: 0, yawRad: 0 })
    world.update(f)
    const tracks = world.tracks
    expect(tracks.visible).toBe(true)
    expect(tracks.geometry.drawRange.count).toBe(36)
    const p = tracks.geometry.getAttribute('position')
    for (let i = 0; i < 16; i++) {
      expect(p.getY(i)).toBeCloseTo(terrain.heightAt(p.getX(i), -p.getZ(i)) + .008, 5)
      if ((i % 4) < 2) expect(p.getZ(i) - p.getZ(i + 2)).toBeCloseTo(TIANWEN1_SPEC.rover.trackWidthM)
    }
    f.rover.tracks.push({ x: .05, y: 3, z: 0, yawRad: Math.PI / 2 })
    world.update(f)
    expect(p.getX(16) - p.getX(18)).toBeCloseTo(TIANWEN1_SPEC.rover.trackWidthM)
    f.rover.tracks.length = 2
    world.update(f)
    expect(tracks.geometry.drawRange.count).toBe(12)
    world.update(marsFrame())
    expect(tracks.visible).toBe(false)
  })

  it('粗选址改变高精度区时沿用 HDA 几何对象，阴影与拾取更新到新区', () => {
    const geometry = world.groundMesh.geometry
    const target = { x: 32, y: 96, z: 0 }
    world.predictedTarget = target
    world.update(marsFrame())
    const prepared = geometry.attributes.position
    world.update(marsFrame({ coarseTarget: target, altitudeAglM: 800 }))
    expect(geometry.attributes.position === prepared).toBe(true)
    expect(world.groundMesh.geometry === geometry).toBe(true)
    const ray = new THREE.Raycaster(new THREE.Vector3(32, 10, -96), new THREE.Vector3(0, -1, 0))
    expect(ray.intersectObject(world.groundMesh)[0].point.y).toBeCloseTo(terrain.heightAt(32, 96), 5)
    expect(world.pebbles.boundingSphere?.center.z).toBeCloseTo(-96, -1)
    world.update(marsFrame({ coarseTarget: { ...target, y: 0 }, altitudeAglM: 800 }))
    expect(geometry.attributes.position === prepared).toBe(false)
    expect(world.pebbles.boundingSphere?.center.z).toBeCloseTo(0, -1)
    world.predictedTarget = undefined
  })

  it('地表着色器保留标准 PBR 光照，插入三平面、球面和中尺度撞击纹理', () => {
    const material = world.groundMesh.material
    const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0]
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer)
    expect(shader.fragmentShader).toContain('#include <lights_physical_fragment>')
    expect(shader.fragmentShader).toContain('w.x * vec3(0., xSlope)')
    expect(shader.fragmentShader).toContain('textureGrad(atlas')
    expect(shader.uniforms.globeAlbedo.value.image.width).toBe(2048)
    expect(shader.uniforms.impactAtlas.value.wrapT).toBe(THREE.RepeatWrapping)
  })

  it('释放 DEM、球面、实例与材质', () => {
    const geometry = vi.spyOn(world.groundMesh.geometry, 'dispose')
    const globe = vi.spyOn(world.globe.geometry, 'dispose')
    const material = vi.spyOn(world.groundMesh.material, 'dispose')
    const pebbles = vi.spyOn(world.pebbles, 'dispose')
    world.dispose()
    for (const spy of [geometry, globe, material, pebbles]) expect(spy).toHaveBeenCalledOnce()
    expect(world.group.children).toHaveLength(0)
  })
})
