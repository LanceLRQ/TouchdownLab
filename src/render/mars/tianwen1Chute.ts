import * as THREE from 'three'
import { marsChuteBreathing, TIANWEN1_SPEC as spec, type MarsRenderFrame, type MarsTerrainField } from '@/core/mars'
import type { MarsTextures } from './marsTextures'

const { chute } = spec
const { clamp, smoothstep, lerp } = THREE.MathUtils
const samples = chute.lines * 8, stride = samples + 1
const up = new THREE.Vector3(0, 1, 0)

/** 盘、带独立裁片。每幅八个周向采样，缝口只有沿经线方向的承力织带。 */
function cloth(disk: boolean) {
  const rows = disk ? 24 : 6
  const vertices: number[] = [], uvs: number[] = [], indices: number[] = []
  for (let row = 0; row <= rows; row++) {
    const v = row / rows
    for (let col = 0; col <= samples; col++) {
      const u = col / samples, a = u * 2 * Math.PI
      const gore = u * chute.lines % 1, puff = Math.sin(gore * Math.PI)
      const tooth = 2 * Math.abs(gore - .5)
      const r = disk ? .52 + 7.18 * Math.sin(v * 1.34) / Math.sin(1.34) : 7.82 + .16 * v
      const y = disk ? 12.54 - 5.3 * (1 - Math.cos(v * 1.34)) : 7.76 - v * (1.15 + .61 * tooth)
      const radius = r - .11 * (1 - puff) * (disk ? v : 1)
      vertices.push(radius * Math.sin(a), y + .14 * puff * Math.sin(Math.PI * v), radius * Math.cos(a))
      uvs.push(u, disk ? 1 - .69 * v : .27 * (1 - v))
      const i = row * stride + col
      if (row < rows && col < samples) indices.push(i, i + stride, i + 1, i + 1, i + stride, i + stride + 1)
    }
  }
  const geometry = new THREE.BufferGeometry().setIndex(indices)
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.computeVertexNormals()
  return { geometry, rest: vertices, edge: rows * stride }
}

