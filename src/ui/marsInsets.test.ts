// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { TIANWEN1_SPEC, UTOPIA_LZ } from '@/core/mars/tianwen1Spec'
import { resetLocaleForTests, setLocale } from '@/i18n'
import { marsAtmosphereAt } from '@/core/mars/marsAtmosphere'
import { createMarsSimulation } from '@/sim/marsSimulation'
import { createMarsHazardDock } from './marsHazardDock'
import { createMarsInstruments } from './marsInstruments'
import { createMarsProfileInset } from './marsProfileInset'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  resetLocaleForTests()
})

function canvasMock() {
  const ctx = {
    clearRect: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn(), fillText: vi.fn(),
    setTransform: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), stroke: vi.fn(), fill: vi.fn(),
    moveTo: vi.fn(), lineTo: vi.fn(), setLineDash: vi.fn(), drawImage: vi.fn(),
    save: vi.fn(), restore: vi.fn(), clip: vi.fn(), rect: vi.fn(),
  }
  vi.stubGlobal('CanvasRenderingContext2D', class {})
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
  return ctx
}

it('双表盘、状态条和极简角标均采用实飞数据，区分伞衣充气与背罩抛离', () => {
  setLocale('zh')
  const flight = createMarsSimulation({ profile: 'TW1_CHUTE_TO_LAND' })
  const { element, corner, update } = createMarsInstruments()
  flight.stepBy(65)
  const f = flight.frame
  update(f, '伞降')
  expect(element.querySelectorAll('.ui-broadcast-instruments .tw2-dial')).toHaveLength(2)
  expect(element.querySelector('[data-reading="AIRSPEED"]')?.textContent).toContain(f.mach.toFixed(2))
  expect(element.querySelector('[data-reading="AGL"]')?.textContent).toContain(f.verticalSpeedMps.toFixed(1))
  expect(element.querySelector<HTMLProgressElement>('[data-reading="CHUTE"] progress')?.value).toBe(1)
  expect(corner.textContent).toContain('伞降')
  flight.stepBy(185)
  update(flight.frame, '粗避障')
  expect(element.querySelector('[data-reading="CHUTE"]')?.textContent).toContain('已抛')
  expect(element.querySelector<HTMLProgressElement>('[data-reading="PROP"] progress')?.value).toBe(flight.frame.propellantKg)
})

it('高度表与极简角标均显示足垫净空，触地后归零并在盘内标注垂速单位', () => {
  setLocale('zh')
  const flight = createMarsSimulation({ profile: 'TW1_HOVER_HDA' })
  const { element, corner, update } = createMarsInstruments()
  const dial = element.querySelector('[data-reading="AGL"]')!
  update({ ...flight.frame, altitudeAglM: 10, legDeployRatio: 0 }, '收拢')
  expect(dial.querySelector('text')?.textContent).toBe('9.61')
  update(flight.frame, '进近')
  expect(dial.querySelector('text')?.textContent).toBe('198.8')
  flight.stepBy(100)
  expect(flight.outcome).toBe('SAFE_TOUCHDOWN')
  update(flight.frame, '触地')
  expect(dial.querySelector('text')?.textContent).toBe('0.00')
  expect(dial.querySelector('text:last-child')?.textContent).toBe('Vz 0.0 m/s')
  expect(dial.querySelector('.tw2-dial__readout')?.textContent).toBe('高度 · m')
  expect(corner.querySelector('[data-reading="AGL"] .tw2-value')?.textContent).toBe('0.00')
  setLocale('en')
  update(flight.frame, 'Touchdown')
  expect(dial.querySelector('.tw2-dial__readout')?.textContent).toBe('ALT · m')
})

