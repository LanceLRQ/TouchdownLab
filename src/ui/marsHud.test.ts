// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createKeybindings } from '@/app/keybindings'
import { defaultMarsConfig } from '@/core/mars/tianwen1Spec'
import type { MarsProfileId } from '@/core/mars/types'
import { resetLocaleForTests, setLocale } from '@/i18n'
import { AutoWarp } from '@/sim/autoWarp'
import { createMarsSimulation } from '@/sim/marsSimulation'
import { createMarsHud, MARS_SPEEDS, type MarsHudState } from './marsHud'

let hud: ReturnType<typeof createMarsHud>
afterEach(() => {
  hud.dispose()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
  resetLocaleForTests()
})

function mount(profile: MarsProfileId = 'TW1_FULL_EDL') {
  setLocale('zh')
  const callbacks = {
    onHome: vi.fn(), onStep: vi.fn(), onTogglePause: vi.fn(), onSpeed: vi.fn(), onDisclaimer: vi.fn(),
    autoWarp: { onToggle: vi.fn(), onConfigChange: vi.fn(), onSkipObservation: vi.fn() },
    onRewind: vi.fn(), onRestart: vi.fn(), onCameraChange: vi.fn(), onResetView: vi.fn(), onSwapCamera: vi.fn(),
    onToggleQuality: vi.fn(), onTrajectoryVisible: vi.fn(), onHdaOverlayVisible: vi.fn(),
    onMuted: vi.fn(), onVolume: vi.fn(), onMonteCarlo: vi.fn(), onStartRoverEgress: vi.fn(),
    onManualMode: vi.fn(), onAvoidance: vi.fn(), onToggleAiHint: vi.fn(), onConfirmManualSite: vi.fn(),
    onRetryManualSite: vi.fn(), onWatchAiSite: vi.fn(), onDrive: vi.fn(), onSelfie: vi.fn(), onSavePhoto: vi.fn(), onObstacleEditor: vi.fn(),
    onManualGate: vi.fn(), onPickSite: vi.fn(), onDeferManualSite: vi.fn(),
    alarms: { add: vi.fn(), toggle: vi.fn(), remove: vi.fn(), restore: vi.fn() },
  }
  const viewport = document.createElement('div')
  hud = createMarsHud(callbacks, createKeybindings(), viewport)
  document.body.append(hud.element)
  const flight = createMarsSimulation({ profile })
  const preview = createMarsSimulation({ profile })
  preview.stepBy(2000)
  preview.stepBy(2)
  const schedule = Object.fromEntries(preview.events.map(event => [event.code, event.t]))
  const warp = new AutoWarp(MARS_SPEEDS)
  const update = (insetMode: MarsHudState['insetMode'] = 'TRIM') => hud.update({ frame: flight.frame, flight, paused: true, fps: 59.8, rate: 1, camera: 'FOLLOW',
    insetMode, schedule, alarms: [], quality: 'high', warp: warp.snapshot })
  update()
  const get = <T extends Element = HTMLElement>(selector: string) => hud.element.querySelector<T>(selector)!
  return { get, flight, update, callbacks, viewport }
}

it('窄屏取景避开折叠面板，转到横屏后只预留右栏', () => {
  const compact = { matches: true }
  vi.stubGlobal('matchMedia', () => compact)
  let measure!: () => void
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: (entries: ResizeObserverEntry[]) => void) { measure = () => callback([]) }
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  const { get } = mount('TW1_ORBIT_SEP')
  const panels = get('.lunar-side-panels')
  vi.spyOn(get('.lunar-top'), 'offsetHeight', 'get').mockReturnValue(79)
  vi.spyOn(panels, 'offsetTop', 'get').mockReturnValue(89)
  vi.spyOn(hud.element, 'clientHeight', 'get').mockReturnValue(422)
  const width = vi.spyOn(hud.element, 'clientWidth', 'get').mockReturnValue(390)
  const left = vi.spyOn(panels, 'offsetLeft', 'get').mockReturnValue(16)
  const height = vi.spyOn(panels, 'offsetHeight', 'get').mockReturnValue(31)
  measure()
  expect(hud.insets).toMatchObject({ top: 120, right: 0 })
  left.mockReturnValue(156)
  height.mockReturnValue(152)
  measure()
  expect(hud.insets).toMatchObject({ top: 79, right: 234 })
  height.mockReturnValue(0)
  measure()
  expect(hud.insets).toMatchObject({ top: 79, right: 0 })
  compact.matches = false
  width.mockReturnValue(844)
  left.mockReturnValue(568)
  height.mockReturnValue(172)
  measure()
  expect(hud.insets).toMatchObject({ top: 79, right: 276 })
})

