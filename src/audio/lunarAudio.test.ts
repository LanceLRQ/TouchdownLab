import { afterEach, expect, it, vi } from 'vitest'
import { createLunarAudio, type LunarAudioFrame } from './lunarAudio'

const frame: LunarAudioFrame = {
  t: 0, paused: false, timeScale: 1, mainThrottle: .4, verticalSpeed: -2,
  rcsThrottle: { x: 0, y: 0, z: 0 }, legCompression: [0, 0, 0, 0],
}

afterEach(() => vi.unstubAllGlobals())

it('纯 Node 下无需音频设备，重复释放安全', () => {
  const audio = createLunarAudio()
  audio.unlock()
  audio.update(frame)
  audio.silence(true)
  audio.setMuted(true)
  audio.setVolume(.2)
  audio.dispose()
  audio.dispose()
})

function setup() {
  const start = vi.fn(), close = vi.fn()
  const param = { value: 0, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() }
  const node = () => ({
    gain: { ...param, setTargetAtTime: vi.fn() }, frequency: param, Q: param, playbackRate: param,
    start, stop: vi.fn(), disconnect: vi.fn(), connect: (target: AudioNode) => target,
  })
  const output = node()
  vi.stubGlobal('AudioContext', class {
    currentTime = 1
    sampleRate = 8000
    createBuffer = (_: number, n: number) => ({ getChannelData: () => new Float32Array(n) })
    createGain = vi.fn(node).mockReturnValueOnce(output)
    createOscillator = node
    createBufferSource = node
    createBiquadFilter = node
    close = close
  })
  const audio = createLunarAudio()
  audio.unlock()
  audio.unlock()
  expect(start).toHaveBeenCalledTimes(2)
  start.mockClear()
  return { audio, start, close, mix: output.gain.setTargetAtTime }
}

it('点火、关机、姿控脉冲和异步触腿按边沿触发，失败撞击只播放一次', () => {
  const { audio, start, close } = setup()
  audio.update(frame)
  audio.update(frame)
  expect(start).toHaveBeenCalledTimes(1)
  const rcs = { ...frame, rcsThrottle: { x: -.25, y: 0, z: 0 } }
  audio.update(rcs)
  audio.update({ ...rcs, t: .1 })
  audio.update({ ...rcs, t: .3 })
  expect(start).toHaveBeenCalledTimes(3)
  const cutoff = { ...frame, t: 1, mainThrottle: 0 }
  audio.update(cutoff)
  audio.update({ ...cutoff, legCompression: [.1, 0, 0, 0] })
  const final = { ...cutoff, legCompression: [.1, .2, 0, 0], outcome: 'HARD_LANDING' as const }
  audio.update(final)
  audio.update(final)
  expect(start).toHaveBeenCalledTimes(7)
  audio.dispose()
  audio.unlock()
  expect(close).toHaveBeenCalledOnce()
})

it('快进、暂停和静音平滑衰减，恢复音量不重复点火', () => {
  const { audio, start, mix } = setup()
  audio.update(frame)
  audio.update({ ...frame, timeScale: 8 })
  expect(mix).toHaveBeenLastCalledWith(0, 1, .018)
  audio.update(frame)
  audio.setMuted(true)
  expect(mix).toHaveBeenLastCalledWith(0, 1, .018)
  audio.setVolume(.3)
  audio.setMuted(false)
  expect(mix).toHaveBeenLastCalledWith(.3, 1, .018)
  audio.update({ ...frame, paused: true })
  expect(mix).toHaveBeenLastCalledWith(0, 1, .018)
  expect(start).toHaveBeenCalledOnce()
  audio.dispose()
})

it('钻取、表取和展旗只在阶段变化时发出机械脉冲', () => {
  const { audio, start } = setup()
  for (const stage of ['DRILL', 'SCOOP', 'FLAG'] as const) {
    const input = { ...frame, mainThrottle: 0, sampling: {
      stage, progress: .5, armProgress: 0, drillDepthM: 1, flagProgress: 0, sampleGrams: 0,
    } }
    audio.update(input)
    audio.update(input)
  }
  expect(start).toHaveBeenCalledTimes(3)
  audio.dispose()
})
