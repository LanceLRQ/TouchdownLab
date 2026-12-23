// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createKeybindings } from '@/app/keybindings'
import { defaultMarsConfig } from '@/core/mars/tianwen1Spec'
import type { MarsRenderFrame } from '@/core/mars/types'
import { createMarsSimulation } from '@/sim/marsSimulation'
import { clockText } from '@/ui/broadcastUi'
import { createMarsMission } from './marsMission'

const scene = vi.hoisted(() => ({
  world: { predictedTarget: undefined as MarsRenderFrame['coarseTarget'] },
  setCameraMode: vi.fn(), getCameraMode: () => 'FOLLOW', cameras: { insetMode: 'ONBOARD' },
  setTrajectoryVisible: vi.fn(), setHdaOverlayVisible: vi.fn(), swapInsetCamera: vi.fn(),
  resetView: vi.fn(), applyViewInput: vi.fn(), dispose: vi.fn(),
  pickGroundPoint: vi.fn(), capturePhoto: vi.fn(() => 'data:image/png;base64,AAAA'),
  update: vi.fn<(frame: MarsRenderFrame, dt: number, canvas?: HTMLCanvasElement) => void>(),
}))
const audio = vi.hoisted(() => ({
  unlock: vi.fn(), update: vi.fn(), silence: vi.fn(), dispose: vi.fn(), setMuted: vi.fn(), setVolume: vi.fn(),
}))
vi.mock('@/render/mars/marsSceneController', () => ({ MarsSceneController: class { constructor() { return scene } } }))
vi.mock('@/audio/marsAudio', () => ({ createMarsAudio: () => audio }))