it('共享顶栏、14 个轨道任务节点与双语中继状态，区分等离子体和通信中断', () => {
  const { get, flight, update, callbacks } = mount('TW1_ORBIT_SEP')
  expect(get('.tw2-top.lunar-top .lunar-title').textContent).toBe('TIANWEN-1 · UTOPIA')
  expect(get('.lunar-relay-chip').textContent).toContain('17.8')
  expect(get('.tw2-fps').textContent).toBe('60 FPS')
  expect(get('#mars-instruments').firstElementChild).toBe(get('.lunar-event-arc'))
  expect(get('#mars-instruments').lastElementChild).toBe(get('.lunar-instrument-block'))
  expect(get('.lunar-event-arc').querySelectorAll('[data-arc-phase]')).toHaveLength(14)
  expect(Array.from(get<HTMLSelectElement>('.lunar-playback .tw2-speed').options, o => Number(o.value))).toEqual([.25, .5, 1, 2, 4, 8, 16, 32, 64])
  const select = () => get('[data-arc-phase=SEPARATION]').dispatchEvent(new MouseEvent('click'))
  select()
  expect(get('.ui-arc__popover-details').textContent).toContain('预计')
  expect(get('.ui-arc__popover-actions').hidden).toBe(true)
  flight.stepBy(17)
  update()
  select()
  get('.ui-arc__confirm').click()
  expect(callbacks.onRewind).toHaveBeenCalledWith(15)
  flight.stepBy(685)
  update()
  expect(get('.lunar-relay-chip').dataset.blackout).toBe('false')
  expect(get('.lunar-relay-chip').textContent).toContain('等离子体 · 中继正常')
  hud.handleShortcut('toggleDecisionLog')
  expect(get('.mars-log').querySelectorAll('.skip-decision')).toHaveLength(flight.events.length + flight.decisions.length)
  setLocale('en')
  expect(get('.lunar-relay-chip').textContent).toContain('Plasma · Relay online')
  expect(get('.mars-log').textContent).toContain('iterations')
  expect(get('.mars-log').textContent).toContain('PLASMA_START')
  expect(get('.tw2-phase').textContent).toBe('Hypersonic entry')
})

it('制导日志区分大底和背罩的抛离与落地，落地事件不增加时间轴节点', () => {
  const { get, flight, update } = mount('TW1_CHUTE_TO_LAND')
  flight.stepBy(400)
  update()
  hud.handleShortcut('toggleDecisionLog')
  const title = (code: string) => Array.from(get('.mars-log').querySelectorAll('.skip-decision'))
    .find(row => row.querySelector('span')?.textContent?.startsWith(code))?.querySelector('strong')?.textContent
  expect(title('HEATSHIELD_JETTISON')).toContain('抛大底')
  expect(title('HEATSHIELD_IMPACT')).toContain('大底落地')
  expect(title('POWERED_DESCENT')).toContain('抛背罩')
  expect(title('BACKSHELL_IMPACT')).toContain('背罩落地')
  expect(get('[data-arc-phase$="_IMPACT"]')).toBeNull()
  setLocale('en')
  expect(title('HEATSHIELD_IMPACT')).toContain('Heat shield impact')
  expect(title('BACKSHELL_IMPACT')).toContain('Backshell impact')
})

it('手动错过预计时间后移除过期预告，指令实际执行与回拨均可恢复节点', () => {
  const { get, flight, update } = mount('TW1_CHUTE_TO_LAND')
  flight.setManualEdlGates(true)
  flight.stepBy(15)
  flight.triggerManualTrimWing()
  flight.stepBy(42.9)
  flight.triggerManualParachute()
  const node = (code: string) => get('[data-arc-phase=' + code + ']')
  flight.stepBy(168.1)
  update()
  expect(node('ENGINE_IGNITION')).toBeNull()
  flight.stepBy(12)
  update()
  for (const code of ['POWERED_DESCENT', 'ENGINE_IGNITION', 'COARSE_AVOIDANCE']) expect(node(code)).toBeNull()
  expect(flight.triggerManualBackshellSep()).toBe(true)
  update()
  expect(node('POWERED_DESCENT').classList.contains('ui-arc__dot--actual')).toBe(true)
  expect(node('ENGINE_IGNITION').getAttribute('aria-label')).toContain('预计')
  flight.rewindTo(200)
  update()
  expect(node('POWERED_DESCENT').getAttribute('aria-label')).toContain('预计')
})

