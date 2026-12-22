// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createKeybindings } from '@/app/keybindings'
import { defaultSkipReentryConfig } from '@/core/reentry/change5Returner'
import type { SkipReentryRenderFrame } from '@/core/reentry/types'
import { createSkipReentryMission } from './skipReentryMission'

const scene = vi.hoisted(() => ({
  setMode: vi.fn(), setTrajectoryVisible: vi.fn(), setNightMode: vi.fn(), setQuality: vi.fn(),
  cameras: { resetView: vi.fn(), applyViewInput: vi.fn() }, dispose: vi.fn(),
  render: vi.fn<(f: SkipReentryRenderFrame) => void>(),
}))
const audio = vi.hoisted(() => ({
  unlock: vi.fn(), update: vi.fn(), silence: vi.fn(), dispose: vi.fn(), setMuted: vi.fn(), setVolume: vi.fn(),
}))
vi.mock('@/render/reentry/skipReentryScene', () => ({ SkipReentryScene: class { constructor() { return scene } } }))
vi.mock('@/audio/reentryAudio', () => ({ createReentryAudio: () => audio }))

const config = defaultSkipReentryConfig()
const get = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const current = () => scene.render.mock.lastCall![0]
const speed = () => Number(get<HTMLSelectElement>('.skip-hud [data-speed]').value)
const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }))
const onConfigApplied = vi.fn(), onDisclaimer = vi.fn()
let mission: ReturnType<typeof createSkipReentryMission>
beforeEach(() => {
  vi.clearAllMocks()
  const viewport = document.createElement('div')
  document.body.append(viewport)
  mission = createSkipReentryMission(viewport, config, {
    bindings: createKeybindings(), getPreferences: () => ({ night: false, quality: 'high' }),
    onConfigApplied, onDisclaimer, onFlight: vi.fn(), onHome: vi.fn(), onToggleNight: vi.fn(), onToggleQuality: vi.fn(),
    shared: { dismissOverlay: vi.fn(), handleGamepadAction: vi.fn() },
  })
})
afterEach(() => {
  if (document.querySelector('.skip-hud')) mission.dispose()
  document.body.replaceChildren()
})

it('开局 15 秒保持 1×，默认巡航达到 32×，在所有节点前降速并触发闹钟', () => {
  mission.start(config, true)
  expect(current().phase).toBe('ORBITER_SEPARATION')
  get('[name=profileInset]').click()
  get('.skip-hud [aria-label="工程数据面板"]').click()
  get('#skip-pane-settings-tab').click()
  const rates = new Set<number>()
  const rows = document.querySelectorAll('.skip-hud .ui-alarm__row')
  expect(rows).toHaveLength(9)
  let observed = 0
  for (let i = 0; !current().outcome && i < 2200; i++) {
    mission.frame(.1, 60)
    rates.add(speed())
    if (i < 150) {
      expect(speed()).toBe(1)
      expect(current().t).toBeCloseTo((i + 1) / 10)
    }
    if (rows[observed]?.hasAttribute('data-triggered')) {
      expect(speed()).toBe(1)
      observed++
    }
  }
  expect(observed).toBe(9)
  expect(Math.max(...rates)).toBe(32)
  expect(current().outcome).toBe('SAFE_TOUCHDOWN')
  expect(get('.skip-result').dataset.verdict).toBe('SAFE_TOUCHDOWN')
}, 15000)

