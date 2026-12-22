import * as THREE from 'three'
import { isOrbitalLunarProfile, type LunarRenderFrame } from '@/core/lunar/types'
import type { TerrainField } from '@/core/terrain'
import { RcsExhaust } from '../rcsExhaust'
import { createSpacecraftPlume, updateSpacecraftPlume } from '../spacecraftPlume'
import { tileableNoiseTexture } from '../textures'
import { CHANGE4_GLB_NODES, CHANGE4_MAIN_NOZZLE_Y, CHANGE4_RCS_PAIR_OFFSET_M, CHANGE4_RCS_NOZZLES, type Change4Model } from './change4Model'
import { ASCENDER_PORTS } from './change5StackModel'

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
  private readonly noise = tileableNoiseTexture({ size: 256, seed: 0xce45 })
  private readonly split = createSpacecraftPlume(this.noise)
  private readonly outer = createSpacecraftPlume(this.noise)
  private readonly core = new THREE.PointLight(0xffcf94, 0, 5)
  private readonly rcs = new RcsExhaust('lunar-rcs', CHANGE4_RCS_NOZZLES.length * 2, this.noise)
  private readonly direction = new THREE.Vector3()
  private readonly mouth = new THREE.Vector3()
  private readonly mounts = [...CHANGE4_RCS_NOZZLES, ...ASCENDER_PORTS].map(port => {
    const mount = new THREE.Object3D()
    mount.name = port.name + '-exhaust'
    this.object.add(mount)
    return { port, mount }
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
    this.object.add(this.outer, this.core, this.rcs.mesh)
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
      const jet = i === 0 ? this.split : this.split.clone()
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
      updateSpacecraftPlume(this.split, { t: frame.t, throttle: split, radius: .15, length: 5.6, spread: .5 })
      for (const jet of this.deflector.children) {
        jet.visible = this.split.visible
        jet.scale.copy(this.split.scale)
      }
    }
    const cutoff = frame.gammaCutoff
    const cutoffAge = cutoff ? frame.t - cutoff.t : -1
    const stopped = cutoffAge >= 0 || frame.phase === 'FREE_FALL_TOUCHDOWN' || frame.phase === 'TOUCHDOWN' || frame.phase === 'FAILED'
    const throttle = stopped ? 0 : THREE.MathUtils.clamp(frame.mainThrottle, 0, 1)
    const nozzle = this.model?.getAssetNozzlePose(CHANGE4_GLB_NODES.mainNozzle)
    if (nozzle && !frame.ascent) {
      this.outer.position.copy(nozzle.position)
      this.outer.quaternion.copy(nozzle.rotation)
    } else {
      this.outer.position.set(0, frame.ascent ? -.23 : CHANGE4_MAIN_NOZZLE_Y, 0)
      this.outer.quaternion.identity()
    }
    const proximity = THREE.MathUtils.clamp(1 - frame.altitudeM / 40, 0, 1)
    const braking = isOrbitalLunarProfile(frame.profile)
      ? THREE.MathUtils.smoothstep(frame.sphericalAltitudeM ?? frame.altitudeM, 2400, 6500) * throttle : 0
    const power = updateSpacecraftPlume(this.outer, {
      t: frame.t, throttle, radius: frame.ascent ? .177 : .24, length: frame.ascent ? 3.5 : 4 + 3.1 * braking,
      spread: 1.25 + .52 * proximity, ignitionS: frame.engineIgnitionS,
      cutoffS: frame.engineCutoffS ?? cutoff?.t, cutoffThrottle: cutoff?.throttle,
      clearance: frame.ascent ? frame.ascent.clearanceM + .12 : frame.nozzleClearanceM ?? frame.altitudeM + this.outer.position.y,
    })
    this.core.position.copy(this.outer.position)
    this.core.intensity = 1.8 * power

    const ascending = !!(frame.ascent || frame.rendezvous)
    // 远程导引压缩了轨道时间，释放速度必须和未压缩的粒龄配对。
    this.rcs.begin(frame.rendezvous?.phasingElapsedS ?? frame.t, frame.position, frame.attitude, frame.velocity, frame.angularVelocity,
      ascending ? 'ascender' : frame.vehicle)
    // 粒子按占空比调节亮度、尺寸与寿命。按渲染帧采样开关相位会漏掉短脉冲。
    let i = 0
    for (const { port, mount } of this.mounts) {
      mount.visible = false
      if (ascending !== ('duty' in port)) continue
      const index = i++ * 2
      if ('duty' in port) {
        const duty = port.duty(frame)
        if (duty <= 1e-8) continue
        mount.visible = true
        mount.position.copy(port.position)
        mount.quaternion.copy(port.rotation)
        this.rcs.emit(index, port.position, port.direction, duty, .081)
      } else {
        const demand = port.polarity * frame.rcsThrottle[port.axis]
        const large = port.ratedN === 150
        const duty = large ? (demand - .18) / .82 : demand / .24
        if (duty <= 1e-8) continue
        const pose = this.model?.getAssetNozzlePose(port.name) ?? port
        mount.visible = true
        mount.position.copy(pose.position)
        mount.quaternion.copy(pose.rotation)
        this.direction.set(0, -1, 0).applyQuaternion(pose.rotation)
        if (port.paired && frame.vehicle !== 'CHANGE5') {
          for (let side = 0; side < 2; side++) {
            this.mouth.set((2 * side - 1) * CHANGE4_RCS_PAIR_OFFSET_M, 0, 0).applyQuaternion(pose.rotation).add(pose.position)
            this.rcs.emit(index + side, this.mouth, this.direction, duty, .062)
          }
        } else this.rcs.emit(index, pose.position, this.direction, duty, large ? .076 : .032)
      }
    }
    this.rcs.end(1)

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
    this.split.geometry.dispose()
    this.split.material.dispose()
    this.deflector.clear()
    this.outer.geometry.dispose()
    this.outer.material.dispose()
    this.core.dispose()
    this.rcs.mesh.geometry.dispose()
    this.rcs.mesh.material.dispose()
    this.noise.dispose()
    this.haze.geometry.dispose()
    this.haze.material.dispose()
    this.dust.geometry.dispose()
    this.dust.material.alphaMap?.dispose()
    this.dust.material.dispose()
    this.object.removeFromParent()
    this.dust.removeFromParent()
  }
}