it('回拨到抛大底后，展腿和点火节点恢复为预计状态，着陆腿进度跟随实际动作', () => {
  const { get, flight, update } = mount('TW1_CHUTE_TO_LAND')
  flight.stepBy(400)
  const shield = flight.state.heatshieldDebris!.releasedAtS
  const shell = flight.state.backshellDebris!.releasedAtS
  const actual = (code: string) => get('[data-arc-phase=' + code + ']').classList.contains('ui-arc__dot--actual')
  flight.rewindTo(shell + .5)
  update()
  expect(actual('POWERED_DESCENT')).toBe(true)
  expect(actual('ENGINE_IGNITION')).toBe(false)
  expect(get('.tw2-phase').textContent).toContain('等待点火')
  flight.stepBy(1)
  update()
  expect(actual('ENGINE_IGNITION')).toBe(true)
  flight.rewindTo(shield + 5)
  update()
  expect(actual('HEATSHIELD_JETTISON')).toBe(true)
  expect(actual('LEGS_DEPLOY')).toBe(false)
  expect(get('.tw2-phase').textContent).toContain('等待展腿')
  const legs = get<HTMLProgressElement>('[data-reading="LEGS"] progress')
  expect(legs.value).toBe(0)
  flight.stepBy(7)
  update()
  expect(actual('LEGS_DEPLOY')).toBe(true)
  expect(actual('LEGS_LOCKED')).toBe(false)
  expect(legs.value).toBeCloseTo(.5)
  flight.stepBy(3)
  update()
  expect(actual('LEGS_LOCKED')).toBe(true)
  expect(legs.value).toBe(1)
  get('.ui-top__drawer').click()
  expect(get('#mars-pane-attitude').textContent).toContain('雷达辅助惯导')
})

it('侧栏自动切换走廊、机载和避障视图，尊重手动折叠与纯净模式', () => {
  const { get, flight, update, callbacks } = mount('TW1_CHUTE_TO_LAND')
  const profile = get<HTMLDetailsElement>('#mars-profile-inset')
  const radar = get<HTMLDetailsElement>('#mars-hazard-dock')
  expect(profile.open).toBe(true)
  expect(radar.open).toBe(false)
  expect(get('#mars-corridor canvas').getAttribute('aria-label')).toContain('速度')
  expect(get('.lunar-side-panels').children).toHaveLength(3)
  for (const name of ['profileInset', 'cameraInset', 'hazardDock']) {
    const input = get<HTMLInputElement>('[name=' + name + ']')
    input.click()
    expect(input.checked).toBe(false)
    input.click()
    expect(input.checked).toBe(true)
  }
  get('[name=hdaOverlay]').click()
  expect(callbacks.onHdaOverlayVisible).toHaveBeenCalledWith(false)
  flight.stepBy(65)
  update('CHUTE')
  expect(get('#mars-camera-inset summary').textContent).toContain('降落伞')
  get('#mars-camera-inset button').click()
  expect(callbacks.onSwapCamera).toHaveBeenCalledOnce()
  flight.stepBy(185)
  update('LCAM')
  expect(get('#mars-camera-inset summary').textContent).toContain('LCAM')
  expect(radar.open).toBe(true)
  expect(get('.lunar-radar__legend').textContent).toContain('背罩禁区')
  get('#mars-hazard-dock summary').click()
  update()
  expect(radar.open).toBe(false)
  hud.handleShortcut('toggleCleanView')
  expect(hud.cameraInset.visible).toBe(false)
  expect(get('.lunar-bottom .lunar-control-rail').hidden).toBe(true)
  get('.skip-restore').click()
  expect(hud.cameraInset.visible).toBe(true)
  expect(radar.open).toBe(false)
})

