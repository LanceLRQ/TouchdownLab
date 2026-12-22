// @vitest-environment jsdom
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { createCameraInput } from '@/app/cameraInput'
import { resetLocaleForTests, setLocale } from '@/i18n'
import { createKeybindings } from '@/app/keybindings'
import type { LunarSceneController } from '@/render/lunar'
import { defaultLunarSimConfig } from '@/vehicle/change4'
import { createLunarMission } from './lunarMission'

afterEach(() => { document.body.replaceChildren(); resetLocaleForTests(); vi.restoreAllMocks() })

function mountMission(config = defaultLunarSimConfig('CE4_HOVER_HDA')) {
  setLocale('zh')
  const root = document.createElement('main')
  const viewport = document.createElement('div')
  root.append(viewport)
  document.body.append(root)
  const scene = {
    pickGroundPoint: vi.fn(() => ({ x: 7, y: 6 })),
    render: vi.fn<LunarSceneController['render']>(), renderCameraInset: vi.fn(), setTerrain: vi.fn(), setStrategyGhosts: vi.fn(), reset: vi.fn(),
    setCameraMode: vi.fn(), applyViewInput: vi.fn(), resetView: vi.fn(), setTrajectoryVisible: vi.fn(), setHdaOverlayVisible: vi.fn(), dispose: vi.fn(),
  }
  const onFlight = vi.fn(), applied = vi.fn()
  const bindings = createKeybindings()
  const shared = { dismissOverlay: vi.fn(), handleGamepadAction: vi.fn() }
  const mission = createLunarMission(viewport, scene as unknown as LunarSceneController, config, vi.fn(), onFlight, applied,
    vi.fn(), vi.fn(), bindings, shared)
  return { root, viewport, bindings, scene, mission, config, onFlight, applied, shared }
}

it('挂载独立飞行 HUD，单步和切换机位后可确认障碍并重跑', () => {
  const { root, scene, mission, config, onFlight, applied } = mountMission()
  const hud = root.querySelector<HTMLElement>('.lunar-hud')!
  const button = (copy: string) => [...root.querySelectorAll('button')].find(node => node.textContent === copy)!

  mission.home()
  expect(hud.hidden).toBe(true)
  expect(scene.setCameraMode).toHaveBeenLastCalledWith('ORBIT')
  mission.start(config, false)
  expect(onFlight).toHaveBeenCalledOnce()
  expect(hud.hidden).toBe(false)
  button('飞行控制').click()
  button('单步 +0.5s').click()
  expect(scene.render.mock.lastCall![0].t).toBe(0.5)
  hud.querySelector<HTMLButtonElement>('[data-camera="SPLIT"]')!.click()
  expect(scene.setCameraMode).toHaveBeenLastCalledWith('SPLIT')

  button('布放月面障碍').click()
  const editor = root.querySelector<HTMLDialogElement>('.lunar-obstacle-editor')!
  expect(editor.open).toBe(true)
  editor.querySelector('canvas')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  button('确认').click()
  expect(applied).toHaveBeenCalledWith(expect.objectContaining({
    customObstacles: [expect.objectContaining({ kind: 'BOULDER', x: 0, y: 0 })],
  }))
  expect(onFlight).toHaveBeenCalledTimes(2)
  expect(scene.render.mock.lastCall![0].t).toBe(0)
  const terrain = scene.setTerrain.mock.lastCall![0]
  expect(terrain.obstacles.some((entry: { id: string }) => entry.id === 'custom-1')).toBe(true)
  mission.frame(0.1, 60)
  expect(scene.render.mock.lastCall![0].t).toBe(0.1)
  mission.dispose()
  expect(scene.dispose).toHaveBeenCalledOnce()
  expect(root.querySelector('.lunar-hud')).toBeNull()
})

it('画中画仅在飞行中展开且进入视口时跟随主视图刷新', () => {
  let intersect!: (entries: { isIntersecting: boolean }[]) => void
  const disconnect = vi.fn()
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof intersect) { intersect = callback }
    observe() {}
    disconnect = disconnect
  })
  const { mission, config, root, scene } = mountMission()
  mission.start(config, false)
  expect(scene.renderCameraInset).not.toHaveBeenCalled()
  intersect([{ isIntersecting: true }])
  mission.frame(.1, 60)
  expect(scene.renderCameraInset).toHaveBeenCalledWith(root.querySelector('.lunar-camera-inset canvas'), 'LCAM', expect.anything())
  const swap = root.querySelector<HTMLButtonElement>('.lunar-camera-inset [aria-label="与主画面互换"]')!
  swap.click()
  expect(scene.setCameraMode).toHaveBeenLastCalledWith('LCAM')
  swap.click()
  expect(scene.setCameraMode).toHaveBeenLastCalledWith('FOLLOW')
  intersect([{ isIntersecting: false }])
  mission.frame(.1, 60)
  intersect([{ isIntersecting: true }])
  root.querySelector<HTMLElement>('.lunar-camera-inset summary')!.click()
  mission.frame(.1, 60)
  mission.home()
  expect(scene.renderCameraInset).toHaveBeenCalledOnce()
  mission.dispose()
  expect(disconnect).toHaveBeenCalled()
  vi.unstubAllGlobals()
})

