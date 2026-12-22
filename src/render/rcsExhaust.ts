import * as THREE from 'three'
import type { Quat, Vec3 } from '@/types'
import { enuToThreeVector3 } from './adapters'
import { createParticleBillboards, rcsJetResponse } from './particles'

const samples = 16
const maxLife = .16

function packet(count: number) {
  return {
    t: 0, position: new THREE.Vector3(), velocity: new THREE.Vector3(), attitude: new THREE.Quaternion(),
    omega: new THREE.Vector3(),
    ports: Array.from({ length: count }, () => ({
      position: new THREE.Vector3(), direction: new THREE.Vector3(), duty: 0, diameter: 0,
    })),
  }
}

/** 每个喷口沿粒龄取样。保留最近 160 ms 的喷口位姿，关阀或换向后旧气团继续惯性运动。 */
export class RcsExhaust {
  private readonly batch
  readonly mesh
  private readonly history: ReturnType<typeof packet>[] = []
  private readonly inverse = new THREE.Quaternion()
  private readonly point = new THREE.Vector3()
  private readonly drift = new THREE.Vector3()
  private stage = ''

  constructor(name: string, private readonly count: number, noise: THREE.DataTexture) {
    this.batch = createParticleBillboards(count * samples, noise)
    const { mesh, spin } = this.batch
    this.mesh = mesh
    mesh.name = name
    mesh.material.blending = THREE.AdditiveBlending
    mesh.visible = false
    for (let i = 0; i < spin.count; i++) spin.setXY(i, i * 2.4, i * .618)
  }

  begin(t: number, position: Vec3, q: Quat, velocity?: Vec3, omegaBody?: Vec3, stage = '') {
    const history = this.history
    // 保留两段寿命，短距离回拨能重建目标时刻的余气。丢弃回拨点以后的喷口指令。
    if (stage !== this.stage) history.length = 0
    this.stage = stage
    while (history.length && history[0].t > t) history.shift()
    if (history.length && t - history[0].t > maxLife) history.length = 0
    let reuse = history[0]?.t === t ? history.shift() : undefined
    while (history.length && t - history[history.length - 1].t > 2 * maxLife) reuse = history.pop()
    const frame = reuse ?? packet(this.count)
    history.unshift(frame)
    frame.t = t
    enuToThreeVector3(position, frame.position)
    frame.attitude.set(q.x, q.z, -q.y, q.w)
    if (velocity) enuToThreeVector3(velocity, frame.velocity)
    else frame.velocity.setScalar(0)
    if (omegaBody) enuToThreeVector3(omegaBody, frame.omega)
    else frame.omega.setScalar(0)
    for (const port of frame.ports) port.duty = 0
  }

  emit(index: number, position: THREE.Vector3, direction: THREE.Vector3, duty: number, diameter: number) {
    const port = this.history[0].ports[index]
    port.position.copy(position)
    port.direction.copy(direction)
    port.duty = THREE.MathUtils.clamp(duty, 0, 1)
    port.diameter = diameter
  }

  end(expansion: number) {
    const { mesh, positionSize, colorAlpha } = this.batch
    const { history, point, drift } = this
    const current = history[0]
    this.inverse.copy(current.attitude).conjugate()
    let i = 0
    for (let k = 0; k < this.count; k++) {
      const lastActive = history.find(f => f.ports[k].duty > 0)
      if (!lastActive) continue
      const { lifetime } = rcsJetResponse(lastActive.ports[k].duty)
      let h = 0
      for (let j = 0; j < samples; j++) {
        const u = j === 0 ? 0 : (j + .31 * Math.sin(current.t * 57 - k * 2.4 - j * 1.7)) / samples
        const age = u * maxLife * (.56 + .44 * expansion) * lifetime
        while (h + 1 < history.length && (history[h].t + history[h + 1].t) / 2 > current.t - age) h++
        const source = history[h]
        const jet = source.ports[k]
        if (!jet.duty) continue
        const { opacity, scale } = rcsJetResponse(jet.duty)
        const d = u * jet.diameter * (8.5 + 10 * expansion) * scale * lifetime
        // 平移继承释放速度，旋转继承喷口切向速度。大坐标先相减，再转回当前机体系。
        drift.subVectors(source.position, current.position).addScaledVector(source.velocity, current.t - source.t)
        point.crossVectors(source.omega, jet.position).multiplyScalar(age).add(jet.position)
          .addScaledVector(jet.direction, d).applyQuaternion(source.attitude).add(drift).applyQuaternion(this.inverse)
        const width = jet.diameter * scale + d * (.27 + .4 * expansion)
        const alpha = opacity * (.37 + .4 * Math.exp(-12 * u)) * (1 - u) ** 2
        positionSize.setXYZW(i, point.x, point.y, point.z, width)
        colorAlpha.setXYZW(i, 1.64 - 1.05 * u, 1.72 - .83 * u, 2.1, alpha)
        i++
      }
    }
    mesh.geometry.instanceCount = i
    mesh.visible = i > 0
    if (mesh.visible) positionSize.needsUpdate = colorAlpha.needsUpdate = true
  }
}
