// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { defaultMarsConfig } from '@/core/mars/tianwen1Spec'
import { resetLocaleForTests, setLocale } from '@/i18n'
import { runMarsMonteCarlo } from '@/sim/marsMonteCarlo'
import { createMarsSimulation } from '@/sim/marsSimulation'
import { triggerDownload } from './download'
import { refreshLocalized } from './localizedDom'
import { createMarsCharts, createMarsExportButtons } from './marsCharts'
import { createMarsMonteCarloPanel } from './marsMonteCarloPanel'
import { createMarsParamEditor } from './marsParamEditor'
import { createMarsSpecModal } from './marsSpecModal'

vi.mock('./download', () => ({ triggerDownload: vi.fn() }))

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  resetLocaleForTests()
})

it('任务整备与工程参数使用相同的沙尘、风场和手动开关，拒绝越界输入', () => {
  for (const mode of ['drawer', 'lobby'] as const) {
    let draft = defaultMarsConfig()
    const editor = createMarsParamEditor(patch => { draft = { ...draft, ...patch }; editor.update(draft) }, mode)
    document.body.append(editor.element)
    editor.update(draft)
    const input = (name: string) => editor.element.querySelector<HTMLInputElement>(`[name="${name}"]`)!
    function change(name: string, value: string) {
      input(name).value = value
      input(name).dispatchEvent(new Event('change'))
    }
    expect(input('terrainPreset').children).toHaveLength(6)
    change('terrainPreset', 'DUST_STORM')
    expect(draft).toMatchObject({ windSpeedMps: 20, dustOpacity: 1 })
    change('densityScale', '1.26')
    expect(input('densityScale').value).toBe('1')
    change('windSpeedMps', '27.5')
    input('manualSitePick').click()
    input('manualEdlGates').click()
    expect(draft).toMatchObject({ windSpeedMps: 27.5, manualSitePick: true, manualEdlGates: true })
    change('terrainPreset', 'NOMINAL_UTOPIA')
    expect(draft).toMatchObject({ windSpeedMps: 5, dustOpacity: .25 })
    if (mode === 'lobby') expect(input('profile')).toBeNull()
    else {
      expect(input('profile').children).toHaveLength(4)
      expect(input('strategy').children).toHaveLength(4)
      change('profile', 'TW1_HOVER_HDA')
      expect(draft.initialPropellantKg).toBe(defaultMarsConfig({ profile: 'TW1_HOVER_HDA' }).initialPropellantKg)
      change('strategy', 'MINIMUM_FUEL')
      change('initialPropellantKg', '201.5')
      expect(draft).toMatchObject({ strategy: 'MINIMUM_FUEL', initialPropellantKg: 201.5 })
    }
  }
})

it('六张飞行曲线使用同一绘图比例，导出包含事件和分量化的 ENU 向量', () => {
  const flight = createMarsSimulation({ profile: 'TW1_HOVER_HDA' })
  flight.stepBy(22)
  const ctx = {
    setTransform: vi.fn(), clearRect: vi.fn(), beginPath: vi.fn(), stroke: vi.fn(),
    fillRect: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), fillText: vi.fn(),
  }
  vi.stubGlobal('CanvasRenderingContext2D', Object)
  vi.stubGlobal('devicePixelRatio', 2)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
  const charts = createMarsCharts()
  charts.update(flight.telemetry)
  charts.update(flight.telemetry)
  expect(ctx.setTransform).toHaveBeenCalledTimes(6)
  expect(ctx.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0)
  ctx.fillText.mockClear()
  const sample = flight.telemetry[0]
  charts.update([{ ...sample, heatFluxWpm2: .001 }, { ...sample, t: 1, heatFluxWpm2: 9.9 }], true)
  const heatTicks = ctx.fillText.mock.calls.filter(([label]) => label === '0.00')
  expect(heatTicks).toHaveLength(5)
  for (const [, x] of heatTicks) expect(x).toBeGreaterThanOrEqual(42)
  const exports = createMarsExportButtons(() => flight)
  for (const button of exports.querySelectorAll('button')) button.click()
  const [[, , json], [, , samples], [, , events]] = vi.mocked(triggerDownload).mock.calls
  expect(JSON.parse(json).events).toEqual(flight.events)
  expect(events).toContain('HOVER_DECISION')
  expect(samples).toContain('leg_deploy_ratio,navigation_mode,plasma_active,entry_rcs_used_kg')
  expect(samples).toContain(',1,RADAR_INS,false,0')
  for (const [csv, count] of [[samples, flight.telemetry.length], [events, flight.events.length]] as const) {
    expect(csv).not.toContain('[object Object]')
    const lines = csv.split('\r\n')
    expect(lines).toHaveLength(count + 1)
    expect(new Set(lines.map(row => row.split(',').length)).size).toBe(1)
  }
})

it('天问与祝融参数说明书保留三类可信度标签并同步中英文', () => {
  const dialog = createMarsSpecModal()
  expect(dialog.body.textContent).toContain('祝融号')
  expect(dialog.body.textContent).toContain('1500–5000 / 7500 N')
  expect(dialog.body.textContent).toContain('Ma 1.4–1.8 · q ≤ 480 Pa')
  expect(dialog.body.textContent).toContain('4 / 8.10 km')
  expect(dialog.body.textContent).toContain('展腿耗时4 s[估算]')
  for (const tag of ['[官方]', '[论文]', '[估算]']) expect(dialog.body.textContent).toContain(tag)
  setLocale('en')
  refreshLocalized(dialog.element)
  expect(dialog.body.textContent).toContain('Zhurong')
  expect(dialog.body.textContent).toContain('[Official]')
  dialog.dispose()
})

it('后台打靶绘制真实落点和批次统计，单击散布点原样复飞，关闭与销毁会终止计算', () => {
  class BatchWorker {
    postMessage = vi.fn()
    terminate = vi.fn()
    onmessage!: (event: { data: ReturnType<typeof runMarsMonteCarlo> }) => void
    constructor() { workers.push(this) }
  }
  const workers: BatchWorker[] = []
  vi.stubGlobal('Worker', BatchWorker)
  const replay = vi.fn()
  const panel = createMarsMonteCarloPanel(replay)
  document.body.append(panel.element)
  const config = defaultMarsConfig({ profile: 'TW1_HOVER_HDA', seed: 42, manualSitePick: true })
  const launch = () => {
    panel.open(config)
    panel.element.querySelector<HTMLButtonElement>('.ui-button--primary')!.click()
    return workers.at(-1)!
  }
  const worker = launch()
  const request = worker.postMessage.mock.calls[0][0]
  expect(request).toMatchObject({ baseConfig: config, seed: 42 })
  const batch = runMarsMonteCarlo({ ...request, count: 2 })
  worker.onmessage({ data: batch })
  expect(worker.terminate).toHaveBeenCalledOnce()
  expect(panel.element.textContent).toContain('100.0%')
  expect(panel.element.textContent).toContain(batch.summary.cep50M!.toFixed(1))
  setLocale('en')
  expect(panel.element.textContent).toContain('Safe touchdown')
  panel.element.querySelector('circle[data-trial="2"]')!.dispatchEvent(new MouseEvent('click'))
  expect(replay).toHaveBeenCalledWith(batch.runs[1].config)
  expect(panel.element.open).toBe(false)
  const second = launch()
  panel.dismiss()
  expect(second.terminate).toHaveBeenCalledOnce()
  const last = launch()
  panel.dispose()
  expect(last.terminate).toHaveBeenCalledOnce()
  expect(panel.element.isConnected).toBe(false)
})
