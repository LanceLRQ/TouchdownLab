// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('Toy 保留资料出处，声明和技术档案均不生成跳转链接', async () => {
  vi.stubEnv('MODE', 'toy')
  const { createDisclaimerModal, PROJECT_GITHUB_URL } = await import('./disclaimerModal')
  const { createVehicleSpecModal } = await import('./vehicleSpecModal')
  const { createAsteroidSpecModal } = await import('./asteroidSpecModal')
  const about = createDisclaimerModal()
  const dossier = createVehicleSpecModal()
  const asteroid = createAsteroidSpecModal()
  expect(PROJECT_GITHUB_URL).toBe('')
  expect(about.element.textContent).toContain('@cycsics')
  expect([...about.element.querySelectorAll('.ui-disclaimer-modal__models li:not(.ui-disclaimer-modal__sponsor)')]
    .map(item => item.textContent)).toEqual(['GPT 6.3 Astra', 'Gemini 4 Neon', 'Claude Fable', 'Claude Opus'])
  expect(about.element.textContent).toContain('Blackmore')
  expect(about.element.textContent).not.toContain('MP4')
  about.open()
  await vi.waitFor(() => expect(about.element.textContent).toContain('548 帧'))
  expect(dossier.element.querySelectorAll('.ui-vehicle-spec-modal__sources li').length).toBeGreaterThan(0)
  expect(asteroid.element.textContent).toContain('Zhuoxiao')
  for (const dialog of [about, asteroid, dossier]) expect(dialog.element.querySelector('a')).toBeNull()
  about.dispose()
  asteroid.dispose()
})

it('Toy 在声明中展开两份许可证全文，无需请求或下载 TXT', async () => {
  vi.stubEnv('MODE', 'toy')
  vi.stubGlobal('fetch', vi.fn())
  const { createDisclaimerModal } = await import('./disclaimerModal')
  const about = createDisclaimerModal()
  const licenses = about.element.querySelector('details')!
  expect(licenses).not.toBeNull()
  const summary = licenses.querySelector('summary')!
  expect(summary.textContent).toContain('第三方许可证全文')
  summary.click()
  expect(licenses.open).toBe(true)
  expect(licenses.textContent).toContain('Copyright (c) 2026 Zhuoxiao')
  expect(licenses.textContent).toContain('Copyright (c) 2019 Vasco Asturiano')
  expect(licenses.textContent?.match(/DEALINGS IN THE\s+SOFTWARE\./g)).toHaveLength(2)
  expect(licenses.textContent).not.toContain('https://')
  expect(fetch).not.toHaveBeenCalled()
  about.dispose()
})

it('Toy 仅渲染导航相机模型，不生成本地影像输入，也不访问外部影像地址', async () => {
  vi.stubEnv('MODE', 'toy')
  vi.stubEnv('VITE_HO3_MEDIA_BASE_URL', 'https://example.invalid/')
  vi.stubGlobal('fetch', vi.fn())
  const { createAsteroidCompareDock } = await import('./asteroidCompareDock')
  const { sampleRehearsalAt } = await import('@/core/asteroid/ho3Rehearsal')
  const dock = createAsteroidCompareDock('toy')
  dock.setActive(true)
  dock.update(sampleRehearsalAt(8256))
  expect(dock.element.querySelector('input[type=file]')).toBeNull()
  expect(dock.element.textContent).not.toContain('MP4')
  expect(dock.element.querySelector('canvas')).toBe(dock.canvas)
  expect(fetch).not.toHaveBeenCalled()
  dock.dispose()
})
