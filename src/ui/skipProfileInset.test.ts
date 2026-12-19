// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { defaultSkipReentryConfig } from '@/core/reentry/change5Returner'
import { resetLocaleForTests, setLocale } from '@/i18n'
import { createSkipReentrySimulation } from '@/sim/skipReentrySimulation'
import { blackoutSegments, createSkipProfileInset, groundXY, profileLabels, profileWindow, profileXY } from './skipProfileInset'

afterEach(resetLocaleForTests)

it('5000 km 在 220 km 内平滑聚焦，快捷切片直入 150 km，坐标两端按高度与时间映射', () => {
  const flight = createSkipReentrySimulation(defaultSkipReentryConfig())
  const windowAt = (h: number) => profileWindow('SEPARATION_5000KM', h, flight.nominalProfile)
  const full = windowAt(220000), zoom = windowAt(150000)
  expect(full.ceilingKm).toBe(5000)
  expect(windowAt(219999).scale).toBe('focus')
  expect(windowAt(185000).ceilingKm).toBeCloseTo(2575)
  expect(zoom.ceilingKm).toBe(150)
  expect(zoom.start).toBeGreaterThan(1000)
  expect(profileXY({ t: full.start, altitudeM: 5000000 }, full)).toEqual([69, 16])
  expect(profileXY({ t: zoom.end, altitudeM: 0 }, zoom)).toEqual([424, 196])
  expect(profileWindow('ENTRY_120KM', 230000, []).ceilingKm).toBe(150)
  expect(groundXY(0, 0)).toEqual([218, 110])
  expect(groundXY(-249, 42)).toEqual(groundXY(111, 42))
})

it('用户手选保留至重置，双黑障独立，四个标牌互不重叠', () => {
  setLocale('zh')
  const sim = createSkipReentrySimulation(defaultSkipReentryConfig())
  const inset = createSkipProfileInset()
  const update = () => inset.update(sim.renderFrame(), sim.telemetry, sim.events, sim.config.startMode)
  update()
  expect(inset.element.dataset.scale).toBe('full')
  inset.element.querySelectorAll<HTMLButtonElement>('.skip-scale button')[1].click()
  sim.stepBy(4000)
  update()
  expect(inset.element.dataset.scale).toBe('full')
  inset.reset()
  update()
  expect(inset.element.dataset.scale).toBe('focus')
  expect(blackoutSegments(sim.telemetry)).toHaveLength(2)
  expect(inset.element.querySelectorAll('.skip-glow')).toHaveLength(2)
  const labels = profileLabels(sim.events, sim.telemetry)
  expect(labels.map(m => m.point.code)).toEqual(['ENTRY_INTERFACE', 'FIRST_DIP', 'SKIP_APOGEE', 'DROGUE_DEPLOY'])
  for (const mark of labels) expect(inset.element.textContent).toContain(mark.text)
  const boxes = Array.from(inset.element.querySelectorAll('.skip-plot > rect'), rect =>
    ['x', 'y', 'width', 'height'].map(k => Number(rect.getAttribute(k))))
  expect(boxes).toHaveLength(5)
  boxes.forEach(([x, y, w, h], i) => {
    for (const [a, b, c, d] of boxes.slice(i + 1)) expect(x + w <= a || a + c <= x || y + h <= b || b + d <= y).toBe(true)
  })
})

it('实时 NPC 路径、星下点、走廊、地月总览与折叠切换', () => {
  setLocale('zh')
  const sim = createSkipReentrySimulation(defaultSkipReentryConfig({ startMode: 'ENTRY_120KM' }))
  sim.stepBy(45)
  const inset = createSkipProfileInset()
  inset.update(sim.renderFrame(), sim.telemetry, sim.events, sim.config.startMode)
  const root = inset.element, tabs = root.querySelectorAll<HTMLButtonElement>('[role=tab]')
  expect(tabs[0].getAttribute('aria-selected')).toBe('true')
  expect(root.querySelector('[stroke-dasharray="6 4"]')!.getAttribute('d')!.length).toBeGreaterThan(100)
  tabs[1].click()
  expect(root.querySelector('#skip-track svg')?.textContent).toContain('四子王旗')
  root.querySelectorAll<HTMLButtonElement>('#skip-track button')[1].click()
  expect(root.textContent).toContain('弹飞上界')
  tabs[2].click()
  expect(root.querySelector('#skip-cislunar svg')?.textContent).toContain('112 h')
  expect(root.matches('details.tw2-inset.skip-profile-inset.tw2-pip[open]')).toBe(true)
  const collapse = root.querySelector('summary.tw2-pip__summary') as HTMLElement
  collapse.click()
  expect(root.open).toBe(false)
  collapse.click()
  expect(root.open).toBe(true)
  expect(tabs[2].getAttribute('aria-selected')).toBe('true')
  expect(root.querySelectorAll('.skip-summary strong')).toHaveLength(4)
})