const config = defaultMarsConfig({ profile: 'TW1_HOVER_HDA' })
const applied = vi.fn()
const get = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const current = () => scene.update.mock.lastCall![0]
const speed = () => Number(get<HTMLSelectElement>('.mars-hud [data-speed]').value)
const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }))
let mission: ReturnType<typeof createMarsMission>
beforeEach(() => {
  vi.clearAllMocks()
  const viewport = document.createElement('div')
  viewport.append(document.createElement('canvas'))
  document.body.append(viewport)
  mission = createMarsMission(viewport, config, {
    bindings: createKeybindings(), getPreferences: () => ({ quality: 'high' }),
    onConfigApplied: applied, onDisclaimer: vi.fn(), onFlight: vi.fn(), onHome: vi.fn(), onToggleQuality: vi.fn(),
    shared: { dismissOverlay: vi.fn(), handleGamepadAction: vi.fn() },
  })
})
afterEach(() => {
  mission.dispose()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

it('大厅不推进，任务可暂停、单步、回退并恢复播放，切换视角和隐藏小窗，卸载移除全部监听', () => {
  mission.home()
  mission.frame(.1, 60)
  expect(current().t).toBe(0)
  expect(scene.update.mock.lastCall![2]).toBeUndefined()
  expect(mission.cameraInput.getContext()).toBe('blocked')
  mission.start(config, false)
  expect(scene.update.mock.lastCall![2]).toBe(get('#mars-camera-inset canvas'))
  const input = mission.cameraInput
  expect(input.getContext()).toBe('SIMULATION')
  expect(input.getContext(get('select'))).toBe('blocked')
  press('.')
  expect(current().t).toBe(.5)
  input.togglePlayback()
  for (let i = 0; i < 30; i++) mission.frame(.1, 60)
  expect(current().t).toBe(3.5)
  input.togglePlayback()
  mission.frame(.1, 60)
  expect(current().t).toBe(3.5)
  press('6')
  expect(scene.setCameraMode).toHaveBeenLastCalledWith('ORBIT')
  input.applyViewInput(1, 2, 3)
  expect(scene.applyViewInput).toHaveBeenCalledWith(1, 2, 3)
  press('w')
  mission.frame(.1, 60)
  expect(scene.applyViewInput.mock.lastCall![1]).toBeGreaterThan(0)
  window.dispatchEvent(new KeyboardEvent('keyup', { key: 'w' }))
  get('#mars-camera-inset button').click()
  expect(scene.swapInsetCamera).toHaveBeenCalledOnce()
  input.toggleCleanView()
  mission.frame(.1, 60)
  expect(scene.update.mock.lastCall![2]).toBeUndefined()
  input.toggleCleanView()
  input.handleGamepadAction('rewind15s')
  expect(current().t).toBe(0)
  expect(get('.tw2-live').dataset.paused).toBe('true')
  input.togglePlayback()
  mission.frame(.1, 60)
  expect(current().t).toBe(.1)
  mission.dispose()
  mission.dispose()
  expect(audio.dispose).toHaveBeenCalledOnce()
  expect(scene.dispose).toHaveBeenCalledOnce()
  expect(document.querySelector('.mars-hud, .skip-batch')).toBeNull()
  scene.setCameraMode.mockClear()
  press('1')
  expect(scene.setCameraMode).not.toHaveBeenCalled()
})

it('分离剖面开场 15 秒保持 1×，自动巡航最高 4×，经过 EI 后回退重新同步', () => {
  mission.start(defaultMarsConfig({ profile: 'TW1_ORBIT_SEP' }), true)
  expect(scene.world.predictedTarget).toBeDefined()
  expect(current().coarseTarget).toBeUndefined()
  const lens = get('#mars-camera-inset summary')
  expect(lens.textContent).toContain('环绕器跟拍')
  const rates = new Set<number>()
  for (let i = 0; i < 2100 && current().t < 616; i++) {
    mission.frame(.1, 60)
    rates.add(speed())
    if (i < 150) expect(speed()).toBe(1)
    if (Math.abs(current().t - 45) < .5 || Math.abs(current().t - 615) < .5) expect(speed()).toBe(1)
  }
  expect(current().phase).toBe('HYPERSONIC_ENTRY')
  expect(lens.textContent).toContain('迎风配平')
  expect(Math.max(...rates)).toBe(4)
  mission.cameraInput.handleGamepadAction('rewind15s')
  expect(current().phase).toBe('ENTRY_COAST')
  expect(lens.textContent).toContain('环绕器跟拍')
  const t = current().t
  mission.frame(.1, 60)
  expect(current().t).toBe(t)
  get('.ui-top__drawer').click()
  get('#mars-pane-settings-tab').click()
  expect(get('#mars-pane-settings').textContent).toContain('125 km EI')
}, 15000)

it('自动最高仅可用到 4×，手动仍可选择 64× 并退出自动模式', () => {
  mission.start(defaultMarsConfig(), true)
  get('.ui-top__drawer').click()
  get('#mars-pane-settings-tab').click()
  const max = get<HTMLSelectElement>('.ui-alarm__autowarp [name=maxRate]')
  expect(max.value).toBe('4')
  expect(Array.from(max.options, option => option.value)).toEqual(['', '2', '4'])
  max.value = ''
  max.dispatchEvent(new Event('change'))
  advanceUntil(frame => frame.t >= 40)
  expect(speed()).toBe(4)
  const manual = get<HTMLSelectElement>('.mars-hud [data-speed]')
  manual.value = '64'
  manual.dispatchEvent(new Event('change'))
  expect(speed()).toBe(64)
  expect(get('.ui-autowarp-toggle').getAttribute('aria-pressed')).toBe('false')
})

it.each([{}, { windSpeedMps: 15, densityScale: 1.1 }])('闹钟与时间轴来自同配置自动预演，保留手动控制和初始状态 %o', environment => {
  const setup = defaultMarsConfig({ profile: 'TW1_CHUTE_TO_LAND', ...environment })
  const preview = createMarsSimulation(setup)
  preview.stepBy(2000)
  preview.stepBy(2)
  mission.start({ ...setup, manualEdlGates: true, manualSitePick: true }, false)
  expect(current()).toMatchObject({ t: 0, manualGates: { enabled: true }, manualSite: { enabled: true } })
  get('.ui-top__drawer').click()
  get('#mars-pane-settings-tab').click()
  const alarms = document.querySelectorAll('.ui-alarm__time')
  const dots = document.querySelectorAll('[data-arc-phase]')
  expect(dots).toHaveLength(11)
  expect(alarms).toHaveLength(dots.length)
  dots.forEach((dot, i) => {
    const event = preview.events.find(e => e.code === dot.getAttribute('data-arc-phase'))!
    expect(dot.getAttribute('aria-label')).toContain('预计 ' + clockText(event.t))
    expect(alarms[i].textContent).toBe(clockText(event.t))
  })
})

it('完整 EDL 通过等离子体区保持通信，展腿与点火前后自动降速，十二个节点均由预计变为历史', () => {
  mission.start(defaultMarsConfig(), true)
  const chip = get('.lunar-relay-chip')
  let plasma = false, deployments = 0, coasting = 0
  const phases = new Set<string>(), lenses = new Set<string>()
  const caption = get('#mars-camera-inset .lunar-camera-inset__caption')
  expect(get('.lunar-event-arc').querySelectorAll('[data-arc-phase]')).toHaveLength(12)
  for (let i = 0; i < 2800 && current().rover.phase !== 'SURFACE_ROAM'; i++) {
    mission.frame(.1, 60)
    phases.add(current().phase)
    lenses.add(caption.textContent!.split(' · ')[1])
    const f = current()
    plasma ||= f.plasmaActive && chip.dataset.plasma === 'true' && chip.dataset.blackout === 'false'
    if (f.heatshieldDebris && f.t - f.heatshieldDebris.releasedAtS < 15) {
      expect(speed()).toBe(1)
      if (f.legDeployRatio > 0 && f.legDeployRatio < 1) deployments++
      if (f.legDeployRatio < 1) expect(get('.ui-alarm-toast').textContent).not.toContain('到达节点：着陆腿锁定')
    }
    if (f.backshellDebris && f.engineIgnitionS === undefined) {
      expect(speed()).toBe(1)
      expect(f.thrustN).toBe(0)
      expect(get('.ui-alarm-toast').textContent).not.toContain('到达节点：主机点火')
      coasting++
    }
  }
  expect(plasma).toBe(true)
  expect(deployments).toBeGreaterThanOrEqual(39)
  expect(coasting).toBeGreaterThanOrEqual(9)
  expect([...lenses]).toEqual(['TRIM', 'CHUTE', 'LCAM', 'MAST'])
  expect(chip.dataset.blackout).toBe('false')
  expect([...phases]).toEqual(expect.arrayContaining(['HYPERSONIC_ENTRY', 'TRIM_WING_DEPLOY', 'PARACHUTE_DESCENT',
    'HEATSHIELD_JETTISON', 'POWERED_DESCENT', 'COARSE_AVOIDANCE', 'HOVER_HDA', 'TOUCHDOWN', 'ROVER_EGRESS']))
  expect(current().rover.phase).toBe('SURFACE_ROAM')
  expect(get('.mars-result').dataset.verdict).toBe('SAFE_TOUCHDOWN')
  expect(get('.lunar-event-arc').querySelectorAll('.ui-arc__dot--actual')).toHaveLength(12)
}, 15000)

it('触地后暂停保持静止，支持提前释放与自动释放，完整展开并沿双轨驶离', () => {
  for (const manual of [true, false]) {
    mission.start(config, true)
    for (let i = 0; i < 600 && !current().outcome; i++) mission.frame(.1, 60)
    expect(current().phase).toBe('TOUCHDOWN')
    expect(current().rover.phase).toBe('STOWED')
    if (manual) {
      mission.cameraInput.togglePlayback()
      const t = current().t
      mission.frame(.1, 60)
      expect(current().t).toBe(t)
      get('.mars-result .ui-button--primary').click()
      expect(current().rover.phase).toBe('RAMP_DEPLOY')
    }
    for (let i = 0; i < 35; i++) mission.frame(.1, 60)
    expect(current().rover.rampDeploy).toBeGreaterThan(0)
    expect(current().rover.rampDeploy).toBeLessThan(1)
    for (let i = 0; i < 200; i++) mission.frame(.1, 60)
    expect(current().rover.phase).toBe('SURFACE_ROAM')
    expect(current().rover.rolloff).toBe(1)
    mission.cameraInput.handleGamepadAction('rewind15s')
    expect(current().rover.phase).toBe('ROVER_UNFOLD')
  }
}, 15000)

it('人工选址等待时不推进，交回 AI 可继续，失败后时间保持不动', () => {
  mission.start({ ...config, manualSitePick: true }, true)
  get('.ui-top__drawer').click()
  for (let i = 0; i < 215; i++) mission.frame(.1, 60)
  expect(current().manualSite.status).toBe('AWAITING')
  expect(current().t).toBe(18)
  expect(get('#mars-drawer').hidden).toBe(true)
  expect(get<HTMLDetailsElement>('#mars-hazard-dock').open).toBe(true)
  expect(get('#mars-hazard-dock').hidden).toBe(false)
  get('.lunar-site-notice button:last-child').click()
  mission.frame(.1, 60)
  expect(current().t).toBeGreaterThan(18)
  mission.start({ ...config, initialPropellantKg: 0 }, true)
  expect(document.querySelectorAll('[data-arc-phase]')).toHaveLength(0)
  mission.frame(.1, 60)
  expect(current().phase).toBe('FAILED')
  expect(get('[data-arc-phase=FAILED]').classList.contains('ui-arc__dot--actual')).toBe(true)
  const time = current().t
  mission.cameraInput.togglePlayback()
  mission.frame(.1, 60)
  expect(current().t).toBe(time)
  expect(get<HTMLButtonElement>('.tw2-playback button').disabled).toBe(true)
})

const manual = defaultMarsConfig({ profile: 'TW1_CHUTE_TO_LAND', manualEdlGates: true })
const flat = { ...config, terrainPreset: 'FLAT_CALIBRATION' } as const
function advanceUntil(done: (frame: MarsRenderFrame) => boolean) {
  for (let i = 0; i < 1800 && !done(current()); i++) mission.frame(.1, 60)
  expect(done(current())).toBe(true)
}

it('手动闸门捕获 A/D/R，过滤重复、编辑框、组合键与对话框，早开伞提示实际动压与超速', () => {
  mission.start({ ...manual, manualEdlGates: false }, true)
  expect(get('.mars-gates').hidden).toBe(true)
  get('.ui-top__tools-options [aria-pressed]').click()
  expect(get('.mars-gates').hidden).toBe(false)
  expect(get('.mars-gates').textContent).toContain('σ*')
  expect(get('.mars-gates').textContent).toContain('ΔR')
  const bubble = vi.fn()
  window.addEventListener('keydown', bubble, { once: true })
  expect(press('a')).toBe(false)
  expect(bubble).not.toHaveBeenCalled()
  expect(current().manualGates.bankBiasDeg).toBe(-15)
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', key: 'a', repeat: true }))
  expect(current().manualGates.bankBiasDeg).toBe(-15)
  press('d')
  press('r')
  mission.frame(.1, 60)
  expect(current().manualGates).toMatchObject({ bankBiasDeg: 0, bankReversed: true })
  expect(scene.applyViewInput).not.toHaveBeenCalled()
  expect(get<HTMLDialogElement>('.ui-reset-confirm').open).toBe(false)
  get('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true }))
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', ctrlKey: true }))
  expect(current().manualGates.bankBiasDeg).toBe(0)
  mission.cameraInput.handleGamepadAction('resetFlight')
  press('a')
  expect(current().manualGates.bankBiasDeg).toBe(0)
  mission.cameraInput.dismissOverlay()
  advanceUntil(f => f.t >= 15)
  expect(get('.mars-gates [aria-keyshortcuts=T]').classList.contains('ui-button--primary')).toBe(true)
  expect(get('.mars-gates').querySelectorAll('.mars-row .mars-lamp[data-safe=false]').length).toBeGreaterThan(0)
  press('p')
  expect(current().outcome).toBe('CHUTE_SHRED')
  expect(get('.mars-diagnostic').textContent).toContain('CHUTE_SHRED')
  expect(get('.mars-diagnostic').textContent).toContain(current().dynamicPressurePa.toFixed(1))
  expect(get('.mars-gates').hidden).toBe(true)
})

it('Ma 与 q 达标仍能在高攻角时用按钮开伞并得到缠伞诊断', () => {
  mission.start(manual, true)
  advanceUntil(f => f.manualGates.machOk && f.manualGates.qOk)
  expect(get('.mars-gates').querySelectorAll('.mars-row .mars-lamp[data-safe=true]')).toHaveLength(2)
  get('.mars-gates [aria-keyshortcuts=P]').click()
  expect(current().outcome).toBe('LINE_TANGLE')
  expect(get('.mars-diagnostic').textContent).toMatch(/LINE_TANGLE.*3.5°/)
})

it('T 配平后在三灯安全时开伞，J 受 2.2 km 限制，规避方向影响分离后头顶警告', () => {
  mission.start({ ...manual, windSpeedMps: 15 }, true)
  advanceUntil(f => f.t >= 15)
  press('t')
  expect(current().phase).toBe('TRIM_WING_DEPLOY')
  advanceUntil(f => f.manualGates.machOk && f.manualGates.qOk && f.manualGates.aoaOk)
  expect(get('.mars-gates').querySelectorAll('.mars-row .mars-lamp[data-safe=true]')).toHaveLength(3)
  press('p')
  expect(current().phase).toBe('PARACHUTE_DESCENT')
  advanceUntil(f => f.phase === 'HEATSHIELD_JETTISON')
  expect(get<HTMLButtonElement>('.mars-gates [aria-keyshortcuts=J]').disabled).toBe(true)
  press('j')
  expect(current().backshellAttached).toBe(true)
  advanceUntil(f => f.legDeployRatio >= .3)
  expect(speed()).toBe(1)
  advanceUntil(f => f.altitudeAglM <= 1650)
  expect(get('.mars-gates').querySelectorAll('[data-dir]')).toHaveLength(6)
  get('[data-dir=EAST]').click()
  expect(current().manualGates.avoidanceDir).toBe('EAST')
  press('j')
  expect(current().backshellAttached).toBe(false)
  advanceUntil(f => f.manualGates.backshellWarning && !get('.mars-gates').hidden)
  expect(get('.mars-gates > .mars-lamp').dataset.safe).toBe('false')
}, 15000)

it('手动延迟抛背罩时只等待 J，提前完成的展腿提示不在预演时刻重播', () => {
  mission.start(manual, true)
  const toast = () => get('.ui-alarm-toast').textContent
  advanceUntil(f => f.t >= 15)
  press('t')
  advanceUntil(f => f.mach <= 1.93)
  press('p')
  advanceUntil(f => f.legDeployRatio === 1)
  advanceUntil(f => f.t >= 87)
  expect(toast()).not.toContain('到达节点：展腿')
  advanceUntil(f => f.t >= 227)
  expect(current().backshellAttached).toBe(true)
  expect(toast()).toContain('等待抛背罩')
  press('j')
  expect(toast()).toContain('等待主机点火')
  advanceUntil(f => f.engineIgnitionS !== undefined)
  expect(toast()).not.toContain('等待主机点火')
  mission.cameraInput.handleGamepadAction('rewind15s')
  mission.cameraInput.togglePlayback()
  advanceUntil(f => f.t >= 227)
  expect(toast()).toContain('等待抛背罩')
}, 15000)

it('手调倍速后预演闹钟提前降速，按实际进度报展腿与锁定，保留同名自建闹钟', () => {
  mission.start({ ...manual, manualEdlGates: false }, true)
  const toast = () => get('.ui-alarm-toast').textContent
  const select = get<HTMLSelectElement>('.mars-hud [data-speed]')
  const fast = () => { select.value = '4'; select.dispatchEvent(new Event('change')) }
  const form = get<HTMLFormElement>('.ui-alarm__form')
  get<HTMLInputElement>('.ui-alarm__form [name=time]').value = '82'
  get<HTMLInputElement>('.ui-alarm__form [name=label]').value = '着陆腿锁定'
  form.dispatchEvent(new Event('submit', { cancelable: true }))
  advanceUntil(f => f.heatshieldDebris !== undefined)
  const shield = current().heatshieldDebris!.releasedAtS
  fast()
  advanceUntil(f => f.t >= 81.1)
  expect(toast()).toContain('到达闹钟节点：着陆腿锁定')
  for (const [delay, label] of [[10, '展腿'], [14, '着陆腿锁定']] as const) {
    fast()
    advanceUntil(f => f.t >= shield + delay - .8)
    expect(speed()).toBe(1)
    expect(toast()).toContain('等待' + label)
    advanceUntil(f => f.t >= shield + delay + .1)
    expect(toast()).toContain('到达闹钟节点：' + label)
  }
}, 15000)

it('雷达与 3D 双向选址，拖动不落锁，点击后保留预览，确认后同一快照重选和观摩 AI', () => {
  mission.start({ ...flat, manualSitePick: true }, true)
  advanceUntil(f => f.manualSite.status === 'AWAITING')
  const radar = get<HTMLCanvasElement>('.mars-hazard-dock canvas')
  vi.spyOn(radar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 202, 202))
  const confirm = get<HTMLButtonElement>('.mars-site .ui-button--primary')
  const hint = get('.mars-site [aria-pressed]')
  expect(confirm.disabled).toBe(true)
  expect(hint.getAttribute('aria-pressed')).toBe('false')
  get('.mars-site [aria-keyshortcuts="5"]').click()
  expect(scene.setCameraMode).toHaveBeenCalledWith('HAZARDS')
  radar.dispatchEvent(new MouseEvent('pointermove', { clientX: 101, clientY: 101 }))
  const grid = current().hazardMap!
  expect(current().manualSite.preview?.candidate.x).toBeCloseTo(grid.originX + (grid.width - 1) * grid.spacingM / 2)
  expect(get('.mars-site output').textContent).toMatch(/坡度.*粗糙度.*燃料可达/)
  const surface = get<HTMLCanvasElement>('body > div:first-child > canvas')
  scene.pickGroundPoint.mockReturnValue({ x: 3, y: 1 })
  const pointer = (type: string, clientX: number) => surface.dispatchEvent(new PointerEvent(type, {
    bubbles: true, isPrimary: true, pointerId: 5, clientX, clientY: 45,
  }))
  pointer('pointermove', 75)
  expect(scene.pickGroundPoint).toHaveBeenCalledWith(75, 45)
  expect(current().manualSite.preview?.candidate).toMatchObject({ x: 3, y: 1 })
  pointer('pointerdown', 79)
  pointer('pointerup', 107)
  expect(scene.pickGroundPoint).toHaveBeenCalledTimes(1)
  pointer('pointerdown', 79)
  pointer('pointerup', 80)
  expect(scene.pickGroundPoint).toHaveBeenCalledTimes(2)
  radar.dispatchEvent(new MouseEvent('pointermove', { clientX: 1, clientY: 1 }))
  expect(current().manualSite.preview?.candidate.x).toBe(3)
  radar.dispatchEvent(new MouseEvent('click', { clientX: 101, clientY: 101 }))
  expect(current().manualSite.status).toBe('AWAITING')
  hint.click()
  expect(get('.mars-hazard-dock').textContent).toContain('AI · E')
  hint.click()
  expect(current().manualSite.peekedAi).toBe(true)
  confirm.click()
  expect(current().manualSite.status).toBe('LOCKED')
  advanceUntil(f => !!f.outcome)
  expect(current().outcome).toBe('SAFE_TOUCHDOWN')
  expect(get('.mars-duel').textContent).toMatch(/已参考 AI 提示.*玩家.*坡度.*粗糙度.*剩余推进剂.*综合得分.*AI/)
  expect(get<HTMLInputElement>('[name=trajectory]').checked).toBe(false)
  get('[name=trajectory]').click()
  expect(scene.setTrajectoryVisible).toHaveBeenLastCalledWith(true)
  get('.mars-result .tw2-actions button:nth-child(2)').click()
  expect(current().manualSite).toMatchObject({ status: 'AWAITING', peekedAi: false })
  expect(current().t).toBe(18)
  expect(speed()).toBe(1)
  pointer('pointerdown', 73)
  pointer('pointerup', 73)
  confirm.click()
  expect(current().target?.x).toBe(3)
  advanceUntil(f => !!f.outcome)
  const ai = current().manualSite.comparison!.ai
  get('.mars-result .tw2-actions button:nth-child(3)').click()
  expect(current().manualSite.status).toBe('AI')
  expect(current().t).toBe(18)
  advanceUntil(f => !!f.outcome)
  expect(current().propellantKg).toBe(ai.propellantRemainingKg)
  expect(get('.mars-duel').hidden).toBe(true)
}, 15000)

it('完整剖面开飞前即按同配置预演的精扫中心布障，重跑后在实际精扫范围内', () => {
  const setup = defaultMarsConfig({ manualSitePick: true })
  const preview = createMarsSimulation(setup)
  preview.stepBy(2000)
  const grid = preview.state.hazardMap!
  const x = grid.originX + 25, y = grid.originY + 25
  expect(Math.hypot(x, y)).toBeGreaterThan(30)
  mission.start(setup, false)
  const tools = [...document.querySelectorAll<HTMLButtonElement>('.ui-top__tools-options button')]
  tools.find(item => item.textContent === '布放火面障碍')!.click()
  expect(current().t).toBe(0)
  const canvas = get<HTMLCanvasElement>('.mars-obstacle-editor canvas')
  canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  get('.mars-obstacle-editor .ui-button--primary').click()
  const config = applied.mock.lastCall![0]
  expect(config.customObstacles).toMatchObject([{ x, y }])
  const replay = createMarsSimulation(config)
  replay.stepBy(2000)
  const actual = replay.state.hazardMap!
  expect(Math.abs(actual.originX + 25 - x)).toBeLessThan(25)
  expect(Math.abs(actual.originY + 25 - y)).toBeLessThan(25)
})

it('工具栏切换人工选址后布障，应用即重建场景并保留当前的手动设置', () => {
  mission.start(flat, true)
  scene.dispose.mockClear()
  const tools = [...document.querySelectorAll<HTMLButtonElement>('.ui-top__tools-options button')]
  tools.find(item => item.textContent === '100 m 人工选址')!.click()
  tools.find(item => item.textContent === '布放火面障碍')!.click()
  expect(mission.cameraInput.getContext()).toBe('overlay')
  get('.mars-obstacle-editor .lunar-obstacle-editor__actions button:first-child').click()
  get('.mars-obstacle-editor .ui-button--primary').click()
  expect(applied.mock.lastCall![0].customObstacles).toHaveLength(16)
  expect(applied.mock.lastCall![0].manualSitePick).toBe(true)
  expect(scene.dispose).toHaveBeenCalledOnce()
  expect(current().manualSite.enabled).toBe(true)
  expect(mission.cameraInput.getContext()).toBe('SIMULATION')
})

it('祝融号支持方向键组合、触摸长按、失焦与隐藏释放、合影导出和返回', () => {
  mission.start(flat, true)
  advanceUntil(f => f.rover.phase === 'SURFACE_ROAM')
  const drive = get('.mars-drive')
  expect(drive.hidden).toBe(false)
  expect(drive.textContent).toContain('15.0 m')
  const start = current().rover.odometerM
  press('w')
  press('a')
  mission.frame(.1, 60)
  expect(current().rover).toMatchObject({ throttle: 1, steer: 1 })
  expect(current().rover.odometerM).toBeGreaterThan(start)
  window.dispatchEvent(new KeyboardEvent('keyup', { key: 'a' }))
  mission.frame(.1, 60)
  expect(current().rover).toMatchObject({ throttle: 1, steer: 0 })
  window.dispatchEvent(new Event('blur'))
  mission.frame(.1, 60)
  expect(current().rover).toMatchObject({ throttle: 0, steer: 0 })
  press('s')
  press('d')
  mission.frame(.1, 60)
  expect(current().rover).toMatchObject({ throttle: -1, steer: -1 })
  document.dispatchEvent(new Event('visibilitychange'))
  mission.frame(.1, 60)
  expect(current().rover).toMatchObject({ throttle: 0, steer: 0 })
  expect(scene.applyViewInput).not.toHaveBeenCalled()
  expect(get('#mars-instruments').hidden).toBe(false)
  const input = get('input')
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true }))
  mission.frame(.1, 60)
  expect(current().rover.throttle).toBe(0)
  expect(input.dispatchEvent(new KeyboardEvent('keyup', { key: 'w', bubbles: true, cancelable: true }))).toBe(true)
  const forward = get('.mars-drive [aria-keyshortcuts=W]')
  forward.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, pointerType: 'touch' }))
  mission.frame(.1, 60)
  expect(current().rover.throttle).toBe(1)
  forward.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 2 }))
  mission.frame(.1, 60)
  expect(current().rover.throttle).toBe(0)
  get('.mars-drive .ui-button--primary').click()
  expect(current().rover.phase).toBe('SELFIE_CAMERA')
  const save = get<HTMLButtonElement>('.mars-drive .ui-button--primary:not([hidden])')
  expect(save.disabled).toBe(true)
  advanceUntil(f => f.rover.selfieReady && !save.disabled)
  const photo = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  save.click()
  expect(scene.capturePhoto).toHaveBeenCalledOnce()
  expect(photo.mock.instances[0]).toMatchObject({ download: 'Tianwen-1-Zhurong.png', href: 'data:image/png;base64,AAAA' })
  get('.mars-drive > button:last-child').click()
  expect(current().rover.phase).toBe('SURFACE_ROAM')
  expect(scene.setCameraMode).toHaveBeenLastCalledWith('FOLLOW')
}, 15000)