it('完整下降默认自动加速，手动选择倍速后立即交还控制权', () => {
  const { root, scene, mission, config } = mountMission(defaultLunarSimConfig('CE4_FULL_DESCENT'))
  const speed = root.querySelector<HTMLSelectElement>('select[aria-label="播放倍速"]')!
  const auto = root.querySelector<HTMLButtonElement>('.ui-autowarp-toggle')!
  mission.start(config, true)
  expect(auto?.getAttribute('aria-pressed')).toBe('true')
  expect(Array.from(speed.options).map(option => Number(option.value))).toEqual([0.25, 0.5, 1, 2, 4, 8, 16, 32])
  root.querySelector<HTMLButtonElement>('.ui-alarm-toast__skip')!.click()
  for (let i = 0; i < 30; i++) mission.frame(0.1, 10)
  expect(speed.value).toBe('16')
  speed.value = '0.5'
  speed.dispatchEvent(new Event('change'))
  expect(auto.getAttribute('aria-pressed')).toBe('false')
  const at = scene.render.mock.lastCall![0].t
  mission.frame(0.1, 10)
  expect(scene.render.mock.lastCall![0].t - at).toBeCloseTo(0.05)
  mission.dispose()
})

it('完整下降在四个关键节点前回到 1×，并在激光首扫时切回精避障图层', () => {
  const { root, scene, mission, config } = mountMission(defaultLunarSimConfig('CE4_FULL_DESCENT'))
  const radar = root.querySelector<HTMLCanvasElement>('.lunar-hazard-dock canvas')!
  const activeLayer = () => root.querySelector('.lunar-hazard-dock .lunar-radar__tabs [aria-pressed="true"]')?.getAttribute('data-layer')
  mission.start(config, true)
  expect(activeLayer()).toBe('optical')
  expect(radar.hidden).toBe(true)

  const watchTimes = new Map<string, number>()
  const rates: { timeS: number; rate: number }[] = []
  let previous = scene.render.mock.lastCall![0]
  for (let i = 0; i < 6500 && previous.phase !== 'TOUCHDOWN' && previous.phase !== 'FAILED'; i++) {
    mission.frame(0.1, 10)
    const frame = scene.render.mock.lastCall![0]
    rates.push({ timeS: previous.t, rate: (frame.t - previous.t) / 0.1 })
    if (frame.phase === 'PITCH_UP' && previous.phase !== 'PITCH_UP') watchTimes.set('pitch-up', frame.t)
    if (frame.opticalScan && !previous.opticalScan) {
      watchTimes.set('optical', frame.t)
      expect(activeLayer()).toBe('optical')
      expect(radar.hidden).toBe(false)
    }
    if (frame.scanStartedAt !== undefined && previous.scanStartedAt === undefined) {
      watchTimes.set('LiDAR', frame.t)
      expect(activeLayer()).toBe('elevation')
    }
    if (frame.gammaCutoff && !previous.gammaCutoff) watchTimes.set('cutoff', frame.t)
    previous = frame
  }
  expect(previous.phase).toBe('TOUCHDOWN')
  expect([...watchTimes.keys()]).toEqual(['pitch-up', 'optical', 'LiDAR', 'cutoff'])
  const pitchUp = watchTimes.get('pitch-up')!
  expect(rates.filter(sample => sample.timeS >= pitchUp - 22 && sample.timeS < pitchUp)
    .some(sample => Math.abs(sample.rate - 16) < 0.01)).toBe(true)
  for (const timeS of watchTimes.values()) {
    const approachRates = rates.filter(sample => sample.timeS >= timeS - 1 && sample.timeS < timeS)
    expect(approachRates.length).toBeGreaterThan(1)
    for (const sample of approachRates) expect(sample.rate).toBeCloseTo(1)
  }

  root.querySelector<HTMLButtonElement>('.tw2-control-toggle')!.click()
  const timeline = root.querySelector<HTMLInputElement>('.lunar-flight-control [data-rewind]')!
  timeline.value = String(watchTimes.get('optical')! + 1)
  timeline.dispatchEvent(new Event('change'))
  root.querySelector<HTMLButtonElement>('.tw2-control-toggle')!.click()
  expect(activeLayer()).toBe('optical')
  expect(radar.hidden).toBe(false)
  mission.dispose()
}, 15_000)

