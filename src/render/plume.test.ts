import { describe, it, expect, vi } from 'vitest'
import * as THREE from 'three'
import type { ActuatorState, DerivedState } from '@/types'
import { ATMOSPHERE } from '@/core/constants'
import { createActuatorState } from '@/vehicle/actuators'
import { PlumeSystem, firingEngineIndices, perEngineIntensity, plumeExpansionFromDensity } from './plume'
import { NewShepardModel } from './newShepard'
import { SUPER_HEAVY_PLUME } from './superHeavy'
import { b23NozzleDemo, SH_CATCH_T } from './demoStarship'
import { STARSHIP_PLUME } from './starshipBody'
import type { PlumeProfile } from './vehicleModel'

it.each([
  [1.2, 0, 0],
  [1, 0, 0],
  [0.16, 0.12, 0.18],
  [0.015, 0.32, 0.38],
  [0.001, 0.56, 0.62],
  [1e-5, 1, 1],
  [0, 1, 1],
  [-0.01, 1, 1],
])('密度比 %s 对应指定的尾焰膨胀区间', (densityRatio, min, max) => {
  const expansion = plumeExpansionFromDensity(densityRatio)
  expect(expansion).toBeGreaterThanOrEqual(min)
  expect(expansion).toBeLessThanOrEqual(max)
})

