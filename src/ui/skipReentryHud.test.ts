// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createKeybindings } from '@/app/keybindings'
import { defaultSkipReentryConfig } from '@/core/reentry/change5Returner'
import { resetLocaleForTests, setLocale } from '@/i18n'
import { AutoWarp } from '@/sim/autoWarp'
import type { SkipReentryTrial, SkipReentryTrialResult } from '@/sim/skipReentryMonteCarlo'
import { createSkipReentrySimulation } from '@/sim/skipReentrySimulation'
import { triggerDownload } from './download'
import { createSkipReentryHud, REENTRY_SPEEDS } from './skipReentryHud'
import { createSkipReentryMonteCarloPanel } from './skipReentryMonteCarloPanel'

vi.mock('./download', () => ({ triggerDownload: vi.fn() }))
const releases: (() => void)[] = []
afterEach(() => {
  releases.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.mocked(triggerDownload).mockClear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  resetLocaleForTests()
})

function mount(startMode: 'ENTRY_120KM' | 'SEPARATION_5000KM' = 'ENTRY_120KM') {
  setLocale('zh')
  const callbacks = {
    onHome: vi.fn(), onStep: vi.fn(), onTogglePause: vi.fn(), onSpeed: vi.fn(), onDisclaimer: vi.fn(),
    autoWarp: { onToggle: vi.fn(), onConfigChange: vi.fn(), onSkipObservation: vi.fn() },
    onRewind: vi.fn(), onRestart: vi.fn(), onCameraChange: vi.fn(), onResetView: vi.fn(),
    onToggleNight: vi.fn(), onToggleQuality: vi.fn(), onTrajectoryVisible: vi.fn(),
    onMuted: vi.fn(), onVolume: vi.fn(), onMonteCarlo: vi.fn(),
    alarms: { add: vi.fn(), toggle: vi.fn(), remove: vi.fn(), restore: vi.fn() },
  }
  const hud = createSkipReentryHud(callbacks, createKeybindings())
  releases.push(hud.dispose)
  document.body.append(hud.element)
  const flight = createSkipReentrySimulation(defaultSkipReentryConfig({ startMode }))
  const warp = new AutoWarp(REENTRY_SPEEDS)
  const update = (frame = flight.renderFrame(), paused = false) => hud.update({ frame, flight, paused, fps: 59.8, rate: 1,
    alarms: [], night: false, quality: 'high', warp: warp.snapshot })
  update()
  const get = <T extends Element = HTMLElement>(selector: string) => hud.element.querySelector<T>(selector)!
  return { get, flight, update, callbacks, hud }
}

it('窄屏默认收起再入剖面，转屏保留用户选择', () => {
  const compact = Object.assign(new window.EventTarget(), { matches: true })
  vi.stubGlobal('matchMedia', (query: string) => query.includes('720px') ? compact : { matches: true })
  const rotate = () => {
    compact.matches = !compact.matches
    compact.dispatchEvent(new Event('change'))
  }
  const { get } = mount()
  const inset = get<HTMLDetailsElement>('.skip-profile-inset')
  expect(inset.open).toBe(false)
  rotate()
  expect(inset.open).toBe(true)
  rotate()
  expect(inset.open).toBe(false)
  get('[aria-controls=skip-profile-inset]').click()
  expect(inset.open).toBe(true)
  rotate()
  rotate()
  expect(inset.open).toBe(true)
  inset.querySelector('summary')!.click()
  rotate()
  expect(inset.open).toBe(false)
})

it('双黑障与链路恢复同步，倾侧角指针分别跟随实测和指令值，支持双语与五机位', () => {
  const { get, flight, update, callbacks, hud } = mount()
  expect(get('.skip-profile-inset').hidden).toBe(false)
  expect(get('.skip-profile-inset').dataset.scale).toBe('focus')
  expect(Array.from(get<HTMLSelectElement>('.tw2-speed').options, o => Number(o.value))).toEqual([.25, .5, 1, 2, 4, 8, 16, 32, 64])
  for (const mode of ['FOLLOW', 'PLASMA', 'ORBIT', 'CHUTE_CAM', 'SURFACE']) {
    get('[data-camera=' + mode + ']').click()
    expect(callbacks.onCameraChange).toHaveBeenLastCalledWith(mode)
  }
  for (const blackout of [true, false, true, false]) {
    while (flight.derived.blackout !== blackout && !flight.outcome) flight.stepBy(1)
    update()
    expect(get('.lunar-relay-chip').textContent).toBe(blackout ? '黑障静默 · 惯导自主' : '深空网直连 · 测控在线')
    expect(get('.lunar-relay-chip').dataset.blackout).toBe(String(blackout))
    expect(get('[data-bank=actual]').getAttribute('transform')).toBe('rotate(' + flight.state.bankDeg + ' 50 50)')
    expect(get('[data-bank=command]').getAttribute('transform')).toBe('rotate(' + flight.derived.bankCmdDeg + ' 50 50)')
  }
  hud.handleShortcut('toggleDecisionLog')
  expect(hud.element.querySelectorAll('.skip-decision')).toHaveLength(flight.decisions.length)
  setLocale('en')
  expect(get('.lunar-relay-chip').textContent).toBe('Direct DSN · Link online')
  expect(get('.skip-log').textContent).toContain(flight.decisions.at(-1)!.reasonEn)
})