it('开场和回退零秒均以 1× 观察，暂停不消耗倒计时，跳过仅对本次生效', () => {
  const { root, scene, mission, config } = mountMission(defaultLunarSimConfig())
  const toast = root.querySelector<HTMLElement>('.ui-alarm-toast')!
  const speed = root.querySelector<HTMLSelectElement>('select[data-speed]')!
  const time = () => scene.render.mock.lastCall![0].t
  mission.start(config, true)
  expect(toast.dataset.tone).toBe('observe')
  expect(toast.textContent).toContain('任务开始')
  expect(toast.textContent).toContain('立即加速(15s)')
  setLocale('en')
  expect(toast.textContent).toContain('Mission start')
  expect(toast.textContent).toContain('Skip wait')
  setLocale('zh')
  for (let i = 1; i <= 150; i++) {
    mission.frame(.1, 10)
    expect(time()).toBeCloseTo(i / 10, 6)
    expect(speed.value).toBe('1')
    expect(toast.dataset.tone).toBe('observe')
  }
  mission.frame(.1, 10)
  expect(Number(speed.value)).toBeGreaterThan(1)
  key('f')
  const rewind = root.querySelector<HTMLInputElement>('[data-rewind]')!
  rewind.value = '0'
  rewind.dispatchEvent(new Event('change'))
  key('f')
  expect(time()).toBe(0)
  expect(speed.value).toBe('1')
  mission.frame(.1, 10)
  expect(toast.textContent).toContain('立即加速(15s)')
  key(' ')
  for (let i = 0; i < 12; i++) mission.frame(.1, 10)
  expect(time()).toBeCloseTo(1.2)
  expect(toast.textContent).toContain('立即加速(14s)')
  toast.querySelector<HTMLButtonElement>('.ui-alarm-toast__skip')!.click()
  mission.frame(.1, 10)
  expect(Number(speed.value)).toBeGreaterThan(1)
  expect(time()).toBeGreaterThan(1.3)
  mission.start(config, true)
  mission.frame(.1, 10)
  expect(time()).toBeCloseTo(.1)
  expect(toast.textContent).toContain('立即加速(15s)')
  mission.dispose()
})

it('开场观察固定 1×，工程面板的观察倍速从后续节点生效', () => {
  const { root, scene, mission, config } = mountMission(defaultLunarSimConfig())
  mission.start(config, true)
  key('e')
  root.querySelectorAll<HTMLButtonElement>('[role="tab"]')[3].click()
  const watch = root.querySelector<HTMLSelectElement>('[name=watchRate]')!
  watch.value = '2'
  watch.dispatchEvent(new Event('change'))
  const time = () => scene.render.mock.lastCall![0].t
  for (let i = 0; i < 150; i++) mission.frame(.1, 10)
  expect(time()).toBeCloseTo(15)
  for (let i = 0; i < 100 && time() < 45; i++) mission.frame(.1, 10)
  expect(time()).toBeGreaterThanOrEqual(45)
  expect(root.querySelector<HTMLSelectElement>('[data-speed]')!.value).toBe('2')
  mission.start(config, true)
  mission.frame(.1, 10)
  expect(time()).toBeCloseTo(.1)
  expect(root.querySelector('.ui-alarm-toast')!.textContent).toContain('1× 观察中')
  mission.dispose()
})

it.each([['CE4_ORBITAL_DESCENT', 32, 7], ['CE4_ELLIPTICAL_APPROACH', 16, 6]] as const)(
  '%s 使用多节点闹钟，巡航达到 %i× 并在点火前降至 1×', (profile, maxRate, count) => {
    const { root, scene, mission, config } = mountMission(defaultLunarSimConfig(profile))
    mission.start(config, true)
    const speed = root.querySelector<HTMLSelectElement>('select[aria-label="播放倍速"]')!
    root.querySelector<HTMLButtonElement>('.ui-top__drawer')!.click()
    root.querySelectorAll<HTMLButtonElement>('[role="tab"]')[3].click()
    const alarms = () => root.querySelectorAll('.ui-alarm__row')
    expect(alarms()).toHaveLength(count)
    expect(alarms()[0].querySelector('.ui-alarm__time')?.textContent).toBe('T+00:00')
    expect(alarms()[0].textContent).toContain('任务开始')
    expect(alarms()[0].querySelector('.ui-alarm__status')?.textContent).toBe('已触发')
    expect(alarms()[1].querySelector('.ui-alarm__status')?.textContent).toBe('等待中')
    expect(Number(Array.from(speed.options).at(-1)?.value)).toBe(64)
    expect(root.querySelector<HTMLSelectElement>('[name=maxRate]')!.value).toBe(String(maxRate))
    const toggle = root.querySelector<HTMLInputElement>('.ui-alarm__toggle')!
    toggle.click()
    expect(toggle.checked).toBe(false)
    root.querySelector<HTMLButtonElement>('.ui-alarm__restore')!.click()
    const form = root.querySelector<HTMLFormElement>('.lunar-hud .ui-alarm__form')!
    form.querySelector('input')!.value = '12'
    form.requestSubmit()
    expect(alarms()).toHaveLength(count + 1)
    alarms()[1].querySelector<HTMLButtonElement>('.ui-alarm__remove')!.click()
    expect(alarms()).toHaveLength(count)
    let peak = 1
    let previous = scene.render.mock.lastCall![0]
    const ignitions = []
    for (let i = 0; i < 1500 && previous.phase !== 'MAIN_BRAKING'; i++) {
      mission.frame(.1, 10)
      const frame = scene.render.mock.lastCall![0]
      peak = Math.max(peak, Number(speed.value))
      if (frame.phase !== previous.phase && (frame.phase === 'MAIN_BRAKING' || frame.phase === 'DEORBIT_BURN')) {
        expect(frame.t - previous.t).toBeCloseTo(.1, 5)
        expect(alarms()[ignitions.length + 1].querySelector('.ui-alarm__status')?.textContent).toBe('已触发')
        ignitions.push(frame.phase)
      }
      previous = frame
    }
    expect(peak).toBe(maxRate)
    expect(ignitions).toEqual(profile === 'CE4_ORBITAL_DESCENT' ? ['DEORBIT_BURN', 'MAIN_BRAKING'] : ['MAIN_BRAKING'])
    mission.dispose()
  })

