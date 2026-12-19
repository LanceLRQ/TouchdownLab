import { afterEach, expect, it, vi } from 'vitest'
import { createReentryAudio, reentrySoundLevels } from './reentryAudio'

const zero = { x: 0, y: 0, z: 0 }
const orbiter = { relativePositionEnu: zero, relativeVelocityEnu: zero, relativePositionEci: zero,
  relativeVelocityEci: zero, thrustN: 0, separated: false }
const start = { t: 0, phase: 'ORBITER_SEPARATION' as const, altitudeM: 5e6, mach: 24, dynamicPressurePa: 0,
  heatFluxWpm2: 0, verticalSpeedMps: -5400, coverSeparated: false, drogueInflation: 0, mainInflation: 0,
  orbiter, outcome: null }

afterEach(() => vi.unstubAllGlobals())

it('真空规避、双峰气动声和无声的开普勒段，伞衣充气后转为风声', () => {
  expect(reentrySoundLevels(start)).toMatchObject({ wind: 0, rumble: 0 })
  expect(reentrySoundLevels({ ...start, orbiter: { ...orbiter, thrustN: 3000 } }).rumble).toBeGreaterThan(0)
  const hot = { ...start, altitudeM: 62000, dynamicPressurePa: 9000, heatFluxWpm2: 1.7e6, orbiter: null }
  const peak = reentrySoundLevels({ ...hot, phase: 'INITIAL_CAPTURE' })
  expect(peak.wind).toBeGreaterThan(.5)
  expect(peak.rumble).toBeGreaterThan(.1)
  expect(reentrySoundLevels({ ...hot, phase: 'KEPLER_ARC', altitudeM: 117000 })).toMatchObject({ wind: 0, rumble: 0 })
  expect(reentrySoundLevels({ ...hot, phase: 'SECOND_ENTRY', dynamicPressurePa: 4500 }).rumble).toBeLessThan(peak.rumble)
  const low = { ...start, mach: .05, altitudeM: 2100, verticalSpeedMps: -10, mainInflation: 1 }
  const glide = reentrySoundLevels(low)
  expect(glide.wind).toBeGreaterThan(0)
  expect(reentrySoundLevels({ ...low, mainInflation: .5 }).wind).toBeGreaterThan(glide.wind)
  expect(reentrySoundLevels({ ...low, verticalSpeedMps: -16 }).impact).toBeGreaterThan(glide.impact)
})

function setup() {
  const startNode = vi.fn(), stop = vi.fn(), close = vi.fn(), disconnect = vi.fn()
  const param = () => ({ value: 0, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() })
  const node = () => ({ gain: param(), frequency: param(), Q: param(), stop, start: startNode,
    disconnect, connect: (target: AudioNode) => target })
  const output = node()
  vi.stubGlobal('AudioContext', class {
    currentTime = 1
    sampleRate = 8000
    createBuffer = (_: number, n: number) => ({ getChannelData: () => new Float32Array(n) })
    createGain = vi.fn(node).mockReturnValueOnce(output)
    createOscillator = node
    createBiquadFilter = node
    createBufferSource = node
    close = close
  })
  const audio = createReentryAudio()
  audio.unlock()
  audio.unlock()
  expect(startNode).toHaveBeenCalledTimes(2)
  startNode.mockClear()
  return { audio, startNode, stop, close, disconnect, output: output.gain.setTargetAtTime }
}

it('解锁、弹盖、减速伞、主伞和触地均仅触发一次，释放仍在播放的瞬态', () => {
  const { audio, startNode, stop, close, disconnect } = setup()
  audio.update(start)
  const released = { ...start, t: 15, orbiter: { ...orbiter, separated: true } }
  const cover = { ...released, t: 2000, coverSeparated: true, orbiter: null }
  const drogue = { ...cover, t: 2001, drogueInflation: .3 }
  const main = { ...cover, t: 2100, mainInflation: .2 }
  const landed = { ...main, t: 2600, outcome: 'SAFE_TOUCHDOWN' as const, verticalSpeedMps: -11 }
  for (const [i, current] of [released, cover, drogue, main, landed].entries()) {
    audio.update(current)
    audio.update(current)
    expect(startNode).toHaveBeenCalledTimes(i + 1)
  }
  audio.dispose()
  audio.dispose()
  audio.unlock()
  expect(stop).toHaveBeenCalledTimes(7)
  expect(disconnect).toHaveBeenCalledTimes(16)
  expect(close).toHaveBeenCalledOnce()
})

it('静音、暂停、快进和回退均不重放事件，非触地故障无撞击声', () => {
  const { audio, startNode, output } = setup()
  audio.update(start)
  audio.setMuted(true)
  audio.update({ ...start, coverSeparated: true })
  expect(output).toHaveBeenLastCalledWith(0, 1, .018)
  audio.setMuted(false)
  audio.setVolume(2)
  audio.update({ ...start, coverSeparated: true })
  expect(output).toHaveBeenLastCalledWith(1, 1, .018)
  audio.update({ ...start, paused: true, drogueInflation: 1 })
  audio.update({ ...start, timeScale: 64, mainInflation: 1, t: 100 })
  audio.update({ ...start, coverSeparated: true, t: 4 })
  audio.update({ ...start, outcome: 'SKIP_ESCAPE', t: 5 })
  expect(startNode).not.toHaveBeenCalled()
  audio.silence(true)
  audio.dispose()
})

it('无音频设备或初始化被禁用时保持静默', () => {
  const audio = createReentryAudio()
  audio.unlock()
  vi.stubGlobal('AudioContext', class { constructor() { throw new Error('disabled') } })
  audio.unlock()
  audio.update(start)
  audio.dispose()
})
