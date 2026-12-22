import { expect, it } from 'vitest'
import { MARS_BODY } from '@/core/bodies'
import { defaultMarsConfig, UTOPIA_LZ } from '@/core/mars/tianwen1Spec'
import { DEG, Q, V } from '@/core/math'
import { createSpheroidGravity } from '../gravity'
import { stepSkipOrbit } from '../skipReentryDynamics'
import { marsEntryAttitude, marsFlightData, marsFrames, marsGravity, marsInitialEntry, stepMarsCoast, stepMarsEntry } from './marsEntryDynamics'

it('火星固连旋转系与含 J₂ 的 MCI 滑行轨道逐步一致，站心原点重力约为 3.71 m/s²', () => {
  const pose = marsInitialEntry(defaultMarsConfig())
  const r = marsFrames.enuToEci(pose.positionEnu, UTOPIA_LZ, 0)
  const rotation = V.cross(V.create(0, 0, MARS_BODY.rotationRate), r)
  const v = V.add(marsFrames.enuVectorToEci(pose.velocityEnu, UTOPIA_LZ, 0), rotation)
  const dt = 2
  const field = createSpheroidGravity(MARS_BODY)
  const inertial = stepSkipOrbit({ r, v }, dt, p => field.gravityAcceleration(p, true))
  const enu = stepMarsCoast(pose, dt)
  const groundVelocity = marsFrames.airRelativeVelocity(inertial.r, inertial.v, V.zero())
  expect(V.distance(enu.positionEnu, marsFrames.eciToEnu(inertial.r, UTOPIA_LZ, dt))).toBeLessThan(1e-5)
  expect(V.distance(enu.velocityEnu, marsFrames.eciVectorToEnu(groundVelocity, UTOPIA_LZ, dt))).toBeLessThan(1e-6)
  expect(marsGravity(V.zero(), V.zero()).z).toBeCloseTo(-3.71, 1)
})

it.each(['TW1_FULL_EDL', 'TW1_ORBIT_SEP'] as const)('%s 回推后在同一 125 km 进入界面连续交接', profile => {
  const config = defaultMarsConfig({ profile })
  const initial = marsInitialEntry(config)
  let pose = stepMarsCoast(initial, 0.05)
  for (let i = 1; i < initial.entryTimeS * 20; i++) pose = stepMarsCoast(pose, 0.05)
  const data = marsFlightData(pose, config)
  expect(data.altitudeAglM).toBeCloseTo(125_000, 2)
  expect(data.airSpeedMps).toBeCloseTo(4750, 4)
  expect(data.verticalSpeedMps).toBeCloseTo(-4750 * Math.sin(11.5 * DEG), 4)
  const axis = Q.rotate(marsEntryAttitude(data, 0, 0), V.create(0, 0, -1))
  expect(V.angleBetween(data.airflowDirectionEnu, axis)).toBeCloseTo(10 * DEG)
  const next = stepMarsEntry({ ...pose, massKg: 1285, bankDeg: 0, trimWingDeploy: 0, heatshieldAttached: true }, config, 0.05)
  expect(V.distance(next.positionEnu, stepMarsCoast(pose, 0.05).positionEnu)).toBeLessThan(1e-4)
})

it('末段切片从完整轨迹的展翼前状态开始，倾侧控制升力方向，展翼后不再产生侧向力', () => {
  const config = defaultMarsConfig({ profile: 'TW1_CHUTE_TO_LAND' })
  const pose = marsInitialEntry(config)
  const data = marsFlightData(pose, config)
  expect(data.altitudeAglM).toBeCloseTo(20_800, 2)
  expect(data.mach).toBeCloseTo(3.41, 6)
  const fly = (bankDeg: number, trimWingDeploy: number) =>
    stepMarsEntry({ ...pose, massKg: 1285, bankDeg, trimWingDeploy, heatshieldAttached: true }, config, 0.05)
  expect(fly(90, 0).velocityEnu.y).toBeGreaterThan(fly(-90, 0).velocityEnu.y)
  expect(fly(90, 1)).toEqual(fly(-90, 1))
})

it('惯导累计气动力比力，不计自由落体加速度，对伞载突变可按 RK4 细分复核', () => {
  const config = defaultMarsConfig({ profile: 'TW1_CHUTE_TO_LAND' })
  const state = { ...marsInitialEntry(config), massKg: 1285, bankDeg: 0, trimWingDeploy: 1, heatshieldAttached: true }
  const dt = .02
  const full = stepMarsEntry(state, config, dt, 140)
  const first = stepMarsEntry(state, config, dt / 2, 140)
  const second = stepMarsEntry({ ...state, ...first }, config, dt / 2, 140)
  expect(full.aeroDeltaVMps).toBeCloseTo(first.aeroDeltaVMps + second.aeroDeltaVMps, 8)
  const coast = stepMarsCoast(state, dt)
  expect(full.aeroDeltaVMps).toBeCloseTo(V.distance(full.velocityEnu, coast.velocityEnu), 5)
})

it('垂降开伞过渡保留稳定横向参考且无 180° 航向翻转', () => {
  const config = defaultMarsConfig({ profile: 'TW1_CHUTE_TO_LAND' })
  const pose = marsInitialEntry(config)
  const data = marsFlightData(pose, config)
  const right = V.normalize(V.cross(data.airflowDirectionEnu, data.upEnu))
  const start = marsEntryAttitude(data, 0, 1, 0, right)
  let prev = start
  for (let t = 0.5; t <= 10; t += 0.5) {
    const next = marsEntryAttitude(data, 0, 1, t, right)
    const dot = Math.abs(prev.w * next.w + prev.x * next.x + prev.y * next.y + prev.z * next.z)
    expect(2 * Math.acos(Math.min(1, dot)) * (180 / Math.PI)).toBeLessThan(10)
    prev = next
  }
  // 伞拉直前后机体侧向轴 +Y 保持在原水平参考侧，不出现 180° 航向翻转。
  const sideStart = Q.rotate(start, V.create(0, 1, 0))
  const sideEnd = Q.rotate(prev, V.create(0, 1, 0))
  expect(V.dot(V.normalize(V.create(sideStart.x, sideStart.y, 0)), V.normalize(V.create(sideEnd.x, sideEnd.y, 0)))).toBeGreaterThan(0.95)
  const verticalData = { ...data, airflowDirectionEnu: V.create(0, 0, -1), upEnu: V.create(0, 0, 1) }
  const uprightA = marsEntryAttitude(verticalData, 0, 1, 8, right)
  const uprightB = marsEntryAttitude({ ...verticalData, airflowDirectionEnu: V.normalize(V.create(1e-4, -1e-4, -1)) }, 0, 1, 8, right)
  const dot = Math.abs(uprightA.w * uprightB.w + uprightA.x * uprightB.x + uprightA.y * uprightB.y + uprightA.z * uprightB.z)
  expect(2 * Math.acos(Math.min(1, dot)) * (180 / Math.PI)).toBeLessThan(1)
})