it('各剖面纵轴留足 km 标签边距，横轴不重叠，配平和开伞引线文字在轨迹上方', () => {
  setLocale('en')
  const ctx = canvasMock()
  const { update } = createMarsProfileInset()
  for (const profile of ['TW1_ORBIT_SEP', 'TW1_FULL_EDL', 'TW1_CHUTE_TO_LAND', 'TW1_HOVER_HDA'] as const) {
    ctx.fillText.mockClear()
    const flight = createMarsSimulation({ profile })
    update(flight.frame, flight.telemetry, flight.events)
    const labels = ctx.fillText.mock.calls
    const vertical = labels.filter(([value]) => / k?m$/.test(value))
    expect(vertical).toHaveLength(5)
    for (const [value, x] of vertical) expect(x - value.length * 7.2).toBeGreaterThan(5)
    const speed = labels.filter(([, , y]) => y > 200)
    expect(speed).toHaveLength(5)
    expect(speed.at(-1)![0]).toMatch(/ k?m\/s$/)
    for (const [i, [label, x]] of speed.entries()) {
      const previous = speed[i - 1]
      if (previous) expect(x - label.length * 7.2 - previous[1] - previous[0].length * 3.6).toBeGreaterThan(6)
    }
    if (profile === 'TW1_HOVER_HDA') continue
    const marks = labels.filter(([value]) => value.includes(' Ma ')).sort((a, b) => a[1] - b[1])
    expect(marks).toHaveLength(2)
    expect(marks[1][1] - marks[0][1]).toBeGreaterThan(100)
    for (const [, , y] of marks) expect(y).toBeLessThan(ctx.rect.mock.calls.at(-1)![1] - 8)
  }
})

it('末段起点和自动开伞窗口共用 AGL、空速与大气密度，开伞后用遥测替换标称位置', () => {
  setLocale('zh')
  const ctx = canvasMock()
  const { element, update } = createMarsProfileInset()
  const flight = createMarsSimulation({ profile: 'TW1_CHUTE_TO_LAND' })
  const draw = () => update(flight.frame, flight.telemetry, flight.events)
  draw()
  const dial = createMarsInstruments()
  dial.update(flight.frame, '进入')
  expect(dial.element.querySelector('[data-reading="AGL"] text')?.textContent).toBe('20.80')
  expect(element.querySelector('.skip-summary')?.textContent).toMatch(/20\.80km.*728m\/s.*3\.41.*33\.5km/)
  expect(element.querySelector('canvas')?.getAttribute('aria-label')).toContain('AGL · 空速')
  const x = (v: number) => 80 + v / 800 * 338, y = (h: number) => 194 - h / 24000 * 158
  const floor = TIANWEN1_SPEC.chute.minDeployEllipsoidM - UTOPIA_LZ.elevation
  const prediction = flight.frame.predictedProfile.at(-1)!
  expect(ctx.moveTo).toHaveBeenCalledWith(x(prediction.speedMps), y(prediction.altitudeM))
  // 取走廊第 3 个高度间隔处，薄大气的动压可进入包络，标称密度仍超限。
  const h = floor + (24000 - floor) * 3 / 32
  const vMin = TIANWEN1_SPEC.chute.minDeployMach * marsAtmosphereAt(h).speedOfSound
  expect(ctx.lineTo).not.toHaveBeenCalledWith(x(vMin), y(h))
  const thin = createMarsSimulation({ profile: 'TW1_CHUTE_TO_LAND', densityScale: .75 })
  update(thin.frame, thin.telemetry, thin.events)
  expect(ctx.lineTo).toHaveBeenCalledWith(x(vMin), y(h))
  flight.stepBy(65)
  const chute = flight.telemetry.find(s => s.phase === 'PARACHUTE_DESCENT')!
  ctx.fillText.mockClear()
  draw()
  expect(ctx.moveTo).toHaveBeenCalledWith(x(chute.airSpeedMps), y(chute.altitudeAglM))
  expect(ctx.fillText.mock.calls.flat()).toContain('开伞 Ma 1.80')
})