it('终局判定、落点误差、直接对比与切回跳跃', () => {
  const { get, flight, callbacks, update, hud } = mount()
  expect(get('.skip-result').hidden).toBe(true)
  flight.stepBy(4000)
  update()
  const result = get('.skip-result')
  expect(result.hidden).toBe(false)
  expect(get('.tw2-live').dataset.paused).toBe('true')
  expect(result.querySelectorAll('.lunar-result-values .tw2-reading')).toHaveLength(4)
  expect(result.textContent).toContain('返回大厅')
  expect(result.classList.contains('lunar-result')).toBe(true)
  expect(result.textContent).toContain(flight.derived.distanceToTargetKm.toFixed(2))
  expect(result.textContent).toContain(flight.extrema.peakGLoad.toFixed(2))
  get('.skip-result .ui-button--primary').click()
  const direct = { ...flight.config, guidanceMode: 'DIRECT_BALLISTIC' as const }
  expect(callbacks.onRestart).toHaveBeenLastCalledWith(direct)
  const other = createSkipReentrySimulation(direct)
  other.stepBy(4000)
  hud.update({ flight: other, frame: other.renderFrame(), fps: 60, paused: false, rate: 1,
    alarms: [], night: false, quality: 'high', warp: new AutoWarp(REENTRY_SPEEDS).snapshot })
  expect(result.dataset.verdict).toBe('OVERLOAD_EXCEEDED')
  expect(result.textContent).toContain('切回跳跃再入')
  get('.skip-result .ui-button--primary').click()
  expect(callbacks.onRestart).toHaveBeenLastCalledWith(flight.config)
})

it('工程抽屉绘制四联图并导出全采样 JSON / CSV', () => {
  const context = { setTransform: vi.fn(), clearRect: vi.fn(), fillText: vi.fn(), fillRect: vi.fn(), save: vi.fn(),
    restore: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    stroke: vi.fn(), fill: vi.fn(), setLineDash: vi.fn() }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
  const { get, flight, update } = mount()
  flight.stepBy(4000)
  update()
  get('button[aria-controls=skip-drawer]').click()
  get('#skip-pane-guidance-tab').click()
  expect(get('#skip-pane-guidance').textContent).toContain(flight.decisions.at(-1)!.reason)
  get('#skip-pane-charts-tab').click()
  expect(get('.skip-charts').querySelectorAll('canvas')).toHaveLength(4)
  expect(context.clearRect).toHaveBeenCalledTimes(4)
  expect(context.stroke).toHaveBeenCalledTimes(7)
  const ticks = context.fillText.mock.calls.filter(([text]) => /^\d{2}:\d{2}$/.test(text))
  expect(ticks).toHaveLength(11)
  for (const axis of [ticks.slice(0, 5), ticks.slice(5, 8), ticks.slice(8)]) {
    for (let i = 1; i < axis.length; i++) expect(axis[i][1] - axis[i - 1][1]).toBeGreaterThan(45)
  }
  for (const action of get('.skip-charts').querySelectorAll('button')) action.click()
  const [json, csv] = vi.mocked(triggerDownload).mock.calls
  expect(JSON.parse(json[2]).telemetry).toHaveLength(flight.telemetry.length)
  expect(csv[2].split('\n')).toHaveLength(flight.telemetry.length + 1)
  expect(csv[2]).toContain('bankCmdDeg')
})