it('快捷入口、暂停单步、自动倍速切换、手柄桥接与释放', () => {
  expect(mission.cameraInput.getContext()).toBe('blocked')
  mission.start({ ...config, startMode: 'ENTRY_120KM' }, false)
  expect(current().orbiter).toBeNull()
  mission.frame(.1, 60)
  expect(current().t).toBe(0)
  press('.')
  expect(current().t).toBe(.5)
  const input = mission.cameraInput
  expect(input.getContext()).toBe('SIMULATION')
  expect(input.getContext(get('.skip-hud [data-speed]'))).toBe('blocked')
  input.applyViewInput(1, 2, 3)
  expect(scene.cameras.applyViewInput).toHaveBeenCalledWith(1, 2, 3)
  input.cycleCamera(-1)
  expect(scene.setMode).toHaveBeenLastCalledWith('SURFACE')
  press('2')
  expect(scene.setMode).toHaveBeenLastCalledWith('PLASMA')
  press('h')
  expect(get('.skip-hud').dataset.clean).toBe('true')
  input.toggleCleanView()
  expect(get('.skip-hud').dataset.clean).toBe('false')
  input.stepTimeScale(1)
  expect(speed()).toBe(2)
  get('.skip-hud .ui-autowarp-toggle').click()
  input.togglePlayback()
  mission.frame(.1, 60)
  expect(current().t).toBeCloseTo(.6)
  expect(speed()).toBe(1)
  press(' ')
  mission.frame(.1, 60)
  expect(current().t).toBeCloseTo(.6)
  input.handleGamepadAction('toggleDecisionLog')
  expect(input.getContext()).toBe('overlay')
  input.dismissOverlay()
  expect(input.getContext()).toBe('SIMULATION')
  mission.home()
  expect(input.getContext()).toBe('blocked')
  mission.dispose()
  expect(audio.dispose).toHaveBeenCalledOnce()
  expect(scene.dispose).toHaveBeenCalledOnce()
  expect(document.querySelector('.skip-hud, .skip-batch')).toBeNull()
  scene.setMode.mockClear()
  press('4')
  expect(scene.setMode).not.toHaveBeenCalled()
})

it('参数编辑校验偏差边界，应用后更新草稿并从新起点播放', () => {
  mission.start(config, true)
  get('.skip-hud .ui-top__tools-options button').click()
  const start = get<HTMLSelectElement>('.skip-settings [name=startMode]')
  start.value = 'ENTRY_120KM'
  start.dispatchEvent(new Event('change'))
  const angle = get<HTMLInputElement>('.skip-settings [name=entryFpaOffsetDeg]')
  angle.value = '1.21'
  angle.dispatchEvent(new Event('change'))
  expect(angle.value).toBe('0')
  angle.value = '-.15'
  angle.dispatchEvent(new Event('change'))
  get('.skip-settings .ui-button--primary').click()
  expect(onConfigApplied).toHaveBeenCalledWith({ ...config, startMode: 'ENTRY_120KM', entryFpaOffsetDeg: -.15 })
  expect(current().orbiter).toBeNull()
  mission.frame(.1, 60)
  expect(current().t).toBeCloseTo(.1)
})

it('平滑帧率在暂停中仍更新，F/G/E 互不串键，回退重算后暂停并保留机位', () => {
  mission.start(config, false)
  mission.frame(.1, 58.7)
  expect(get('.tw2-fps').textContent).toBe('59 FPS')
  const disclaimer = get('.ui-top__actions > button:last-child')
  disclaimer.click()
  expect(onDisclaimer).toHaveBeenCalledWith(disclaimer)
  press('g')
  expect(get('.lunar-guidance').hidden).toBe(false)
  press('g')
  press('f')
  expect(get('.lunar-flight-control').hidden).toBe(false)
  press('e')
  expect(get('.lunar-drawer').hidden).toBe(false)
  press('5')
  get('.tw2-rates__quick button:last-child').click()
  press(' ')
  mission.frame(.1, 60)
  expect(current().t).toBeGreaterThan(3)
  const slider = get<HTMLInputElement>('[data-rewind]')
  slider.value = '2'
  slider.dispatchEvent(new Event('change'))
  mission.frame(.1, 60)
  expect(current().t).toBe(2)
  expect(get('.tw2-live').dataset.paused).toBe('true')
  expect(get('[data-camera=SURFACE]').getAttribute('aria-pressed')).toBe('true')
  press('.')
  expect(current().t).toBe(2.5)
})

it('观察窗可以跳过，手动倍速退出自动加速并显示统一提醒', () => {
  mission.start(config, true)
  get('[name=profileInset]').click()
  for (let i = 0; i < 500 && !document.querySelector('.ui-alarm-toast__skip'); i++) mission.frame(.1, 60)
  const skip = get('.ui-alarm-toast__skip')
  expect(skip.textContent).toContain('立即加速')
  skip.click()
  expect(document.querySelector('.ui-alarm-toast__skip')).toBeNull()
  mission.frame(.1, 60)
  expect(speed()).toBeGreaterThan(1)
  get('.tw2-rates__quick button').click()
  expect(speed()).toBe(1)
  expect(get('.ui-alarm-toast').textContent).toContain('自动加速已关闭')
  expect(get('.ui-autowarp-toggle').getAttribute('aria-pressed')).toBe('false')
})
