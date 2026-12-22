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
  return { audio, start, close, frequency: param.setTargetAtTime, mix: output.gain.setTargetAtTime }
}

it('上升器释放只发一次爆栓声，独立于主阀，切换高频壳体共振', () => {
  const { audio, start, frequency } = setup()
  const ascent = { separated: false, clearanceM: 0, deflectorPlume: 0, padTiltRad: 0, padPosition: frame.rcsThrottle,
    padAttitude: { ...frame.rcsThrottle, w: 1 }, periluneM: 0, apoluneM: 0, inclinationErrRad: 0, guidanceMode: 'EXPLICIT_ADAPTIVE' as const }
  audio.update({ ...frame, t: 2.9, mainThrottle: 0, ascent })
  const released = { ...frame, t: 3, mainThrottle: 0, ascent: { ...ascent, separated: true } }
  audio.update(released)
  audio.update(released)
  expect(start).toHaveBeenCalledOnce()
  audio.update({ ...released, t: 4, mainThrottle: 1 })
  expect(start).toHaveBeenCalledTimes(2)
  expect(frequency).toHaveBeenCalledWith(145, 1, .08)
  expect(frequency).toHaveBeenLastCalledWith(145 * 5.4, 1, .08)
  audio.dispose()
})

it('纯平移开阀也触发喷气脉冲', () => {
  const { audio, start } = setup()
  audio.update({ ...frame, mainThrottle: 0, rcsTranslation: { x: 0, y: 0, z: .3 } })
  expect(start).toHaveBeenCalledOnce()
  audio.dispose()
})

it('精调单轴平移和转动能听见，空指令和自动微调保持静音', () => {
  const { audio, start } = setup()
  const idle = { ...frame, mainThrottle: 0 }
  const move = { ...idle, rcsTranslation: { x: 0, y: 0, z: .04 / .55 } }
  const turn = { ...idle, rcsThrottle: { x: 12 / 220, y: 0, z: 0 } }
  audio.update(move)
  audio.update(turn)
  audio.update({ ...idle, manualRcsCommanded: true })
  expect(start).not.toHaveBeenCalled()
  audio.update({ ...move, manualRcsCommanded: true })
  audio.update({ ...turn, t: .3, manualRcsCommanded: true })
  expect(start).toHaveBeenCalledTimes(2)
  audio.dispose()
})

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

it('握杆、伺服、锁紧和转移到位音效仅在对应边沿触发', () => {
  const { audio, start, frequency } = setup()
  for (const [i, stage] of (['CAPTURE', 'ALIGN', 'LOCK', 'SAMPLE_TRANSFER', 'COMPLETE'] as const).entries()) {
    const zero = frame.rcsThrottle
    const input: LunarAudioFrame = { ...frame, t: i, mainThrottle: 0, rendezvous: {
      stage, sensor: 'MECHANICAL', rangeM: 0, closingRateMps: 0, lateralErrorM: 0, attitudeErrorRad: 0,
      orbiterPosition: zero, orbiterAttitude: { w: 1, ...zero }, relativePosition: zero, relativeVelocity: zero,
      clawProgress: i / 4, transferMm: i === 4 ? 626 : 0, docked: i >= 3,
    }, outcome: i === 4 ? 'DOCKING_COMPLETE' : undefined }
    audio.update(input)
    audio.update(input)
    if (stage === 'ALIGN') expect(frequency).toHaveBeenCalledWith(103 + 8 * Math.sin(3), 1, .08)
    expect(start).toHaveBeenCalledTimes([0, 1, 1, 2, 3][i])
  }
  audio.dispose()
})
