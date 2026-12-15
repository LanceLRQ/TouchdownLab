import * as THREE from 'three'
import { isOrbitalLunarProfile, type LunarRenderFrame } from '@/core/lunar/types'
import type { TerrainField } from '@/core/terrain'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { CHANGE4_GLB_NODES, CHANGE4_MAIN_NOZZLE_Y, CHANGE4_RCS_PAIR_OFFSET_M, CHANGE4_RCS_NOZZLES, type Change4Model } from './change4Model'

function exhaustGeometry(throat: number, rim: number, length: number, hot: number, fringe: number): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(throat, rim, length, 32, 12, true)
  geometry.translate(0, -length / 2, 0)
  const position = geometry.getAttribute('position')
  const colors = new Float32Array(position.count * 4)
  const color = new THREE.Color(), near = new THREE.Color(hot), far = new THREE.Color(fringe)
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i)
    const v = THREE.MathUtils.clamp(-position.getY(i) / length, 0, 1)
    const azimuth = Math.atan2(z, x)
    const radius = throat + (rim - throat) * v ** 0.86
    const scale = radius / Math.hypot(x, z)
    position.setXYZ(i, x * scale, -length * v, z * scale)
    color.copy(near).lerp(far, Math.sqrt(v))
    const filament = 0.84 + 0.16 * Math.cos(6 * azimuth + 0.8 * v) * Math.cos(3 * azimuth)
    colors.set([color.r, color.g, color.b, (1 - v) ** 1.65 * filament], i * 4)
  }
  return geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4))
}

function exhaustMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.DoubleSide, forceSinglePass: true, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  })
}

const PARTICLES = 256
const DUST_STREAKS = 32
const goldenAngle = Math.PI * (3 - Math.sqrt(5))