function key(key: string, target: EventTarget = window) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event.defaultPrevented
}

it('共享输入只在月球飞行中控制主镜头，键盘与手柄尊重焦点、弹窗和重跑确认', () => {
  const { root, mission, config, scene, bindings, onFlight, shared } = mountMission()
  const pad = { connected: true, index: 0, mapping: 'standard', axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })) }
  vi.stubGlobal('navigator', { getGamepads: () => [pad] })
  const input = createCameraInput({ ...mission.cameraInput, cycleVehicle: vi.fn(), confirmLobby: vi.fn(), backToSelection: vi.fn() }, bindings)
  onTestFinished(() => { input.dispose(); mission.dispose(); vi.unstubAllGlobals(); localStorage.clear() })
  const press = (index: number) => {
    pad.buttons[index].pressed = true
    input.update(.1)
    pad.buttons[index].pressed = false
    input.update(.1)
  }
  expect(key('ArrowUp')).toBe(false)
  press(5)
  expect(scene.setCameraMode).not.toHaveBeenCalled()
  mission.start(config, false)
  for (const name of ['ArrowLeft', 'ArrowUp', '+']) expect(key(name)).toBe(true)
  input.update(.1)
  expect(scene.applyViewInput).toHaveBeenCalledWith(-1.4 * .1, .1, -1.1 * .1)
  for (const name of ['ArrowLeft', 'ArrowUp', '+']) window.dispatchEvent(new KeyboardEvent('keyup', { key: name }))
  key('-')
  input.update(.1)
  expect(scene.applyViewInput).toHaveBeenLastCalledWith(0, 0, 1.1 * .1)
  key('0')
  key('Home')
  expect(scene.resetView).toHaveBeenCalledTimes(2)
  const pip = root.querySelector<HTMLCanvasElement>('.lunar-camera-inset canvas')!
  pad.axes[2] = 1
  pad.buttons[7].value = 1
  for (const field of [pip, ...['input', 'textarea', 'select', 'div'].map(tag => document.createElement(tag))]) {
    if (field !== pip) root.append(field)
    if (field.tagName === 'DIV') field.setAttribute('contenteditable', 'true')
    field.focus()
    expect(mission.cameraInput.getContext()).toBe('blocked')
    key('Home', field)
    key('ArrowLeft', field)
    input.update(.1)
    field.blur()
  }
  expect(scene.applyViewInput).toHaveBeenCalledTimes(2)
  expect(scene.resetView).toHaveBeenCalledTimes(2)
  input.update(.1)
  expect(scene.applyViewInput).toHaveBeenLastCalledWith(1.4 * .1, 0, -1.1 * .1)
  pad.axes[2] = pad.buttons[7].value = 0
  press(5)
  expect(scene.setCameraMode).toHaveBeenLastCalledWith('LCAM')
  press(0)
  mission.frame(.1, 60)
  expect(scene.render.mock.lastCall![0].t).toBeCloseTo(.1)
  press(15)
  expect(root.querySelector<HTMLSelectElement>('[data-speed]')!.value).toBe('2')
  press(2)
  expect(root.querySelector<HTMLElement>('.lunar-hud')!.dataset.clean).toBe('true')
  press(2)
  bindings.setXbox('Y', 'toggleMute')
  press(3)
  expect(root.querySelector('.lunar-sound button')!.getAttribute('aria-pressed')).toBe('true')
  bindings.setXbox('Y', 'rewind15s')
  press(3)
  expect(scene.render.mock.lastCall![0].t).toBe(0)
  bindings.setXbox('Y', 'toggleHelp')
  press(3)
  expect(shared.handleGamepadAction).toHaveBeenCalledWith('toggleHelp')
  bindings.setXbox('Y', 'toggleDecisionLog')
  press(3)
  expect(mission.cameraInput.getContext()).toBe('overlay')
  expect(key('ArrowLeft')).toBe(false)
  press(11)
  expect(scene.resetView).toHaveBeenCalledTimes(2)
  press(1)
  expect(mission.cameraInput.getContext()).toBe('SIMULATION')
  bindings.setXbox('Y', 'resetFlight')
  press(3)
  expect(mission.cameraInput.getContext()).toBe('confirmReset')
  press(1)
  expect(onFlight).toHaveBeenCalledOnce()
  press(3)
  press(0)
  expect(onFlight).toHaveBeenCalledTimes(2)
})

