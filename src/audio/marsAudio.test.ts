import { afterEach, expect, it, vi } from 'vitest'
import type { MarsRenderFrame } from '@/core/mars'
import { createMarsAudio, marsSoundLevels } from './marsAudio'

function marsFrame(overrides: Partial<MarsRenderFrame> = {}): Parameters<typeof marsSoundLevels>[0] {
  return {
    t: 0, phase: 'HYPERSONIC_ENTRY', mach: 22, dynamicPressurePa: 0, heatFluxWpm2: 0,
    chuteAttached: false, chuteInflation: 0, mortarCapEjected: false, throttle: 0, legStrokes: [0, 0, 0, 0],
    verticalSpeedMps: -1250,
    rover: { phase: 'STOWED', phaseStartedAtS: 0, positionEnu: { x: 0, y: 0, z: 0 },
      attitudeEnu: { x: 0, y: 0, z: 0, w: 1 }, yawRad: 0, wheelSpinRad: 0, rampDeploy: 0,
      unfold: 0, rolloff: 0, tracks: [], throttle: 0, steer: 0, blocked: false, odometerM: 0, selfieReady: false },
    ...overrides,
  }
}

afterEach(() => vi.unstubAllGlobals())

it('动压风噪、等离子爆裂、伞衣拍振和变推力低频分层混音，脱伞不留风帆声', () => {
  const f = marsFrame()
  expect(marsSoundLevels(f)).toMatchObject({ roar: 0, crackle: 0, fabric: 0, engine: 0, servo: 0 })
  const entry = marsSoundLevels({ ...f, heatFluxWpm2: 700000, dynamicPressurePa: 5400 })
  expect(entry.roar).toBeGreaterThan(.5)
  expect(entry.crackle).toBeGreaterThan(.4)
  const chute = { ...f, chuteAttached: true, chuteInflation: .5 }
  expect(marsSoundLevels(chute).fabric).toBeGreaterThan(marsSoundLevels({ ...chute, chuteInflation: 1 }).fabric)
  expect(marsSoundLevels({ ...chute, chuteAttached: false }).fabric).toBe(0)
  expect(marsSoundLevels({ ...f, throttle: 1 }).engine).toBeGreaterThan(marsSoundLevels({ ...f, throttle: .3 }).engine)
})

it('软着陆判定后仍可听到滑轨、展开、驶离和漫游的电机声', () => {
  const f = marsFrame({ phase: 'ROVER_EGRESS', outcome: 'SAFE_TOUCHDOWN' })
  for (const phase of ['RAMP_DEPLOY', 'ROVER_UNFOLD', 'RAMP_ROLLOFF', 'SURFACE_ROAM'] as const) {
    expect(marsSoundLevels({ ...f, rover: { ...f.rover, phase, throttle: .3 } }).servo).toBeGreaterThan(0)
  }
  expect(marsSoundLevels({ ...f, rover: { ...f.rover, phase: 'SURFACE_ROAM', blocked: true, throttle: 1 } }).servo).toBe(0)
})

it('解锁幂等，弹伞与接地沿只触发一次，回退和暂停清除瞬态，释放时关闭音频节点', () => {
  const start = vi.fn(), stop = vi.fn(), close = vi.fn(), disconnect = vi.fn()
  const param = () => ({ value: 0, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() })
  const node = () => ({ gain: param(), frequency: param(), Q: param(), start, stop, disconnect, connect: (n: AudioNode) => n })
  const output = node()
  vi.stubGlobal('AudioContext', class {
    currentTime = 1
    sampleRate = 8000
    createGain = vi.fn(node).mockReturnValueOnce(output)
    createBuffer = (_: number, size: number) => ({ getChannelData: () => new Float32Array(size) })
    createOscillator = node
    createBiquadFilter = node
    createBufferSource = node
    close = close
  })
  const audio = createMarsAudio()
  audio.unlock()
  audio.unlock()
  expect(start).toHaveBeenCalledTimes(6)
  const f = marsFrame(), chute = { ...f, t: 120, mortarCapEjected: true }
  const landing = { ...chute, t: 300, legStrokes: [0, .12, 0, 0] }
  for (const frame of [f, chute, chute, landing, landing]) audio.update(frame)
  expect(start).toHaveBeenCalledTimes(8)
  audio.update(f)
  expect(stop).toHaveBeenCalledTimes(2)
  audio.update({ ...chute, paused: true })
  audio.update(chute)
  audio.update({ ...landing, timeScale: 16 })
  expect(output.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 1, .018)
  expect(start).toHaveBeenCalledTimes(8)
  audio.silence(true)
  audio.update(f)
  audio.update(chute)
  audio.dispose()
  audio.dispose()
  expect(stop).toHaveBeenCalledTimes(9)
  expect(disconnect).toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
})

it('无浏览器音频环境或设备被禁用时静默', () => {
  const audio = createMarsAudio()
  audio.unlock()
  audio.update(marsFrame())
  vi.stubGlobal('AudioContext', class { constructor() { throw new Error('disabled') } })
  audio.unlock()
  audio.dispose()
})