export function buildDgb(parent: THREE.Group, textures: MarsTextures, terrain: MarsTerrainField) {
  const rig = new THREE.Group(), canopy = new THREE.Group()
  rig.position.y = 1.93
  rig.name = 'DGB'
  parent.add(rig)
  const fabric = new THREE.MeshStandardMaterial({ ...textures.canopy, side: THREE.DoubleSide })
  fabric.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      #if NUM_DIR_LIGHTS > 0
        float transmitted = max(0., -dot(normal, directionalLights[0].direction));
        totalEmissiveRadiance += diffuseColor.rgb * directionalLights[0].color * (.13 * transmitted);
      #endif`)
  }
  const disk = cloth(true), band = cloth(false)
  for (const piece of [disk, band]) {
    const mesh = new THREE.Mesh(piece.geometry, fabric)
    mesh.name = piece === disk ? 'DGB-disk' : 'DGB-sawtooth-band'
    canopy.add(mesh)
  }
  const cord = new THREE.MeshStandardMaterial({ color: 0xf1d7ae, roughness: .81 })
  const cable = new THREE.CylinderGeometry(1, 1, 1, 6)
  const riser = new THREE.Mesh(cable, cord)
  riser.name = 'DGB-main-riser'
  const bag = new THREE.Mesh(new THREE.CapsuleGeometry(.19, .53, 6, 16), cord)
  bag.name = 'mortar-bag'
  rig.add(riser, canopy, bag)
  const lines = Array.from({ length: chute.lines }, (_, i) => {
    const line = new THREE.Mesh(cable, cord), bridge = new THREE.Mesh(cable, cord)
    line.name = 'DGB-line-' + i
    bridge.name = 'DGB-gap-tape-' + i
    rig.add(line)
    canopy.add(bridge)
    return { line, bridge }
  })
  const a = new THREE.Vector3(), b = new THREE.Vector3(), delta = new THREE.Vector3()
  function join(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3, r: number) {
    mesh.position.lerpVectors(from, to, .5)
    delta.subVectors(to, from)
    mesh.scale.set(r, delta.length(), r)
    mesh.quaternion.setFromUnitVectors(up, delta.normalize())
  }

  let previousDrop = 0, previousYaw = 0
  const impact = new THREE.Vector3()
  return (frame: MarsRenderFrame) => {
    const debris = frame.backshellDebris
    rig.visible = frame.chuteAttached || !!debris
    if (!rig.visible) return
    // 抛背罩后主状态的充气率已归零，伞随背罩独立下降。绝对时间允许逐帧回拨。
    const age = frame.chuteTimeS === undefined ? chute.inflationS : frame.t - frame.chuteTimeS
    const stretch = clamp(age * chute.mortarSpeedMps / chute.lengthM, .001, 1)
    const inflation = debris ? 1 : frame.chuteInflation
    const drop = debris?.impactTimeS === undefined ? 0 : smoothstep(frame.t - debris.impactTimeS, 0, 5.6)
    // 伞布落稳后，平台移动引起的微小风向投影变化不应使整张伞布重新采样地形。
    // 仅对静止姿态按 10 微弧度取整，伞缘误差小于 0.3 mm，回拨仍由当帧决定。
    const windYaw = Math.atan2(-frame.windEnu.y, frame.windEnu.x)
    const yaw = drop === 1 ? Math.round(windYaw * 1e5) / 1e5 : windYaw
    if (drop === 1 && previousDrop === 1 && impact.equals(parent.position) && previousYaw === yaw) return
    const oscillation = .06 * marsChuteBreathing(age, inflation) + .011 * Math.sin(4.3 * age)
    const radius = .025 + .975 * Math.sqrt(inflation) * (1 + oscillation * (1 - drop))
    rig.rotation.z = -frame.chuteSwingRad
    canopy.scale.set(radius, stretch * (.52 + .48 * inflation), radius)
    canopy.position.set(0, stretch * chute.riserM, 0)
    if (drop) {
      // 背罩落地后伞绳顺风伏倒。伞布边缘先接地，泄气后的盘、带分开摊在 DEM 上。
      const p = parent.position
      impact.copy(p)
      previousYaw = yaw
      const dx = Math.cos(yaw), dz = Math.sin(yaw), swing = drop * Math.PI / 2
      const reach = .94 * chute.riserM * Math.sin(swing)
      const x = p.x + dx * reach, z = p.z + dz * reach
      const ground = terrain.heightAt(x, -z) - p.y - rig.position.y + .08
      canopy.position.set(dx * reach, chute.riserM * Math.cos(swing) + ground * Math.sin(swing), dz * reach)
      for (const { geometry, rest } of [disk, band]) {
        const pos = geometry.attributes.position
        for (let i = 0; i < pos.count; i++) {
          const u = rest[3 * i], h = rest[3 * i + 1], v = rest[3 * i + 2]
          const along = 7.5 + .46 * (h - 8) - .19 * (dx * u + dz * v)
          const fx = u + dx * along * drop, fz = v + dz * along * drop
          const floor = terrain.heightAt(x + fx, -z - fz) - p.y - rig.position.y - ground
          const wrinkle = .16 + .08 * Math.sin(6 * u + h) + .045 * Math.cos(3 * v)
          pos.setXYZ(i, fx, lerp(h, floor + wrinkle, drop), fz)
        }
        pos.needsUpdate = true
        geometry.computeVertexNormals()
        geometry.computeBoundingSphere()
      }
    } else if (previousDrop) {
      for (const { geometry, rest } of [disk, band]) {
        const pos = geometry.attributes.position
        pos.array.set(rest)
        pos.needsUpdate = true
        geometry.computeVertexNormals()
        geometry.computeBoundingSphere()
      }
    }
    previousDrop = drop
    const bottom = band.geometry.attributes.position
    join(riser, a.setScalar(0), canopy.position, .025)
    for (const [i, { line, bridge }] of lines.entries()) {
      const index = i * samples / chute.lines
      a.fromBufferAttribute(bottom, index)
      b.fromBufferAttribute(disk.geometry.attributes.position, disk.edge + index)
      join(bridge, a, b, .019)
      b.fromBufferAttribute(bottom, band.edge + index).multiply(canopy.scale).add(canopy.position)
      join(line, canopy.position, b, .012)
    }
    bag.visible = inflation < .18
    bag.position.set(0, chute.lengthM * stretch, 0)
    bag.scale.setScalar(1 - smoothstep(inflation, 0, .18))
  }
}