it('支持键盘和画布双击，输入框、原生按钮、对话框、大厅及释放后不抢占按键', () => {
  const { root, viewport, mission, config, scene, bindings, onFlight } = mountMission()
  const canvas = document.createElement('canvas')
  viewport.append(canvas)
  expect(key('.')).toBe(false)
  mission.start(config, false)
  expect(key(' ')).toBe(true)
  mission.frame(0.1, 60)
  expect(scene.render.mock.lastCall![0].t).toBeCloseTo(0.1)
  expect(key('.')).toBe(true)
  mission.frame(0.1, 60)
  expect(scene.render.mock.lastCall![0].t).toBeCloseTo(0.6)
  for (const [i, mode] of ['FOLLOW', 'LCAM', 'HEATMAP', 'SURFACE', 'ORBIT', 'SPLIT'].entries()) {
    expect(key(String(i + 1))).toBe(true)
    expect(scene.setCameraMode).toHaveBeenLastCalledWith(mode)
  }
  canvas.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  expect(scene.resetView).toHaveBeenCalledOnce()
  key('f')
  const control = root.querySelector<HTMLElement>('.lunar-flight-control')!
  expect(control.hidden).toBe(false)
  expect(key('r', control.querySelector('input')!)).toBe(false)
  expect(key(' ', control.querySelector('button')!)).toBe(false)
  key('f')
  key('g')
  expect(root.querySelector<HTMLElement>('.lunar-guidance')!.hidden).toBe(false)
  key('e')
  expect(root.querySelector<HTMLElement>('.lunar-drawer')!.hidden).toBe(false)
  key('h')
  expect(root.querySelector<HTMLElement>('.lunar-hud')!.dataset.clean).toBe('true')
  key('h')
  key('l')
  expect(root.querySelector<HTMLDialogElement>('.lunar-decision-modal')!.open).toBe(true)
  expect(key('r')).toBe(false)
  expect(key('Escape')).toBe(true)
  const menu = root.querySelector<HTMLDetailsElement>('.ui-top__tools')!
  menu.open = true
  expect(key('Escape')).toBe(true)
  expect(menu.open).toBe(false)
  key('r')
  expect(root.querySelector<HTMLDialogElement>('.ui-reset-confirm')!.open).toBe(true)
  expect(onFlight).toHaveBeenCalledOnce()
  key('Escape')
  bindings.setKeyboard('step', 'K')
  expect(key('.')).toBe(false)
  expect(key('k')).toBe(true)
  bindings.reset('keyboard')
  mission.home()
  expect(key(' ')).toBe(false)
  mission.dispose()
  canvas.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  expect(scene.resetView).toHaveBeenCalledOnce()
})

it('悬停默认手动，1× 自定义闹钟、自动观察跳过和暂停时按墙钟过期的提示均生效', () => {
  const { root, mission, config, scene } = mountMission()
  const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
  mission.start(config, true)
  const auto = root.querySelector<HTMLButtonElement>('.ui-autowarp-toggle')!
  expect(auto.getAttribute('aria-pressed')).toBe('false')
  const toast = root.querySelector('.ui-alarm-toast')!
  key('e')
  root.querySelectorAll<HTMLButtonElement>('[role="tab"]')[3].click()
  const form = root.querySelector<HTMLFormElement>('.ui-alarm__form')!
  form.querySelector<HTMLInputElement>('[name=time]')!.value = '0.2'
  form.querySelector<HTMLInputElement>('[name=label]')!.value = '悬停检查'
  form.requestSubmit()
  for (let i = 0; i < 3; i++) mission.frame(.1, 60)
  expect(toast.textContent).toContain('悬停检查')
  auto.click()
  expect(auto.getAttribute('aria-pressed')).toBe('true')
  for (let i = 0; i < 150 && !toast.querySelector('.ui-alarm-toast__skip'); i++) mission.frame(.1, 60)
  expect(toast.textContent).toContain('立即加速')
  toast.querySelector<HTMLButtonElement>('.ui-alarm-toast__skip')!.click()
  expect(toast.textContent).not.toContain('立即加速')
  key(']')
  expect(auto.getAttribute('aria-pressed')).toBe('false')
  expect(toast.textContent).toContain('已手动调整倍速')
  key('[')
  key(' ')
  const time = scene.render.mock.lastCall![0].t
  now.mockReturnValue(4600)
  mission.frame(.1, 60)
  expect(toast.textContent).toBe('')
  expect(scene.render.mock.lastCall![0].t).toBe(time)
  mission.dispose()
})

