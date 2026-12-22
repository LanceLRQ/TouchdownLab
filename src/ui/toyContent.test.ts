// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('Toy 保留出处和包内许可，声明及技术档案不包含站外跳转', async () => {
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
  expect([...about.element.querySelectorAll('a')].map(a => a.getAttribute('href'))).toEqual(['./THIRD-PARTY-LICENSES.txt'])
  expect(dossier.element.querySelectorAll('.ui-vehicle-spec-modal__sources li').length).toBeGreaterThan(0)
  expect(asteroid.element.textContent).toContain('Zhuoxiao')
  for (const dialog of [asteroid, dossier]) expect(dialog.element.querySelector('a')).toBeNull()
  about.dispose()
  asteroid.dispose()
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