describe('尾焰点火台数映射', () => {
  it('台数与参与点火的发动机索引一一对应（0 = 中心机）', () => {
    expect(firingEngineIndices(0)).toEqual([])
    expect(firingEngineIndices(1)).toEqual([0])
    expect(firingEngineIndices(3)).toHaveLength(3)
    expect(firingEngineIndices(3)).toContain(0)
    expect(firingEngineIndices(9)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('3 台点火时两台外圈机关于中心对称（外圈 8 台按 45° 均布，索引差 4 = 相隔 180°）', () => {
    const [, a, b] = firingEngineIndices(3)
    expect(Math.abs(a! - b!)).toBe(4)
  })

  it('单台亮度随台数递减，但台数越多总亮度仍越高（叠加不能反而变暗）', () => {
    const counts = [1, 3, 9] as const
    const single = counts.map((n) => perEngineIntensity(n))
    const total = counts.map((n) => perEngineIntensity(n) * n)
    expect(single[0]).toBeGreaterThan(single[1]!)
    expect(single[1]).toBeGreaterThan(single[2]!)
    expect(total[1]).toBeGreaterThan(total[0]!)
    expect(total[2]).toBeGreaterThan(total[1]!)
  })
})

it('多机切换清掉已关喷口，倒计时的负时间仍产生可复现的错相频闪', () => {
  const mounts = Array.from({ length: 9 }, () => new THREE.Object3D())
  const firingIndices = vi.fn(firingEngineIndices)
  const plumes = new PlumeSystem({
    getEngineExhaustMounts: () => mounts,
    plumeProfile: { propellant: 'KEROSENE', minLength: 4, maxLength: 42, exitRadii: mounts.map(() => 0.4), firingIndices, perEngineIntensity },
  })
  firingIndices.mockClear()
  const meshes = mounts.map(m => m.getObjectByName('engine-plume') as THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>)
  const derived = { airDensity: ATMOSPHERE.seaLevelDensity } as DerivedState
  const actuator = { enginesFiring: 9, throttleActual: 1 } as ActuatorState

  plumes.update(derived, actuator, -1)
  expect(meshes.every(m => m.visible)).toBe(true)
  const intensities = meshes.map(m => m.material.uniforms.uIntensity.value)
  expect(intensities.every(Number.isFinite)).toBe(true)
  expect(new Set(intensities).size).toBeGreaterThan(1)
  plumes.update(derived, actuator, -1)
  expect(meshes.map(m => m.material.uniforms.uIntensity.value)).toEqual(intensities)

  actuator.enginesFiring = 3
  plumes.update(derived, actuator, 3)
  expect(meshes.map((m, i) => m.visible ? i : -1).filter(i => i >= 0)).toEqual([...firingEngineIndices(3)].sort())
  actuator.throttleActual = 0
  plumes.update(derived, actuator, 4)
  expect(meshes.every(m => !m.visible)).toBe(true)
  expect(firingIndices).not.toHaveBeenCalled()
  plumes.dispose()
})

function createPlumeFixture(propellant: PlumeProfile['propellant'] = 'KEROSENE', airDensity: number = ATMOSPHERE.seaLevelDensity) {
  const mounts = Array.from({ length: 9 }, () => new THREE.Object3D())
  const plumes = new PlumeSystem({
    getEngineExhaustMounts: () => mounts,
    plumeProfile: { propellant, minLength: 4, maxLength: 42, exitRadii: mounts.map(() => 0.4), firingIndices: firingEngineIndices, perEngineIntensity },
  })
  const meshes = mounts.map(m => m.getObjectByName('engine-plume') as THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>)
  const light = mounts[0]!.children.find(child => child instanceof THREE.PointLight)!
  const actuator = { ...createActuatorState(), throttleActual: 1 }
  const derived = { airDensity } as DerivedState
  return {
    plumes, mounts, meshes, light, uniforms: meshes[0]!.material.uniforms,
    update(enginesFiring: number, timeS: number, density = airDensity, catchLanding = false) {
      actuator.enginesFiring = enginesFiring
      derived.airDensity = density
      return plumes.update(derived, actuator, timeS, catchLanding)
    },
  }
}

it.each([
  { propellant: 'KEROSENE', core: [1.0, 0.90, 0.62], body: [1.0, 0.44, 0.08], rim: [0.98, 0.24, 0.04], lightHex: 0xffa860 },
  { propellant: 'METHANE', core: [0.80, 0.92, 1.0], body: [0.48, 0.66, 1.0], rim: [0.96, 0.34, 0.62], lightHex: 0xa698ff },
  { propellant: 'HYDROGEN', core: [0.86, 0.94, 1.0], body: [0.98, 0.72, 0.48], rim: [0.92, 0.56, 0.42], lightHex: 0xcadcff },
] as const)('$propellant 在海平面使用对应的尾焰和灯光颜色', ({ propellant, core, body, rim, lightHex }) => {
  const { plumes, uniforms, light, update } = createPlumeFixture(propellant)
  update(1, 0)
  expect(uniforms.uCoreColor.value.toArray()).toEqual(core.map(channel => expect.closeTo(channel, 8)))
  expect(uniforms.uBodyColor.value.toArray()).toEqual(body.map(channel => expect.closeTo(channel, 8)))
  expect(uniforms.uRimColor.value.toArray()).toEqual(rim.map(channel => expect.closeTo(channel, 8)))
  expect(light.color.getHex()).toBe(lightHex)
  plumes.dispose()
})

it('氢氧内外焰在稀薄大气中趋于通透蓝紫，海平面也比煤油淡', () => {
  const hydrogen = createPlumeFixture('HYDROGEN')
  const kerosene = createPlumeFixture('KEROSENE')
  for (const source of [hydrogen, kerosene]) source.update(1, 0)
  const sea = hydrogen.uniforms.uIntensity.value
  expect(sea).toBeLessThan(kerosene.uniforms.uIntensity.value)
  for (const source of [hydrogen, kerosene]) source.update(1, 0, 0)
  expect(hydrogen.uniforms.uIntensity.value).toBeLessThan(sea * 0.5)
  const rim = hydrogen.uniforms.uRimColor.value as THREE.Color
  expect(rim.b).toBeGreaterThan(rim.r)
  expect(rim.r).toBeGreaterThan(rim.g)
  const outer = (source: typeof hydrogen) => source.mounts[0]!.getObjectByName('engine-plume-outer-bell') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  expect(outer(hydrogen).visible).toBe(true)
  expect(outer(hydrogen).material.uniforms.uIntensity.value).toBeLessThan(outer(kerosene).material.uniforms.uIntensity.value * 0.5)
  hydrogen.plumes.dispose()
  kerosene.plumes.dispose()
})

it('超重激波间距主要随喷口尺度变化，多机融合减弱亮带，不影响独立飞船', () => {
  for (const profile of [SUPER_HEAVY_PLUME, STARSHIP_PLUME]) {
    const mounts = profile.exitRadii.map(() => new THREE.Object3D())
    const system = new PlumeSystem({ plumeProfile: profile, getEngineExhaustMounts: () => mounts })
    const jets = mounts.map(m => m.getObjectByName('engine-plume') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>)
    const { uniforms, defines } = jets[0]!.material
    const derived = { airDensity: ATMOSPHERE.seaLevelDensity } as DerivedState
    const actuator = { ...createActuatorState(), enginesFiring: 3, throttleActual: 1 }
    system.update(derived, actuator, 0)
    if (profile === STARSHIP_PLUME) {
      expect(defines.CLUSTERED).toBeUndefined()
      expect(uniforms.uDiamondCount.value).toBe(6)
    } else {
      expect(defines.CLUSTERED).toBeDefined()
      const spacing = uniforms.uLength.value / uniforms.uDiamondCount.value
      const strength = uniforms.uDiamondStrength.value
      expect(strength).toBeGreaterThan(0)
      actuator.throttleActual = 0.5
      system.update(derived, actuator, 1)
      expect(uniforms.uLength.value / uniforms.uDiamondCount.value).toBeGreaterThan(spacing * 0.85)
      actuator.enginesFiring = 33
      system.update(derived, actuator, 3)
      const counts = jets.map(jet => jet.material.uniforms.uDiamondCount.value)
      expect(new Set(counts).size).toBe(33)
      expect(Math.max(...counts) / Math.min(...counts)).toBeLessThan(1.12)
      expect(uniforms.uDiamondStrength.value).toBeLessThan(strength * 0.2)
      system.update(derived, actuator, 3)
      expect(jets.map(jet => jet.material.uniforms.uDiamondCount.value)).toEqual(counts)
      system.update({ ...derived, airDensity: 0 }, actuator, 4)
      expect(uniforms.uDiamondStrength.value).toBe(0)
    }
    system.dispose()
  }
})

it('新谢泼德的单个可摆动喷口挂接氢氧材质，关机后内外焰均熄灭', () => {
  const model = new NewShepardModel()
  const plumes = new PlumeSystem(model)
  const [mount] = model.getEngineExhaustMounts()
  const jet = mount!.getObjectByName('engine-plume') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  const bell = mount!.getObjectByName('engine-plume-outer-bell')!
  const actuator = { ...createActuatorState(), throttleActual: 1, enginesFiring: 1 }
  plumes.update({ airDensity: ATMOSPHERE.seaLevelDensity } as DerivedState, actuator, 0)
  expect(model.object.getObjectsByProperty('name', 'engine-plume')).toEqual([jet])
  expect(jet.visible).toBe(true)
  expect(jet.material.uniforms.uCoreColor.value.toArray()).toEqual([0.86, 0.94, 1])
  expect(bell.visible).toBe(false)
  const vacuum = { airDensity: 0 } as DerivedState
  plumes.update(vacuum, actuator, 0.2)
  expect(bell.visible).toBe(true)
  actuator.enginesFiring = 0
  plumes.update(vacuum, actuator, 0.25)
  plumes.update(vacuum, actuator, 0.5)
  expect(jet.visible).toBe(false)
  expect(bell.visible).toBe(false)
  plumes.dispose()
  model.dispose()
})

it('高空点火只显示一份共享外焰，关机淡出和重置后隐藏', () => {
  const { plumes, mounts, meshes, uniforms, update } = createPlumeFixture('METHANE')
  const bells = mounts.flatMap(mount => mount.getObjectsByProperty('name', 'engine-plume-outer-bell'))
  expect(bells).toHaveLength(1)
  const bell = bells[0] as THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>
  expect(bell.parent).toBe(mounts[0])
  expect(bell.geometry).toBe(meshes[0]!.geometry)
  expect(bell.visible).toBe(false)

  update(9, 0)
  expect(bell.visible).toBe(false)
  expect(uniforms.uDiamondCount.value).toBe(6)
  update(9, 0.1, 0.16 * ATMOSPHERE.seaLevelDensity)
  expect(bell.visible).toBe(false)
  update(9, 0.2, 0.015 * ATMOSPHERE.seaLevelDensity)
  expect(bell.visible).toBe(true)
  const thinAirIntensity = bell.material.uniforms.uIntensity.value
  expect(thinAirIntensity).toBeGreaterThan(0)
  expect(uniforms.uDiamondCount.value).toBeGreaterThan(2.5)
  expect(uniforms.uDiamondCount.value).toBeLessThan(6)
  update(9, 0.3, 0)
  expect(bell.material.uniforms.uIntensity.value).toBeGreaterThan(thinAirIntensity)
  expect(uniforms.uDiamondCount.value).toBe(2.5)
  expect(uniforms.uDiamondStrength.value).toBe(0)

  update(0, 0.32, 0)
  expect(bell.visible).toBe(true)
  update(0, 0.50, 0)
  expect(bell.visible).toBe(false)
  update(9, 0.60, 0)
  expect(bell.visible).toBe(true)
  plumes.reset()
  expect(bell.visible).toBe(false)

  const dispose = vi.fn()
  bell.material.addEventListener('dispose', dispose)
  plumes.dispose()
  expect(dispose).toHaveBeenCalledOnce()
})

it.each([
  { propellant: 'KEROSENE', allLitS: 0.15, halfSpoolS: 0.18, settledS: 0.51 },
  { propellant: 'METHANE', allLitS: 0.19, halfSpoolS: 0.25, settledS: 0.69 },
] as const)('$propellant 喷口错峰点火并逐渐拉长尾焰', ({ propellant, allLitS, halfSpoolS, settledS }) => {
  const { plumes, meshes, light, uniforms, update } = createPlumeFixture(propellant)
  update(0, 0)
  update(9, 0)
  expect(meshes[0]!.visible).toBe(true)
  expect(meshes.filter(mesh => mesh.visible)).toHaveLength(1)
  expect(uniforms.uLength.value).toBeCloseTo(6.72, 5)
  const initialIntensity = uniforms.uIntensity.value
  const initialLight = light.intensity

  update(9, 0.02)
  expect(meshes.filter(mesh => mesh.visible)).toHaveLength(1)
  update(9, 0.08)
  expect(meshes[1]!.visible).toBe(true)
  expect(meshes[8]!.visible).toBe(false)
  update(9, allLitS)
  expect(meshes.every(mesh => mesh.visible)).toBe(true)
  update(9, halfSpoolS)
  expect(uniforms.uLength.value).toBeCloseTo(33.18, 5)

  update(9, settledS)
  expect(meshes.map(mesh => mesh.material.uniforms.uLength.value)).toEqual(Array(9).fill(42))
  expect(uniforms.uIntensity.value).toBeGreaterThan(initialIntensity)
  expect(light.intensity).toBeGreaterThan(initialLight)
  expect(light.intensity).toBeCloseTo(4500)
  plumes.dispose()
})

it.each([ATMOSPHERE.seaLevelDensity, 0])('煤油在大气密度 %s 时呈现短暂的翡翠绿点火闪光', airDensity => {
  const { plumes, light, uniforms, update } = createPlumeFixture('KEROSENE', airDensity)
  update(0, 0)
  update(1, 0)
  const core = uniforms.uCoreColor.value as THREE.Color
  const body = uniforms.uBodyColor.value as THREE.Color
  const baseCore = core.clone()
  const baseBody = body.clone()
  const baseLight = light.color.clone()

  update(1, 0.055)
  const earlyGreen = body.g
  update(1, 0.11)
  expect(core.r).toBeCloseTo(0.5736, 5)
  expect(body.g).toBeGreaterThan(0.85)
  expect(body.g).toBeGreaterThan(earlyGreen)
  expect(light.color.g).toBeGreaterThan(baseLight.g)
  const peakIntensity = uniforms.uIntensity.value
  update(1, 0.165)
  expect(body.g).toBeCloseTo(earlyGreen, 5)
  update(1, 0.221)
  expect(core).toEqual(baseCore)
  expect(body).toEqual(baseBody)
  expect(light.color).toEqual(baseLight)
  plumes.reset()
  update(1, 0.11)
  expect(peakIntensity / uniforms.uIntensity.value).toBeCloseTo(0.796389, 5)
  plumes.dispose()
})

it('甲烷预燃器在前 0.20 秒短暂偏向浅青白', () => {
  const { plumes, uniforms, update } = createPlumeFixture('METHANE')
  update(0, 0)
  update(1, 0)
  const body = uniforms.uBodyColor.value as THREE.Color
  const baseBody = body.clone()
  update(1, 0.10)
  expect(body.r).toBeCloseTo(0.6015, 5)
  expect(body.g).toBeCloseTo(0.777, 5)
  update(1, 0.201)
  expect(body).toEqual(baseBody)
  plumes.dispose()
})

it('超重着陆点火先排白气，橙黄火团收窄为蓝紫羽流，关机残焰只随仿真时间衰减', () => {
  const { plumes, uniforms, update, meshes } = createPlumeFixture('METHANE')
  const frame = (n: number, t: number) => update(n, t, undefined, true)
  const body = uniforms.uBodyColor.value as THREE.Color
  expect(frame(0, 10)).toBe(false)
  expect(frame(1, 10.04)).toBe(true)
  frame(1, 10.18)
  expect(body.r).toBeGreaterThan(body.b)
  const flashRadius = uniforms.uExitRadius.value
  expect(frame(1, 10.8)).toBe(false)
  expect(body.r).toBeLessThan(body.b)
  expect(uniforms.uExitRadius.value).toBeLessThan(flashRadius)
  frame(0, 10.89)
  const fade = uniforms.uIntensity.value
  expect(fade).toBeGreaterThan(0)
  frame(0, 10.89)
  expect(uniforms.uIntensity.value).toEqual(fade)
  frame(0, 11)
  expect(meshes.some(m => m.visible)).toBe(false)
  plumes.reset()
  expect(frame(1, 10.18)).toBe(false)
  expect(uniforms.uExitRadius.value).toBe(0.4)
  plumes.dispose()
})

it('重复同一时刻会冻结点火包络和闪光', () => {
  const { plumes, uniforms, light, update } = createPlumeFixture()
  update(0, 0)
  update(1, 0.09)
  const length = uniforms.uLength.value
  const green = uniforms.uBodyColor.value.g
  const intensity = light.intensity
  update(1, 0.09)
  expect(uniforms.uLength.value).toBe(length)
  expect(uniforms.uBodyColor.value.g).toBe(green)
  expect(light.intensity).toBe(intensity)
  update(1, 0.11)
  expect(uniforms.uLength.value).toBeGreaterThan(length)
  expect(uniforms.uBodyColor.value.g).toBeGreaterThan(green)
  plumes.dispose()
})

it('回拨立即恢复稳态，快进清除未结束的关机尾焰', () => {
  const { plumes, meshes, uniforms, update } = createPlumeFixture()
  update(0, 0)
  update(9, 0.11)
  expect(meshes[8]!.visible).toBe(false)
  expect(uniforms.uBodyColor.value.g).toBeGreaterThan(0.85)

  update(9, 0.10)
  expect(meshes.every(mesh => mesh.visible)).toBe(true)
  expect(uniforms.uLength.value).toBe(42)
  expect(uniforms.uBodyColor.value.g).toBeCloseTo(0.44)

  update(0, 0.12)
  expect(meshes.every(mesh => mesh.visible)).toBe(true)
  update(0, 2)
  expect(meshes.every(mesh => !mesh.visible)).toBe(true)
  update(9, 4)
  expect(meshes.every(mesh => mesh.visible)).toBe(true)
  expect(uniforms.uLength.value).toBe(42)
  plumes.dispose()
})

it('关机尾焰随仿真时间缩短、淡出，0.18 秒后隐藏', () => {
  const { plumes, meshes, uniforms, light, update } = createPlumeFixture()
  update(9, 0)
  const intensity = uniforms.uIntensity.value
  update(0, 0.016)
  expect(meshes.every(mesh => mesh.visible)).toBe(true)
  expect(uniforms.uLength.value).toBeCloseTo(39.2, 5)
  expect(uniforms.uIntensity.value).toBeCloseTo(intensity * (0.164 / 0.18), 5)
  const tailLight = light.intensity
  expect(tailLight).toBeLessThan(4500)
  update(0, 0.016)
  expect(light.intensity).toBe(tailLight)

  update(0, 0.09)
  expect(uniforms.uLength.value).toBeCloseTo(26.25, 5)
  expect(uniforms.uIntensity.value).toBeCloseTo(intensity * 0.5, 5)
  expect(light.intensity).toBeGreaterThan(0)
  expect(light.intensity).toBeLessThan(tailLight)
  update(0, 0.18)
  expect(meshes.every(mesh => !mesh.visible)).toBe(true)
  expect(uniforms.uLength.value).toBeCloseTo(10.5, 5)
  expect(uniforms.uIntensity.value).toBe(0)
  expect(light.intensity).toBe(0)
  plumes.dispose()
})

it('重置立即清除尾焰和发动机光，下一次更新直接显示稳态', () => {
  const { plumes, meshes, uniforms, light, update } = createPlumeFixture()
  expect(typeof plumes.reset).toBe('function')
  update(9, 0)
  update(0, 0.016)
  plumes.reset()
  expect(meshes.every(mesh => !mesh.visible)).toBe(true)
  expect(light.intensity).toBe(0)
  update(9, 0.016)
  expect(meshes.every(mesh => mesh.visible)).toBe(true)
  expect(uniforms.uLength.value).toBe(42)
  plumes.dispose()
})

it('片元着色器不把零或负底数传给 pow，避免尾端出现 NaN 黑圈', () => {
  const { plumes, meshes } = createPlumeFixture()
  const shader = meshes[0]!.material.fragmentShader
  expect(shader).not.toMatch(/pow\(\s*1\.0\s*-\s*vS/)
  expect(shader).not.toMatch(/pow\(\s*max\(\s*0(?:\.0)?\s*,/)
  plumes.dispose()
})

function createBoosterPlumes() {
  const mounts = SUPER_HEAVY_PLUME.exitRadii.map(() => new THREE.Object3D())
  const system = new PlumeSystem({ plumeProfile: SUPER_HEAVY_PLUME, getEngineExhaustMounts: () => mounts })
  const jets = mounts.map(m => m.getObjectByName('engine-plume') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>)
  return { system, jets }
}

it('超重按实际切换分批熄灭和恢复外环，倒计时、暂停和回拨不触发返场序列', () => {
  const { system, jets } = createBoosterPlumes()
  const frame = (n: number, t: number) => {
    const actuator = Object.freeze({ ...createActuatorState(), enginesFiring: n, throttleActual: n ? 0.65 : 0 })
    system.update({ airDensity: 0.001 } as DerivedState, actuator, t)
    return jets.flatMap((jet, i) => jet.visible ? [i] : [])
  }
  frame(13, -2.4)
  frame(33, -1.8)
  expect(frame(33, -1.5)).toHaveLength(33)
  frame(33, 20)
  frame(5, 20)
  expect(frame(5, 20.25)).toHaveLength(25)
  const half = frame(5, 20.85)
  expect(half).toHaveLength(15)
  const intensity = jets.map(j => j.material.uniforms.uIntensity.value)
  expect(frame(5, 20.85)).toEqual(half)
  expect(jets.map(j => j.material.uniforms.uIntensity.value)).toEqual(intensity)
  expect(frame(5, 21.21)).toEqual([0, 1, 2, 3, 8])
  frame(13, 30)
  frame(33, 30)
  expect(frame(33, 30.3)).toHaveLength(13)
  const first = frame(33, 30.82)
  expect(first).toHaveLength(23)
  expect(first.slice(13).every((i, j) => i === first[13]! + j * 2)).toBe(true)
  expect(frame(33, 31.21)).toHaveLength(33)
  expect(frame(5, 31.45)).toHaveLength(25)
  expect(frame(5, 31.3)).toEqual([0, 1, 2, 3, 8])
  frame(3, 40)
  frame(0, 40)
  expect(frame(0, 40.25)).toHaveLength(1)
  expect(frame(0, 40.5)).toHaveLength(0)
  system.reset()
  expect(frame(33, 31)).toHaveLength(33)
  system.dispose()
})

it('B23 喷口跟上短暂的六机和七机灯图，喷流达到全长后暖光继续平滑消退', () => {
  const { system, jets } = createBoosterPlumes()
  const frame = (videoTime: number) => {
    const { state, derived, actuator } = b23NozzleDemo.sample(SH_CATCH_T - 410.8 + videoTime)
    system.update(derived, actuator, state.t, true)
    return jets.flatMap((jet, i) => jet.visible ? [i] : [])
  }
  expect(frame(387.69)).toEqual([])
  expect(frame(387.71)).toEqual([0, 1])
  expect(frame(387.85)).toEqual([0, 1, 4, 8, 10, 12])
  expect(frame(387.92)).toHaveLength(12)
  const color = jets[0]!.material.uniforms.uBodyColor.value as THREE.Color
  frame(388.20)
  const warm = color.r
  frame(388.24)
  expect(color.r).toBeLessThan(warm)
  expect(color.r).toBeGreaterThan(color.b)
  frame(388.6)
  expect(color.b).toBeGreaterThan(color.r)
  frame(393.39)
  frame(393.41)
  expect(frame(393.49)).toEqual([0, 1, 3, 6, 7, 10, 11])
  expect(frame(393.59)).toEqual([0, 1, 3, 6, 10])
  system.dispose()
})