it('调参重跑同步大厅配置、地形和飞行，普通重跑保留参数，复位恢复该剖面默认值', () => {
  const { mission, root, config, scene, applied, onFlight } = mountMission()
  mission.start(config, false)
  key('e')
  root.querySelectorAll<HTMLButtonElement>('[role="tab"]')[3].click()
  const seed = root.querySelector<HTMLInputElement>('.lunar-params [name=seed]')!
  const click = (label: string) => [...root.querySelectorAll('button')].find(node => node.textContent === label)!.click()
  seed.value = '373'
  seed.dispatchEvent(new Event('change'))
  const terrain = scene.setTerrain.mock.lastCall![0]
  click('应用并重跑')
  key('Escape')
  expect(applied).not.toHaveBeenCalled()
  click('应用并重跑')
  click('确认重跑')
  expect(applied).toHaveBeenLastCalledWith({ ...config, seed: 373 })
  expect(scene.setTerrain.mock.lastCall![0]).not.toBe(terrain)
  key('r')
  click('确认重跑')
  expect(seed.value).toBe('373')
  click('复位重跑')
  click('确认重跑')
  expect(applied).toHaveBeenLastCalledWith(config)
  expect(seed.value).toBe('42')
  expect(onFlight).toHaveBeenCalledTimes(4)
  mission.dispose()
})

it('对比轨迹关闭弹层后保留，切策略重跑更新高亮，换地形清除', () => {
  const { mission, root, scene, config, applied } = mountMission()
  mission.start(config, true)
  const toggle = root.querySelector<HTMLInputElement>('.ui-top__tools .lunar-ghost-toggle input')!
  toggle.click()
  expect(scene.setStrategyGhosts.mock.lastCall![0]).toHaveLength(4)
  const compare = [...root.querySelectorAll('button')].find(node => node.textContent === '算法对比')!
  compare.click()
  root.querySelectorAll<HTMLButtonElement>('.lunar-compare tbody button')[1].click()
  expect(applied).toHaveBeenCalledWith({ ...config, strategy: 'FUEL_REACHABLE' })
  expect(scene.setStrategyGhosts.mock.lastCall![0][1].active).toBe(true)
  mission.start({ ...config, seed: 7 }, true)
  expect(toggle.checked).toBe(false)
  mission.dispose()
})

it('嫦娥五号以 1× 观察 15 秒，跳过停泊滑行及采样后显示起飞许可', () => {
  const { root, mission, config, scene } = mountMission(defaultLunarSimConfig('CE5_LUNAR_DESCENT'))
  const latest = () => scene.render.mock.lastCall![0]
  mission.start(config, true)
  const speed = root.querySelector<HTMLSelectElement>('select[data-speed]')!
  for (let i = 0; i < 150; i++) {
    mission.frame(.1, 10)
    expect(speed.value).toBe('1')
  }
  expect(latest().t).toBeCloseTo(15)
  for (let i = 0; i < 400 && latest().phase !== 'TRANSFER_COAST'; i++) mission.frame(.1, 10)
  expect(latest().phase).toBe('TRANSFER_COAST')
  root.querySelector<HTMLButtonElement>('.lunar-parking-notice .lunar-skip')!.click()
  expect(latest().t).toBeGreaterThan(3500)
  let peak = 1
  for (let i = 0; i < 3500 && !latest().sampling; i++) {
    mission.frame(.1, 10)
    peak = Math.max(peak, Number(speed.value))
  }
  expect(peak).toBe(32)
  expect(latest().sampling?.stage).toBe('DRILL')
  root.querySelector<HTMLButtonElement>('.lunar-sampling-notice .lunar-skip')!.click()
  expect(latest().phase).toBe('TOUCHDOWN')
  expect(latest().sampling?.sampleGrams).toBe(1731)
  expect(root.querySelector<HTMLElement>('.lunar-result')!.dataset.verdict).toBe('SAFE_TOUCHDOWN')
  mission.home()
  expect(latest().sampling).toBeUndefined()
  mission.dispose()
}, 15_000)

it('起飞 Auto-Warp 完整保护解锁、排焰和调平，默认巡航达到 16×', () => {
  const { root, mission, config, scene } = mountMission(defaultLunarSimConfig('CE5_SURFACE_ASCENT'))
  mission.start(config, true)
  const speed = root.querySelector<HTMLSelectElement>('select[data-speed]')!
  const latest = () => scene.render.mock.lastCall![0]
  for (let i = 1; i <= 180; i++) {
    mission.frame(.1, 10)
    expect(speed.value).toBe('1')
    expect(latest().t).toBeCloseTo(i / 10)
    if (i === 40) expect(latest().ascent!.deflectorPlume).toBeGreaterThan(0)
  }
  expect(latest().phase).toBe('ASCENT_PITCH_TURN')
  let peak = 1
  for (let i = 0; i < 1000 && latest().phase !== 'ASCENT_COAST'; i++) {
    mission.frame(.1, 10)
    peak = Math.max(peak, Number(speed.value))
  }
  expect(peak).toBe(16)
  expect(latest().phase).toBe('ASCENT_COAST')
  expect(speed.value).toBe('1')
  mission.dispose()
})