export class LunarPlume {
  /** Attached to the active propulsion stage in its local Y-up frame. */
  readonly object = new THREE.Group()
  /** Dust grains and the diffuse sheet are both in world space. */
  readonly dust = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({ size: 0.085, vertexColors: true, transparent: true, depthWrite: false }),
  )
  private readonly haze = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshLambertMaterial({
    color: 0xc9beac, vertexColors: true, transparent: true, depthWrite: false,
    side: THREE.DoubleSide, forceSinglePass: true,
  }))
  readonly deflector = new THREE.Group()
  private readonly splitGeometry = exhaustGeometry(.15, .91, 5.6, 0xfff6ce, 0xff8030)
  private readonly splitMaterial = exhaustMaterial()
  private readonly outer = new THREE.Mesh(exhaustGeometry(0.20, 2.4, 2.75, 0xb9c5ff, 0x8b74e0), exhaustMaterial())
  private readonly core = new THREE.Mesh(exhaustGeometry(0.14, 0.93, 2.15, 0xffe2ba, 0xc6b5dd), exhaustMaterial())
  private readonly rcsLargeGeometry = exhaustGeometry(0.038, 0.30, 0.9, 0xd9ecff, 0x928acd)
  private readonly rcsTwinGeometry = (() => {
    const lobes = [-1, 1].map(side => this.rcsLargeGeometry.clone()
      .scale(0.82, 1, 0.82).translate(side * CHANGE4_RCS_PAIR_OFFSET_M, 0, 0))
    const pair = mergeGeometries(lobes)!
    for (const lobe of lobes) lobe.dispose()
    return pair
  })()
  private readonly rcsSmallGeometry = exhaustGeometry(0.016, 0.13, 0.38, 0xffebcf, 0xa1c4ec)
  private readonly rcsMaterial = exhaustMaterial()
  private readonly rcs = CHANGE4_RCS_NOZZLES.map(nozzle => {
    const geometry = nozzle.paired ? this.rcsTwinGeometry : nozzle.ratedN === 150 ? this.rcsLargeGeometry : this.rcsSmallGeometry
    const jet = new THREE.Mesh(geometry, this.rcsMaterial)
    jet.name = nozzle.name + '-exhaust'
    this.object.add(jet)
    // Ascender pods sit on the diagonals, 45° from the lander's opposing pairs.
    const side = Math.sign(nozzle.axis === 'x' ? nozzle.position.z : nozzle.position.x)
    const arm = new THREE.Vector3(side, 0, nozzle.axis === 'y' ? -side : side).normalize()
    const down = new THREE.Vector3(0, -1, 0)
    const exhaust = nozzle.axis === 'z' ? new THREE.Vector3(-arm.z, 0, arm.x).multiplyScalar(nozzle.polarity)
      : down.clone().applyQuaternion(nozzle.rotation)
    const pod = {
      position: arm.multiplyScalar(.94).setY(.50).addScaledVector(exhaust, .148),
      rotation: new THREE.Quaternion().setFromUnitVectors(down, exhaust),
    }
    return { ...nozzle, jet, pod }
  })
  private readonly dustPositions = new THREE.BufferAttribute(new Float32Array(PARTICLES * 3), 3).setUsage(THREE.DynamicDrawUsage)
  // Four radial stations, each with a transparent edge on either side of the illuminated center.
  private readonly hazePositions = new THREE.BufferAttribute(new Float32Array(DUST_STREAKS * 12 * 3), 3)
    .setUsage(THREE.DynamicDrawUsage)

  constructor(private readonly model?: Pick<Change4Model, 'getAssetNozzlePose'>) {
    this.object.name = 'lunar-vacuum-plumes'
    this.outer.name = 'lunar-main-expansion'
    this.core.name = 'lunar-main-core'
    this.dust.name = 'lunar-radial-dust'
    this.haze.name = 'lunar-diffuse-dust'
    // Close LCAM views resolve individual point sprites. Feather their silhouettes into the sheet.
    const size = 32, pixels = new Uint8Array(size * size * 4)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = (2 * x + 1) / size - 1, v = (2 * y + 1) / size - 1
        const radius = Math.sqrt(u * u + 1.38 * v * v + 0.26 * u * v)
        pixels[(y * size + x) * 4 + 1] = 255 * (1 - THREE.MathUtils.smoothstep(radius, 0.14, 1))
      }
    }
    const grainMask = new THREE.DataTexture(pixels, size, size)
    grainMask.minFilter = grainMask.magFilter = THREE.LinearFilter
    grainMask.needsUpdate = true
    this.dust.material.alphaMap = grainMask
    this.dust.frustumCulled = this.haze.frustumCulled = false
    this.outer.position.y = this.core.position.y = CHANGE4_MAIN_NOZZLE_Y
    this.object.add(this.outer, this.core)
    const grains = new Float32Array(PARTICLES * 3)
    const shade = new THREE.Color(), sunlit = new THREE.Color(0xd8cbb4), shadow = new THREE.Color(0x766f69)
    for (let i = 0; i < PARTICLES; i++) {
      shade.copy(shadow).lerp(sunlit, (0.5 + i * 0.61803398875) % 1).toArray(grains, i * 3)
    }
    this.dust.geometry.setAttribute('position', this.dustPositions).setAttribute('color', new THREE.BufferAttribute(grains, 3))
    const indices: number[] = []
    const rgba = new Float32Array(this.hazePositions.count * 4), normals = new Float32Array(this.hazePositions.count * 3)
    for (let i = 0; i < this.hazePositions.count; i++) {
      const station = Math.floor(i / 3) % 4, side = i % 3
      const alpha = side === 1 && station === 1 ? 0.76 : side === 1 && station === 2 ? 0.32 : 0
      rgba.set([1, 1, 1, alpha], i * 4)
      normals[i * 3 + 1] = 1
      if (station < 3 && side < 2) indices.push(i, i + 3, i + 1, i + 3, i + 4, i + 1)
    }
    this.haze.geometry.setIndex(indices).setAttribute('position', this.hazePositions)
      .setAttribute('color', new THREE.BufferAttribute(rgba, 4)).setAttribute('normal', new THREE.BufferAttribute(normals, 3))
    this.deflector.name = 'CE5_DEFLECTOR_PLUMES'
    this.deflector.visible = false
    for (let i = 0; i < 4; i++) {
      const jet = new THREE.Mesh(this.splitGeometry, this.splitMaterial)
      const angle = (i + .5) * Math.PI / 2
      jet.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle)))
      this.deflector.add(jet)
    }
    this.dust.add(this.haze, this.deflector)
  }

  update(frame: LunarRenderFrame, terrain: Pick<TerrainField, 'heightAt'>): void {
    const split = frame.ascent?.deflectorPlume ?? 0
    this.deflector.visible = split > 0
    if (frame.ascent && split > 0) {
      const { padPosition: p, padAttitude: q } = frame.ascent
      this.deflector.quaternion.set(q.x, q.z, -q.y, q.w)
      this.deflector.position.set(p.x, p.z, -p.y)
      this.deflector.translateY(.95)
      this.splitMaterial.opacity = split * (.89 + .1 * Math.sin(frame.t * 67))
      this.deflector.scale.setScalar(.7 + .3 * split)
    }
    const cutoff = frame.gammaCutoff
    const cutoffAge = cutoff ? frame.t - cutoff.t : -1
    const stopped = cutoffAge >= 0 || frame.phase === 'FREE_FALL_TOUCHDOWN' || frame.phase === 'TOUCHDOWN' || frame.phase === 'FAILED'
    const throttle = stopped ? 0 : THREE.MathUtils.clamp(frame.mainThrottle, 0, 1)
    this.outer.visible = this.core.visible = throttle > 0
    if (throttle > 0) {
      const nozzle = this.model?.getAssetNozzlePose(CHANGE4_GLB_NODES.mainNozzle)
      for (const flame of [this.core, this.outer]) {
        if (frame.ascent) {
          flame.position.set(0, -.23, 0)
          flame.quaternion.identity()
        } else if (nozzle) {
          flame.position.copy(nozzle.position)
          flame.quaternion.copy(nozzle.rotation)
        } else {
          flame.position.set(0, CHANGE4_MAIN_NOZZLE_Y, 0)
          flame.quaternion.identity()
        }
      }
      const proximity = THREE.MathUtils.clamp(1 - frame.altitudeM / 40, 0, 1)
      const braking = isOrbitalLunarProfile(frame.profile)
        ? THREE.MathUtils.smoothstep(frame.sphericalAltitudeM ?? frame.altitudeM, 2400, 6500) * throttle : 0
      const spread = (1 + 0.45 * braking) * (0.68 + Math.sqrt(throttle) * 0.54) * (1 + proximity * 0.24)
      const length = (1 + 0.80 * braking) * (0.70 + throttle * 0.74) * (1 - proximity * 0.21)
      const expansion = frame.ascent ? .65 * spread : spread
      const plumeLength = frame.ascent ? Math.min(.86 * length, (frame.ascent.clearanceM + .12) / 2.75) : length
      this.outer.scale.set(expansion, plumeLength, expansion)
      this.core.scale.set(expansion, plumeLength * (0.975 + 0.025 * Math.sin(frame.t * 37)), expansion)
      this.outer.material.opacity = (0.31 + 0.16 * braking) * Math.sqrt(throttle)
      this.core.material.opacity = (0.64 + 0.15 * braking) * Math.sqrt(throttle)
    }
    const { x, y, z } = frame.rcsThrottle
    const demandAxes = frame.ascent || frame.rendezvous ? { x: (x + y) * Math.SQRT1_2, y: (y - x) * Math.SQRT1_2, z } : frame.rcsThrottle
    for (const mount of this.rcs) {
      const { axis, polarity, ratedN, name, jet } = mount
      const demand = polarity * demandAxes[axis]
      const duty = THREE.MathUtils.clamp(ratedN === 150 ? (demand - 0.18) / 0.82 : demand / 0.24, 0, 1)
      const pulse = (frame.t * (ratedN === 150 ? 8 : 12)) % 1
      jet.visible = pulse < duty
      if (!jet.visible) continue
      const nozzle = frame.ascent || frame.rendezvous ? mount.pod : this.model?.getAssetNozzlePose(name) ?? mount
      jet.position.copy(nozzle.position)
      jet.quaternion.copy(nozzle.rotation)
      const length = 0.65 + 0.35 * duty
      jet.scale.set(1, length, 1)
    }
    this.rcsMaterial.opacity = 0.72

    // After cutoff, freeze the emitting footprint and advance only the grains already in flight.
    const residual = cutoff && cutoffAge >= 0 ? cutoff : undefined
    const source = frame.ascent?.padPosition ?? residual?.position ?? frame.position
    const altitude = residual ? source.z - terrain.heightAt(source.x, source.y) : frame.altitudeM
    const dustThrottle = residual?.throttle ?? throttle
    const falloff = residual ? Math.max(0, 1 - cutoffAge / 1.1) ** 2 : 1
    const pressure = frame.ascent ? Math.sqrt(split) : Math.sqrt(dustThrottle) * THREE.MathUtils.clamp(1 - altitude / 40, 0, 1) ** 1.3 * falloff
    this.dust.visible = pressure > 0
    if (!this.dust.visible) return
    this.dust.material.opacity = 0.90 * pressure
    this.haze.material.opacity = 0.68 * pressure
    const clock = residual?.t ?? frame.t, coast = residual ? cutoffAge : 0
    const spread = 4 + 5 * split + 0.15 * altitude + 5 * Math.sqrt(dustThrottle)
    for (let i = 0; i < PARTICLES; i++) {
      const azimuth = i * goldenAngle + 0.07 * Math.sin(i * 0.61)
      const speed = 0.55 + (i % 9) * 0.075
      const age = (clock * speed + i * 0.61803398875) % 1
      const radius = 0.42 + spread * (age + coast * speed)
      const x = source.x + radius * Math.cos(azimuth), y = source.y + radius * Math.sin(azimuth)
      const flight = Math.min(1, age + coast * speed)
      const h = terrain.heightAt(x, y) + 0.035 + (0.55 + 3 * split + 0.55 * (i % 5) / 4) * flight * (1 - flight)
      this.dustPositions.setXYZ(i, x, h, -y)
    }
    this.dustPositions.needsUpdate = true
    for (let i = 0; i < DUST_STREAKS; i++) {
      const angle = i * goldenAngle + 0.08 * Math.sin(i * 0.7)
      const length = spread * (0.75 + 0.35 * Math.sin(clock * 2.2 + i * 1.9))
      for (let j = 0; j < 12; j++) {
        const u = Math.floor(j / 3) / 3
        const radius = 0.45 + coast * 4.2 + u * length
        const a = angle + (j % 3 - 1) * (0.08 + 0.055 * u) + 0.04 * Math.sin(angle + u * 5)
        const x = source.x + radius * Math.cos(a), y = source.y + radius * Math.sin(a)
        this.hazePositions.setXYZ(i * 12 + j, x, terrain.heightAt(x, y) + 0.045 + (0.18 + split) * u * (1 - u), -y)
      }
    }
    this.hazePositions.needsUpdate = true
  }

  dispose(): void {
    this.splitGeometry.dispose()
    this.splitMaterial.dispose()
    this.deflector.clear()
    this.outer.geometry.dispose()
    this.outer.material.dispose()
    this.core.geometry.dispose()
    this.core.material.dispose()
    this.rcsLargeGeometry.dispose()
    this.rcsSmallGeometry.dispose()
    this.rcsTwinGeometry.dispose()
    this.rcsMaterial.dispose()
    this.haze.geometry.dispose()
    this.haze.material.dispose()
    this.dust.geometry.dispose()
    this.dust.material.alphaMap?.dispose()
    this.dust.material.dispose()
    this.object.removeFromParent()
    this.dust.removeFromParent()
  }
}