it('高度速度走廊绘制 NPC 与实飞轨迹，地面图区分预测和实际落点，折叠时停止绘制', () => {
  setLocale('en')
  const ctx = canvasMock()
  const flight = createMarsSimulation()
  const { element, update } = createMarsProfileInset()
  const draw = () => update(flight.frame, flight.telemetry, flight.events)
  flight.stepBy(110)
  draw()
  expect(element.matches('details.skip-profile-inset.tw2-pip[open]')).toBe(true)
  expect(ctx.setLineDash).toHaveBeenCalledWith([6, 4])
  expect(ctx.fillText.mock.calls.flat()).toEqual(expect.arrayContaining(['Trim Ma ≈2.85', 'Chute Ma ≈1.8']))
  flight.stepBy(240)
  draw()
  expect(ctx.fillText.mock.calls.flat()).toContain('Shield')
  expect(ctx.fillText.mock.calls.flat()).toContain('Leg deploy')
  const tabs = element.querySelectorAll<HTMLButtonElement>('[role=tab]')
  tabs[1].click()
  expect(tabs[1].getAttribute('aria-selected')).toBe('true')
  expect(element.querySelector('#mars-track canvas')?.getAttribute('aria-label')).toContain('Predicted')
  flight.stepBy(125)
  draw()
  expect(element.querySelector('#mars-track canvas')?.getAttribute('aria-label')).toContain('Impact')
  expect(ctx.fillText.mock.calls.flat()).toContain('Utopia')
  expect(ctx.setLineDash).toHaveBeenCalledWith([5, 3])
  flight.rewindTo(240)
  ctx.setLineDash.mockClear()
  draw()
  expect(element.querySelector('#mars-track canvas')?.getAttribute('aria-label')).not.toContain('Shield')
  expect(ctx.setLineDash).not.toHaveBeenCalledWith([5, 3])
  element.open = false
  ctx.clearRect.mockClear()
  draw()
  expect(ctx.clearRect).not.toHaveBeenCalled()
})

it('雷达等待扫描，绘制安全栅格、背罩禁区和靶标，仅允许在人工选址时点击有效栅格', () => {
  setLocale('zh')
  const ctx = canvasMock()
  const flight = createMarsSimulation({ profile: 'TW1_HOVER_HDA', manualSitePick: true })
  const pick = vi.fn()
  const { element, update } = createMarsHazardDock(pick)
  element.open = true
  update(flight.frame)
  const canvas = element.querySelector('canvas')!
  expect(canvas.hidden).toBe(true)
  flight.stepBy(25)
  const map = flight.frame.hazardMap!
  update({ ...flight.frame, backshellExclusion: { x: 50, y: 0, radiusM: 45 } })
  expect(canvas.hidden).toBe(false)
  expect(ctx.fillRect).toHaveBeenCalledTimes(map.safe.length)
  expect(ctx.setLineDash).toHaveBeenCalledWith([10, 6])
  expect(element.textContent).toContain('LiDAR')
  expect(element.textContent).toContain('背罩禁区')
  expect(element.textContent).not.toContain('图外')
  update({ ...flight.frame, backshellExclusion: { x: 239, y: 0, radiusM: 45 } })
  expect(element.textContent).toContain('图外 239 m')
  expect(ctx.arc.mock.calls.at(-1)?.[2]).toBe(18)
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 202, 202))
  canvas.dispatchEvent(new MouseEvent('click', { clientX: 11, clientY: 21 }))
  expect(pick).toHaveBeenCalledWith(map.originX, map.originY + 50)
  flight.deferManualSiteToAi()
  update(flight.frame)
  canvas.dispatchEvent(new MouseEvent('click', { clientX: 11, clientY: 21 }))
  expect(pick).toHaveBeenCalledTimes(1)
  expect(ctx.fillRect).toHaveBeenCalledTimes(map.safe.length)
  update({ ...flight.frame, hazardMap: { ...map, binocularBackup: true } })
  expect(element.textContent).toContain('双目备份')
  expect(element.textContent).not.toContain('LiDAR')
})
