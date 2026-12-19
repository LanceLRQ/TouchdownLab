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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  resetLocaleForTests()
})

function mount() {
  setLocale('zh')
  const callbacks = {
    onHome: vi.fn(), onStep: vi.fn(), onTogglePause: vi.fn(), onSpeed: vi.fn(), onAutoWarp: vi.fn(),
    onRewind: vi.fn(), onRestart: vi.fn(), onCameraChange: vi.fn(), onResetView: vi.fn(),
    onToggleNight: vi.fn(), onToggleQuality: vi.fn(), onTrajectoryVisible: vi.fn(),
    onMuted: vi.fn(), onVolume: vi.fn(), onMonteCarlo: vi.fn(),
    alarms: { add: vi.fn(), toggle: vi.fn(), remove: vi.fn(), restore: vi.fn() },
  }
  const hud = createSkipReentryHud(callbacks, createKeybindings())
  releases.push(hud.dispose)
  document.body.append(hud.element)
  const flight = createSkipReentrySimulation(defaultSkipReentryConfig({ startMode: 'ENTRY_120KM' }))
  const warp = new AutoWarp(REENTRY_SPEEDS)
  const update = () => hud.update({ frame: flight.renderFrame(), flight, paused: false, rate: 1,
    alarms: [], night: false, quality: 'high', warp: warp.snapshot })
  update()
  const get = <T extends Element = HTMLElement>(selector: string) => hud.element.querySelector<T>(selector)!
  return { get, flight, update, callbacks, hud }
}

it('双黑障与链路恢复同步，倾侧角指针分别跟随实测和指令值，支持双语与五机位', () => {
  const { get, flight, update, callbacks, hud } = mount()
  expect(get('.skip-inset').hidden).toBe(false)
  expect(get('.skip-inset').dataset.scale).toBe('focus')
  expect(Array.from(get<HTMLSelectElement>('.skip-rate').options, o => Number(o.value))).toEqual([.25, .5, 1, 2, 4, 8, 16, 32, 64])
  for (const mode of ['FOLLOW', 'PLASMA', 'ORBIT', 'CHUTE_CAM', 'SURFACE']) {
    get('[data-camera=' + mode + ']').click()
    expect(callbacks.onCameraChange).toHaveBeenLastCalledWith(mode)
  }
  for (const blackout of [true, false, true, false]) {
    while (flight.derived.blackout !== blackout && !flight.outcome) flight.stepBy(1)
    update()
    expect(get('.skip-link').textContent).toBe(blackout ? '黑障静默 · 惯导自主' : '测控在线')
    expect(get('[data-bank=actual]').getAttribute('transform')).toBe('rotate(' + flight.state.bankDeg + ')')
    expect(get('[data-bank=command]').getAttribute('transform')).toBe('rotate(' + flight.derived.bankCmdDeg + ')')
  }
  hud.handleShortcut('toggleDecisionLog')
  expect(hud.element.querySelectorAll('.skip-decision')).toHaveLength(flight.decisions.length)
  setLocale('en')
  expect(get('.skip-link').textContent).toBe('Link online')
  expect(get('.skip-log').textContent).toContain(flight.decisions.at(-1)!.reasonEn)
})

it('终局判定、落点误差、直接对比与切回跳跃', () => {
  const { get, flight, callbacks, update, hud } = mount()
  expect(get('.skip-result').hidden).toBe(true)
  flight.stepBy(4000)
  update()
  const result = get('.skip-result')
  expect(result.hidden).toBe(false)
  expect(result.classList.contains('lunar-result')).toBe(true)
  expect(result.textContent).toContain(flight.derived.distanceToTargetKm.toFixed(2))
  expect(result.textContent).toContain(flight.extrema.peakGLoad.toFixed(2))
  get('.skip-result .ui-button--primary').click()
  const direct = { ...flight.config, guidanceMode: 'DIRECT_BALLISTIC' as const }
  expect(callbacks.onRestart).toHaveBeenLastCalledWith(direct)
  const other = createSkipReentrySimulation(direct)
  other.stepBy(4000)
  hud.update({ flight: other, frame: other.renderFrame(), paused: false, rate: 1,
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
