// @vitest-environment jsdom
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { createKeybindings } from '@/app/keybindings'
import { HO3_REHEARSAL_DURATION_S } from '@/core/asteroid/ho3RehearsalData'
import { getNavCameraHudTelemetry, type AsteroidSceneController } from '@/render/asteroid/asteroidSceneController'
import { createAsteroidMission, defaultAsteroidSimConfig } from './asteroidMission'

function mount() {
  vi.stubEnv('MODE', 'toy')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const scene = {
    getNavCameraHudTelemetry, setCameraMode: vi.fn(), reset: vi.fn(), setReplayPath: vi.fn(),
    render: vi.fn(), renderModelView: vi.fn(), renderTumbleInset: vi.fn(), dispose: vi.fn(),
  }
  const viewport = document.createElement('div')
  document.body.append(viewport)
  const config = defaultAsteroidSimConfig('TW2_REHEARSAL_REPLAY')
  const mission = createAsteroidMission(viewport, scene as unknown as AsteroidSceneController, config,
    vi.fn(), vi.fn(), vi.fn(), vi.fn(), createKeybindings())
  onTestFinished(() => mission.dispose())
  const save = vi.fn(() => mission.readReplay!())
  mission.onReplayChange!(save)
  mission.start(config, true)
  const slider = document.querySelector<HTMLInputElement>('.tw2-rehearsal-timeline input[type="range"]')!
  const key = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key }))
  return { mission, scene, save, slider, key }
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it('分享定位和书签恢复同步时间轴、机位与暂停状态，初始化不会覆盖原书签', () => {
  const { mission, scene, save, slider } = mount()
  const cam = 'NAV_CAMERA'
  const rate = mission.config.timeScale
  mission.seekReplay!({ t: 8256.5, cam })
  mission.frame(0.1, 60)
  expect(mission.readReplay!()).toEqual({ t: 8256.5, cam, rate })
  expect(slider.valueAsNumber).toBe(8256.5)
  expect(scene.setCameraMode).toHaveBeenLastCalledWith(cam)
  expect(document.querySelector('[data-camera="NAV_CAMERA"]')?.getAttribute('aria-pressed')).toBe('true')
  mission.start(mission.config, true)
  mission.seekReplay!({ t: 300, cam: 'SELFIE_CAM', rate: 16 })
  mission.suspend!()()
  mission.frame(0.1, 60)
  expect(mission.readReplay!()).toEqual({ t: 300, cam: 'SELFIE_CAM', rate: 16 })
  expect(document.querySelector<HTMLSelectElement>('[data-speed]')!.value).toBe('16')
  expect(save).not.toHaveBeenCalled()
})

it('仅在复盘操作和播放结束时通知，播放中临时暂停后能恢复原倍速', () => {
  const { mission, save, slider, key } = mount()
  mission.seekReplay!({ t: 100, cam: 'NAV_CAMERA', rate: 16 })
  slider.value = '125'
  slider.dispatchEvent(new Event('input'))
  expect(save).toHaveLastReturnedWith({ t: 125, cam: 'NAV_CAMERA', rate: 16 })
  key('.')
  expect(save).toHaveLastReturnedWith({ t: 125.5, cam: 'NAV_CAMERA', rate: 16 })
  key(']')
  expect(save).toHaveLastReturnedWith({ t: 125.5, cam: 'NAV_CAMERA', rate: 32 })
  document.querySelector<HTMLButtonElement>('[data-camera="SAMPLER_CAM"]')!.click()
  expect(save).toHaveLastReturnedWith({ t: 125.5, cam: 'SAMPLER_CAM', rate: 32 })
  key(' ')
  const resume = mission.suspend!()
  mission.frame(0.1, 60)
  expect(mission.readReplay!()?.t).toBe(125.5)
  resume()
  mission.frame(0.1, 60)
  expect(mission.readReplay!()?.t).toBeCloseTo(128.7)
  expect(save).toHaveBeenCalledTimes(5)
  key(' ')
  expect(save).toHaveBeenCalledTimes(6)
  mission.seekReplay!({ t: HO3_REHEARSAL_DURATION_S - 0.05, cam: 'NAV_CAMERA', rate: 1 })
  key(' ')
  save.mockClear()
  mission.frame(0.1, 60)
  mission.frame(0.1, 60)
  expect(save).toHaveBeenCalledOnce()
  expect(save.mock.results[0]!.value.t).toBe(HO3_REHEARSAL_DURATION_S)
})

it('离开复盘后普通仿真不会读写复盘时间点', () => {
  const { mission, save, key } = mount()
  mission.home()
  expect(mission.readReplay!()).toBeUndefined()
  mission.start(defaultAsteroidSimConfig('TW2_SAMPLING'), true)
  mission.seekReplay!({ t: 120, cam: 'SAMPLER_CAM', rate: 16 })
  key(' ')
  key('2')
  expect(mission.readReplay!()).toBeUndefined()
  expect(save).not.toHaveBeenCalled()
})