it('悬停自动打开雷达，顶部结果横幅沿用月球布局，触地后保留播放与驶离操作', () => {
  const { get, flight, update, callbacks, viewport } = mount('TW1_HOVER_HDA')
  const result = get('.lunar-result.mars-result')
  Object.defineProperties(result, { offsetTop: { value: 66 }, offsetHeight: { value: 110 } })
  Object.defineProperty(get('.lunar-bottom'), 'offsetHeight', { value: 190 })
  expect(get<HTMLDetailsElement>('#mars-hazard-dock').open).toBe(true)
  expect(get('.lunar-event-arc').querySelectorAll('[data-arc-phase]')).toHaveLength(3)
  flight.stepBy(20)
  update()
  expect(get('.lunar-radar__canvas').hidden).toBe(false)
  expect(get('.lunar-radar__legend').textContent).toContain('LiDAR')
  flight.stepBy(100)
  update()
  expect(viewport.style.inset).toBe('176px 0px 190px 0px')
  hud.handleShortcut('toggleCleanView')
  expect(viewport.style.inset).toBe('')
  hud.handleShortcut('toggleCleanView')
  expect(viewport.style.inset).toBe('176px 0px 190px 0px')
  expect(result.parentElement).toBe(hud.element)
  expect(result.dataset.verdict).toBe('SAFE_TOUCHDOWN')
  expect(result.querySelectorAll('.tw2-reading')).toHaveLength(6)
  expect(result.textContent).toContain(flight.state.touchdown!.verticalSpeedMps.toFixed(2))
  expect(get<HTMLButtonElement>('.lunar-playback button').disabled).toBe(false)
  get('.mars-result .ui-button--primary').click()
  expect(callbacks.onStartRoverEgress).toHaveBeenCalledOnce()
  flight.stepBy(3)
  update('MAST')
  expect(get('.mars-result .ui-button--primary').hidden).toBe(true)
  expect(get('#mars-camera-inset summary').textContent).toContain('桅杆')
  setLocale('en')
  expect(result.textContent).toContain('Safe touchdown')
  flight.rewindTo(13)
  update()
  expect(result.hidden).toBe(true)
  expect(viewport.style.inset).toBe('')
})

it('工程面板复用参数编辑器，恢复所选剖面的默认值，应用时才重跑，卸载释放订阅', () => {
  const { get, callbacks, flight } = mount()
  get('.ui-top__drawer').click()
  get('#mars-pane-settings-tab').click()
  get('#mars-pane-settings .tw2-actions button').click()
  const dialog = get<HTMLDialogElement>('.mars-settings')
  const change = (name: string, value: string) => {
    const field = get<HTMLInputElement>('.mars-settings [name=' + name + ']')
    field.value = value
    field.dispatchEvent(new Event('change'))
  }
  change('profile', 'TW1_HOVER_HDA')
  change('windSpeedMps', '21')
  get('.mars-settings .tw2-actions button:last-child').click()
  get('.mars-settings [name=manualSitePick]').click()
  expect(flight.config.profile).toBe('TW1_FULL_EDL')
  get('.mars-settings .ui-button--primary').click()
  expect(dialog.open).toBe(false)
  expect(callbacks.onRestart).toHaveBeenCalledWith(expect.objectContaining({
    ...defaultMarsConfig({ profile: 'TW1_HOVER_HDA' }), manualSitePick: true,
  }))
  const label = get('.ui-top__return')
  const before = label.textContent
  hud.dispose()
  setLocale('en')
  expect(label.textContent).toBe(before)
  expect(document.querySelector('.mars-hud')).toBeNull()
})

it('背罩排斥区优先显示禁区标签并拒绝确认，风险地形允许挑战，撞击后可复盘 AI', () => {
  const { flight, get, update, callbacks } = mount('TW1_HOVER_HDA')
  flight.setManualSitePick(true)
  flight.stepBy(25)
  const { x, y } = flight.state.positionEnu
  flight.state.backshellExclusion = { x, y, radiusM: 2 }
  flight.setManualSitePreview(x, y)
  update()
  const confirm = get<HTMLButtonElement>('.mars-site .ui-button--primary')
  const badge = get('.mars-site .lunar-verdict')
  expect(badge.textContent).toContain('背罩坠落禁区')
  expect(confirm.disabled).toBe(true)
  expect(flight.confirmManualSite()).toBe(false)
  setLocale('en')
  expect(badge.textContent).toContain('In Backshell Exclusion Zone')
  flight.setManualSitePreview(x + 60, y)
  update()
  expect(confirm.disabled).toBe(true)
  flight.state.backshellExclusion = undefined
  const map = flight.state.hazardMap!
  const rock = map.roughnessM.indexOf(Math.max(...map.roughnessM))
  flight.setManualSitePreview(map.originX + (rock % map.width) * map.spacingM,
    map.originY + Math.floor(rock / map.width) * map.spacingM)
  update()
  expect(confirm.disabled).toBe(false)
  expect(flight.confirmManualSite()).toBe(true)
  flight.stepBy(100)
  update()
  expect(flight.outcome).not.toBe('SAFE_TOUCHDOWN')
  expect(get('.mars-duel').hidden).toBe(false)
  expect(get('.mars-duel').textContent).toContain('AI wins')
  get('.mars-result .tw2-actions button:nth-child(2)').click()
  expect(callbacks.onRetryManualSite).toHaveBeenCalledOnce()
})