it('批量乱序返回、真实方向绘点、失败计数、复现原配置并终止在途 Worker', () => {
  const workers: FakeWorker[] = []
  class FakeWorker {
    constructor() { workers.push(this) }
    trial!: SkipReentryTrial
    onmessage!: (e: { data: SkipReentryTrialResult }) => void
    postMessage(trial: SkipReentryTrial) { this.trial = trial }
    terminate = vi.fn()
  }
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('navigator', { hardwareConcurrency: 4 })
  const replay = vi.fn()
  const panel = createSkipReentryMonteCarloPanel(replay)
  document.body.append(panel.element)
  releases.push(panel.dispose)
  panel.open(defaultSkipReentryConfig())
  panel.element.querySelector<HTMLButtonElement>('.ui-button--primary')!.click()
  expect(workers).toHaveLength(3)
  const trial = workers[2].trial
  workers[2].onmessage({ data: { ...trial, landing: { latDeg: 42.31, lonDeg: 111.29 }, landingErrorKm: 1.4,
    peakGLoad: 4.5, outcome: 'SAFE_TOUCHDOWN', durationS: 2000 } })
  workers[0].onmessage({ data: { ...workers[0].trial, landing: null, landingErrorKm: null,
    peakGLoad: 12, outcome: 'OVERLOAD_EXCEEDED', durationS: 1500 } })
  expect(panel.element.textContent).toContain('50.0%')
  expect(panel.element.textContent).toContain('1.40 km / 1.40 km')
  expect(panel.element.textContent).toContain('过载超限')
  const dot = panel.element.querySelector('circle[data-trial="3"]')!
  expect(Number(dot.getAttribute('cx'))).toBeLessThan(0)
  expect(Number(dot.getAttribute('cy'))).toBeLessThan(0)
  dot.dispatchEvent(new MouseEvent('click'))
  expect(replay).toHaveBeenCalledWith(trial.config)
  for (const worker of workers) expect(worker.terminate).toHaveBeenCalledOnce()
})

it('广播顶栏含六项操作，工具音量同步，未打开图表也可导出，播放轨保留全部速度', () => {
  const { hud, get, update, callbacks, flight } = mount('SEPARATION_5000KM')
  const top = get('header.ui-top.ui-topbar.lunar-top.tw2-top')
  expect(get('.ui-top__return').textContent).toContain('返回大厅')
  expect(get('.tw2-title').textContent).toBe("CHANG'E-5 · SIZIWANG")
  expect(get('.tw2-phase-count').textContent).toBe('PHASE 1/9')
  expect(get('.tw2-fps').textContent).toBe('60 FPS')
  expect(get('.tw2-live').dataset.paused).toBe('false')
  update(flight.renderFrame(), true)
  expect(get('.tw2-live').dataset.paused).toBe('true')
  expect(top.querySelectorAll('.ui-top__actions > *')).toHaveLength(6)
  expect(top.querySelector('.ui-top__actions > .lunar-sound')).toBeNull()
  const volume = get<HTMLInputElement>('.ui-top__tools .lunar-sound input')
  volume.value = '.42'
  volume.dispatchEvent(new Event('input'))
  expect(callbacks.onVolume).toHaveBeenCalledWith(.42)
  expect(get<HTMLInputElement>('.lunar-drawer .lunar-sound input').valueAsNumber).toBe(.42)
  hud.handleShortcut('toggleMute')
  expect(get('.ui-top__tools .lunar-sound button').getAttribute('aria-pressed')).toBe('true')
  for (const item of top.querySelectorAll<HTMLButtonElement>('.ui-top__export-options button')) item.click()
  expect(vi.mocked(triggerDownload).mock.calls.map(([name]) => name.split('.').at(-1))).toEqual(['json', 'csv'])
  get('[aria-label="参数说明书"]').click()
  expect(get<HTMLDialogElement>('.skip-spec').open).toBe(true)
  hud.closeTransient()
  const disclaimer = get('[aria-label="免责声明"]')
  disclaimer.click()
  expect(callbacks.onDisclaimer).toHaveBeenCalledWith(disclaimer)
  for (const item of top.querySelectorAll('.ui-top__actions > button, .ui-top__actions > details > summary')) {
    expect(item.hasAttribute('data-tooltip')).toBe(true)
  }
  const quick = get('.lunar-playback .tw2-rates__quick')
  expect(Array.from(quick.children, b => b.textContent)).toEqual(['1×', '2×', '4×', '16×', '64×'])
  get('.tw2-rates__quick button:last-child').click()
  expect(callbacks.onSpeed).toHaveBeenCalledWith(64)
  const rates = get<HTMLDetailsElement>('.tw2-rates')
  rates.open = true
  get('.tw2-rates__more button').click()
  expect(callbacks.onSpeed).toHaveBeenLastCalledWith(.25)
  expect(rates.open).toBe(false)
})

