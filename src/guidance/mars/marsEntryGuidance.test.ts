import { expect, it } from 'vitest'
import { defaultMarsConfig } from '@/core/mars/tianwen1Spec'
import { DEG } from '@/core/math'
import { guideMarsEntry } from './marsEntryGuidance'

const config = defaultMarsConfig()
const entry = {
  t: 15, altitudeAglM: 125_000, airSpeedMps: 4750, mach: 24.5,
  verticalSpeedMps: -4750 * Math.sin(11.5 * DEG), remainingM: 730_000, headingErrorDeg: -0.65,
}

it('NPC 割线迭代逼近靶点，缩短航程时增加倾侧；输出高度速度走廊', () => {
  const nominal = guideMarsEntry(entry, config)
  const short = guideMarsEntry({ ...entry, remainingM: 660_000 }, config)
  expect(nominal.iterations).toBeGreaterThan(0)
  expect(Math.abs(nominal.predictedRangeErrorM)).toBeLessThan(150)
  expect(short.bankCmdDeg).toBeGreaterThan(nominal.bankCmdDeg)
  expect(short.bankCmdDeg).toBeLessThanOrEqual(165)
  expect(nominal.predictedProfile[0]).toEqual({ t: 15, speedMps: 4750, altitudeM: 125_000, remainingM: 730_000 })
  const end = nominal.predictedProfile.at(-1)!
  expect(end.speedMps).toBeLessThan(410)
  expect(end.altitudeM).toBeGreaterThan(12_000)
  expect(end.altitudeM).toBeLessThan(14_000)
})

it('减载后按实际装填量预报进入和伞降阻力，减小倾侧以补偿航程', () => {
  const light = { ...config, initialPropellantKg: 160 }
  expect(guideMarsEntry(entry, light).bankCmdDeg).toBeLessThan(guideMarsEntry(entry, config).bankCmdDeg)
  const chute = { ...entry, altitudeAglM: 13000, airSpeedMps: 395, verticalSpeedMps: -180, mach: 1.79, remainingM: 4000 }
  expect(guideMarsEntry(chute, light).predictedRangeErrorM).toBeLessThan(guideMarsEntry(chute, config).predictedRangeErrorM)
})

it('越过两侧航向走廊才 S 反转，10 s 内抑制来回切换，恢复同一记忆时逐项一致', () => {
  const left = guideMarsEntry({ ...entry, headingErrorDeg: 2 }, config)
  expect(left.reversalActive).toBe(true)
  expect(left.bankCmdDeg).toBeLessThan(0)
  const early = guideMarsEntry({ ...entry, t: 15.5, headingErrorDeg: -2 }, config, left.memory)
  expect(early.reversalActive).toBe(false)
  const nav = { ...entry, t: 25, headingErrorDeg: -2 }
  const right = guideMarsEntry(nav, config, early.memory)
  expect(right.reversalActive).toBe(true)
  expect(right.bankCmdDeg).toBeGreaterThan(0)
  expect(guideMarsEntry(nav, config, early.memory)).toEqual(right)
})

it('Ma 2.85 触发配平翼并撤销倾侧指令', () => {
  const nav = { ...entry, altitudeAglM: 18_000, airSpeedMps: 600, remainingM: 22_000 }
  expect(guideMarsEntry({ ...nav, mach: 2.851 }, config).deployTrimWing).toBe(false)
  const trim = guideMarsEntry({ ...nav, mach: 2.85 }, config)
  expect(trim.deployTrimWing).toBe(true)
  expect(trim.bankCmdDeg).toBe(0)
})

it('手动偏置改变走廊预报，但不改写 NPC 热启动解', () => {
  const auto = guideMarsEntry(entry, config)
  const manual = guideMarsEntry(entry, config, undefined, {
    enabled: true, bankBiasDeg: 15, bankReversed: false, machOk: false, qOk: true, aoaOk: false,
    avoidanceDir: 'AUTO', backshellWarning: false,
  })
  expect(manual.memory).toEqual(auto.memory)
  expect(manual.bankCmdDeg).toBe(auto.bankCmdDeg + 15)
  expect(manual.predictedProfile.at(-1)).not.toEqual(auto.predictedProfile.at(-1))
})
