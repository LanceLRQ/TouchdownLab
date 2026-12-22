import { V } from '@/core/math'

// 工程镜像布局。+Z 朝舱顶，exhaust 指排气方向，反推力与之相反。
// 同一组喷口共用占空比，使平台平移时抵消力矩，调姿时抵消合力。
function port(azimuth: number, radius: number, x: number, z: number, tangent: number, up: number, outward = 0, ratedN = 250) {
  const c = Math.cos(azimuth), s = Math.sin(azimuth)
  const base = V.create(x * c + radius * s, x * s - radius * c, z)
  const exhaust = V.normalize(V.create(tangent * c + outward * s, tangent * s - outward * c, up))
  const position = V.add(base, V.scale(exhaust, ratedN === 25 ? .066 : .103))
  const force = V.scale(exhaust, -ratedN)
  return { position, exhaust, ratedN, force, torque: V.cross(position, force) }
}

const signs = [-1, 1]
export const SHELL_PORTS = [0, 1, 2].flatMap(i => {
  const a = (i + .5) * 2 * Math.PI / 3
  return [
    ...signs.map(k => port(a, 1.435, k * .12, .82, k, 0, .32)),
    ...signs.map(k => port(a, 1.435, 0, .82 + k * .07, 0, k, .48, 25)),
  ]
})

// 四组对置的切向平移喷口、四组垂直姿控喷口、两组偏航喷口及两组三联精调喷口。
export const LANDER_BANKS = signs.flatMap(k => [0, 1].flatMap(i => {
  const a = i * Math.PI / 2
  return [
    [a, a + Math.PI].map((angle, j) => {
      const side = j ? -k : k
      return port(angle, 1.195, .12 * side, 0, side, 0)
    }),
    [a, a + Math.PI].map((angle, j) => port(angle, 1.195, 0, (j ? -k : k) * .07, 0, j ? -k : k)),
  ]
}).concat([
  [0, Math.PI].map(a => port(a + (k > 0 ? 0 : Math.PI / 2), 1.195, .12 * k, .095, k, 0)),
  [0, 1, 2].map(i => port(i * 2 * Math.PI / 3, 1.115, .06 * k, -.15, k, 0, .38, 25)),
]))

export const LANDER_PORTS = LANDER_BANKS.flat()
export const LANDER_OUTPUTS = LANDER_BANKS.map(bank => ({
  force: bank.reduce((v, p) => V.add(v, p.force), V.zero()),
  torque: bank.reduce((v, p) => V.add(v, p.torque), V.zero()),
}))

/** 独立计算各阀的总质量流量，成对反向喷气的合力为零但仍耗油。 */
export function marsRcsOutput(duty: readonly number[], ports = LANDER_PORTS) {
  let force = V.zero(), torque = V.zero(), totalN = 0
  for (let i = 0; i < duty.length; i++) {
    const d = duty[i]
    if (!d) continue
    const p = ports[i]
    force = V.add(force, V.scale(p.force, d))
    torque = V.add(torque, V.scale(p.torque, d))
    totalN += p.ratedN * d
  }
  return { force, torque, totalN }
}