it('九节点弧随时钟旋转，未来节点可预览，历史节点确认后回退', () => {
  const { get, flight, update, callbacks } = mount('SEPARATION_5000KM')
  const arc = get('.lunar-broadcast-strip .lunar-event-arc')
  expect(arc.querySelectorAll('[data-arc-phase]')).toHaveLength(9)
  const dot = get<SVGCircleElement>('[data-arc-phase=SEPARATION]')
  const before = Number(dot.getAttribute('cx'))
  expect(dot.querySelector('title')!.textContent).toContain('预计 T+00:15')
  dot.dispatchEvent(new MouseEvent('click'))
  expect(get('.ui-arc__popover').hidden).toBe(false)
  expect(get('.ui-arc__popover-actions').hidden).toBe(true)
  get('.ui-arc__close').click()
  flight.stepBy(18)
  update()
  expect(get('.ui-arc__clock-time').textContent).toBe('T+00:18')
  expect(get('.ui-arc__clock-task').textContent).toBe('地球接近')
  expect(Number(dot.getAttribute('cx'))).toBeLessThan(before)
  expect(dot.classList.contains('ui-arc__dot--done')).toBe(true)
  dot.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  expect(get('.ui-arc__popover-actions').hidden).toBe(false)
  get('.ui-arc__confirm').click()
  expect(callbacks.onRewind).toHaveBeenCalledWith(15)
  setLocale('en')
  expect(get('.ui-arc__clock-task').textContent).toBe('Approach')
})

it('双表盘、过载分级、读数带与折叠角标随遥测变化', () => {
  const { get, hud, flight, update } = mount()
  expect(get('.lunar-instrument-block').querySelectorAll('.tw2-dial.lunar-dial')).toHaveLength(2)
  expect(get('.lunar-readouts').children).toHaveLength(4)
  const frame = flight.renderFrame()
  for (const [gLoad, severity] of [[5.5, 'normal'], [5.51, 'warning'], [8.5, 'warning'], [8.51, 'danger'], [12, 'danger']] as const) {
    update({ ...frame, gLoad, bankDeg: 44.5, bankCmdDeg: -20, heatFluxWpm2: 2550000, wallTemperatureK: 281 })
    expect(get('[data-reading=LOAD]').dataset.severity).toBe(severity)
    expect(get('[data-reading=LOAD] .tw2-dial__ring').getAttribute('stroke-dasharray')).toBe(Math.min(100, gLoad * 10) + ' 100')
  }
  expect(get('[data-reading=BANK]').textContent).toContain('44.5°S 反转')
  expect(get('[data-reading=LOAD]').textContent).toContain('2.55 MW/m²')
  expect(get('[data-reading=SHIELD] .tw2-value').textContent).toBe('281')
  const corner = get('.ui-corner-hud.tw2-corner.lunar-corner')
  expect(corner.hidden).toBe(true)
  get('[aria-label="折叠底部仪表"]').click()
  expect(get('.lunar-broadcast-strip').hidden).toBe(true)
  expect(corner.hidden).toBe(false)
  expect(corner.querySelectorAll('.tw2-reading')).toHaveLength(2)
  expect(corner.textContent).toContain('T+00:00')
  hud.handleShortcut('toggleInstruments')
  expect(corner.hidden).toBe(true)
  expect(get('.lunar-broadcast-strip').hidden).toBe(false)
})

it('左上剖面与工程抽屉共存，F/G 让位与画中画快捷键同步，支持指定时刻及按秒回退', () => {
  const { get, flight, callbacks, hud, update } = mount()
  const inset = get<HTMLDetailsElement>('.tw2-side-panels.lunar-side-panels > details.skip-profile-inset')
  const toggle = get('[aria-controls=skip-profile-inset]')
  const control = get('.ui-controlhud.lunar-flight-control')
  const guidance = get('.ui-overlay-left.lunar-guidance')
  expect(control.hidden && guidance.hidden && inset.open).toBe(true)
  hud.handleShortcut('toggleEngineering')
  expect(inset.hidden).toBe(false)
  expect(get('.lunar-drawer').hidden).toBe(false)
  get('[name=profileInset]').click()
  expect(inset.hidden).toBe(true)
  toggle.click()
  expect(inset.hidden).toBe(false)
  flight.stepBy(46)
  update()
  hud.handleShortcut('toggleGuidance')
  expect(guidance.hidden).toBe(false)
  expect(guidance.textContent).toContain(flight.decisions.at(-1)!.reason)
  expect(inset.hidden).toBe(true)
  get('.lunar-guidance .ui-readouts-left button').click()
  expect(get<HTMLDialogElement>('.skip-log').open).toBe(true)
  hud.closeTransient()
  hud.handleShortcut('toggleGuidance')
  get('.tw2-control-toggle').click()
  expect(control.hidden).toBe(false)
  expect(control.querySelectorAll('.ui-controlhud__cameras button')).toHaveLength(5)
  expect(inset.hidden).toBe(true)
  const [relative, absolute] = control.querySelectorAll('form')
  relative.querySelector('input')!.value = '3'
  relative.requestSubmit()
  expect(callbacks.onRewind).toHaveBeenLastCalledWith(43)
  absolute.querySelector('input')!.value = '00:04.5'
  absolute.requestSubmit()
  expect(callbacks.onRewind).toHaveBeenLastCalledWith(4.5)
  toggle.click()
  expect(control.hidden).toBe(true)
  expect(inset.hidden).toBe(false)
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
})