it.each([['CE5_ORBITAL_RENDEZVOUS', 16], ['CE5_FULL_MISSION', 32]] as const)('%s 开场 15 s 保护，交会装配与跳转保持 %i× 自动上限', (profile, maxRate) => {
  const { root, mission, config, scene } = mountMission(defaultLunarSimConfig(profile))
  mission.start(config, true)
  const speed = root.querySelector<HTMLSelectElement>('select[data-speed]')!
  const latest = () => scene.render.mock.lastCall![0]
  for (let i = 1; i <= 150; i++) {
    mission.frame(.1, 10)
    expect(latest().t).toBeCloseTo(i / 10)
    expect(speed.value).toBe('1')
  }
  if (profile === 'CE5_FULL_MISSION') {
    for (const [phase, selector] of [['TRANSFER_COAST', '.lunar-parking-notice'], ['SURFACE_SAMPLING', '.lunar-sampling-notice'],
      ['LOR_FAR_PHASING', '.lunar-phasing-notice']]) {
      for (let i = 0; i < 3500 && latest().phase !== phase; i++) mission.frame(.1, 10)
      expect(latest().phase).toBe(phase)
      root.querySelector<HTMLButtonElement>(selector + ' .lunar-skip')!.click()
    }
    expect(latest().rendezvous?.farSkipped).toBe(true)
  }
  for (let i = 0; i < 3000 && latest().phase !== 'MISSION_COMPLETE'; i++) {
    mission.frame(.1, 10)
    expect(Number(speed.value)).toBeLessThanOrEqual(maxRate)
  }
  expect(latest().rendezvous).toMatchObject({ stage: 'COMPLETE', transferMm: 626 })
  expect(root.querySelector<HTMLElement>('.lunar-result')!.dataset.verdict).toBe('DOCKING_COMPLETE')
  mission.home()
  expect(latest().rendezvous).toBeUndefined()
  mission.dispose()
}, 20000)

it('M 接管退出 Auto-Warp，手动多轴抢先于相机绑定，保留机位、暂停和弹窗操作', () => {
  const { root, scene, mission, config, bindings } = mountMission(defaultLunarSimConfig('CE5_ORBITAL_RENDEZVOUS'))
  bindings.setKeyboard('viewUp', 'W')
  bindings.setKeyboard('viewRight', 'D')
  bindings.setKeyboard('zoomIn', 'Q')
  const camera = createCameraInput({ ...mission.cameraInput, cycleVehicle: vi.fn(), confirmLobby: vi.fn(), backToSelection: vi.fn() }, bindings)
  onTestFinished(() => { camera.dispose(); mission.dispose(); localStorage.clear() })
  mission.start(config, true)
  const latest = () => scene.render.mock.lastCall![0]
  const auto = root.querySelector<HTMLButtonElement>('.ui-autowarp-toggle')!
  expect(auto.getAttribute('aria-pressed')).toBe('true')
  const input = document.createElement('input')
  root.append(input)
  expect(key('m', input)).toBe(false)
  expect(latest().rendezvous!.manualControl).toBe(false)
  expect(key('m')).toBe(true)
  expect(auto.getAttribute('aria-pressed')).toBe('false')
  expect(scene.setCameraMode).toHaveBeenLastCalledWith('DOCKING_OPTICAL')
  expect(root.querySelector<HTMLSelectElement>('[data-speed]')!.value).toBe('1')
  function send(letter: string, type = 'keydown', repeat = false) {
    const event = new KeyboardEvent(type, { key: letter.toLowerCase(), code: 'Key' + letter, cancelable: true, repeat })
    window.dispatchEvent(event)
    if (type === 'keydown') expect(event.defaultPrevented).toBe(true)
  }
  const active = (letter: string) => root.querySelector('[data-key="' + letter + '"]')!.getAttribute('aria-pressed')
  send('C')
  send('C', 'keydown', true)
  expect(latest().rendezvous!.fineMode).toBe(true)
  for (const code of 'WDQIJU') { send(code); expect(active(code)).toBe('true') }
  camera.update(.1)
  expect(scene.applyViewInput).not.toHaveBeenCalled()
  mission.frame(.1, 10)
  const { relativeVelocity: v, relativeOmega: omega } = latest().rendezvous!
  expect(v.x).toBeCloseTo(-.004, 5)
  expect(v.y).toBeCloseTo(-.004, 5)
  expect(v.z).toBeCloseTo(.004, 5)
  expect(omega!.x).toBeLessThan(0)
  expect(omega!.y).toBeGreaterThan(0)
  expect(omega!.z).toBeLessThan(0)
  send('X')
  expect(active('X')).toBe('true')
  mission.frame(.1, 10)
  expect(Math.abs(latest().rendezvous!.relativeOmega!.x)).toBeLessThan(Math.abs(omega!.x))
  send('W', 'keyup')
  expect(active('W')).toBe('false')
  expect(active('D')).toBe('true')
  window.dispatchEvent(new Event('blur'))
  window.dispatchEvent(new Event('focus'))
  for (const code of 'DQIJUX') expect(active(code)).toBe('false')
  send('S')
  document.dispatchEvent(new Event('visibilitychange'))
  expect(active('S')).toBe('false')
  for (const [digit, mode] of [['1', 'FOLLOW'], ['2', 'DOCKING_OPTICAL'], ['3', 'ORBIT']]) {
    expect(key(digit)).toBe(true)
    expect(scene.setCameraMode).toHaveBeenLastCalledWith(mode)
  }
  key(' ')
  const t = latest().t
  mission.frame(.1, 10)
  expect(latest().t).toBe(t)
  key('r')
  expect(root.querySelector('dialog[open]')).toBeTruthy()
  expect(key('m')).toBe(false)
  expect(key('Escape')).toBe(true)
  expect(root.querySelector('dialog[open]')).toBeNull()
  send('M')
  expect(latest().rendezvous?.manualControl).toBe(false)
  send('W')
  camera.update(.1)
  expect(scene.applyViewInput).toHaveBeenCalledOnce()
})

it('跳到 30 m 后混用指针和键盘，松开、失焦和重试都不会残留推力', () => {
  const { root, scene, mission, config } = mountMission(defaultLunarSimConfig('CE5_ORBITAL_RENDEZVOUS'))
  onTestFinished(mission.dispose)
  mission.start(config, true)
  const frame = () => scene.render.mock.lastCall![0]
  const click = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('.lunar-docking-notice button')].find(b => b.textContent === label)!.click()
  click('跳至 30 m 停泊点')
  const hold = frame().t
  expect(frame().rendezvous?.holdPointM).toBe(30)
  click('手动 RCS 对接 (M)')
  const w = root.querySelector<HTMLButtonElement>('.lunar-docking-pad [data-key=W]')!
  w.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7 }))
  key('w')
  w.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7 }))
  expect(w.getAttribute('aria-pressed')).toBe('true')
  mission.frame(.1, 10)
  expect(frame().rcsTranslation!.z).toBeCloseTo(.16 / .55)
  expect(frame().rcsThrottle.x).toBeCloseTo(0, 10)
  window.dispatchEvent(new Event('blur'))
  mission.frame(.1, 10)
  expect(frame().rcsTranslation!.z).toBeCloseTo(0, 10)
  expect(frame().rcsThrottle.x).toBeCloseTo(0, 10)
  key('q')
  mission.frame(.1, 10)
  click('退回接管点重试')
  expect(frame().t).toBe(hold)
  expect(frame().rendezvous?.manualControl).toBe(true)
  mission.frame(.1, 10)
  expect(frame().t).toBe(hold)
  key(' ')
  mission.frame(.1, 10)
  expect(frame().rcsThrottle.z).toBeCloseTo(0, 10)
})

it('首扫暂停并退出自动加速，只将主画布轻点传给月面选址', () => {
  const { root, scene, mission, config, viewport } = mountMission({ ...defaultLunarSimConfig('CE4_HOVER_HDA'), manualSitePick: true })
  onTestFinished(mission.dispose)
  const canvas = document.createElement('canvas')
  viewport.append(canvas)
  const frame = () => scene.render.mock.lastCall![0]
  const auto = root.querySelector<HTMLButtonElement>('.ui-autowarp-toggle')!
  mission.start(config, true)
  auto.click()
  expect(auto.getAttribute('aria-pressed')).toBe('true')
  for (let i = 0; i < 200 && !frame().manualSite?.awaiting; i++) mission.frame(.1, 10)
  expect(frame().manualSite?.awaiting).toBe(true)
  expect(auto.getAttribute('aria-pressed')).toBe('false')
  expect(root.querySelector<HTMLSelectElement>('[data-speed]')!.value).toBe('1')
  const time = frame().t
  mission.frame(.1, 10)
  expect(frame().t).toBe(time)
  function point(type: string, x: number, button = 0, target: HTMLElement = canvas) {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, isPrimary: true, button, clientX: x, clientY: 10 }))
  }
  point('pointerdown', 0)
  point('pointermove', 6)
  point('pointerup', 0)
  point('pointerdown', 10, 2)
  point('pointerup', 10, 2)
  point('pointerdown', 10, 0, viewport)
  point('pointerup', 10, 0, viewport)
  expect(scene.pickGroundPoint).not.toHaveBeenCalled()
  point('pointerdown', 10)
  point('pointerup', 15)
  expect(scene.pickGroundPoint).toHaveBeenCalledWith(15, 10)
  expect(frame().manualSite?.preview).toMatchObject({ x: 7, y: 6 })
  root.querySelector<HTMLButtonElement>('.lunar-hazard-dock .lunar-site-controls button')!.click()
  expect(frame().phase).toBe('AVOIDANCE_TRANSLATE')
  point('pointerdown', 10)
  point('pointerup', 10)
  expect(scene.pickGroundPoint).toHaveBeenCalledOnce()
})
