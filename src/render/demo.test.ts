// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import type { ActuatorState } from '@/types'
import { MISSION_MILESTONE_TIMES } from '@/core/missionMilestones'

let displayed: ActuatorState
vi.mock('./index', () => ({
  createRendererAsync: async () => ({
    setCameraMode: vi.fn(),
    setCatchMechanism: vi.fn(),
    update: (_state: unknown, _derived: unknown, actuator: ActuatorState) => { displayed = actuator },
  }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
  document.body.replaceChildren()
})

const sh = MISSION_MILESTONE_TIMES.SH_CATCH
it.each([
  { profile: '', camera: 'CATCH_SIDE', next: 'b23', start: sh.CATCH - 25 },
  { profile: '&profile=b23', camera: 'TOWER', next: null, start: sh.LANDING_BURN - 1 },
])('超重演示切换时保留手选 $camera 并从对应点火前起播', async ({ profile, camera, next, start }) => {
  document.body.innerHTML = '<div id="app"></div>'
  const location = { search: '?vehicle=SUPER_HEAVY&camera=PAD' + profile }
  vi.stubGlobal('window', { location, addEventListener: vi.fn() })
  vi.stubGlobal('requestAnimationFrame', vi.fn())
  await import('./demo')
  const buttons = [...document.querySelectorAll('button')]
  buttons.find(button => button.textContent === camera)!.click()
  buttons.find(button => button.textContent?.startsWith('查看'))!.click()
  const params = new URLSearchParams(location.search)
  expect(params.get('profile')).toBe(next)
  expect(Number(params.get('t'))).toBe(start)
  expect(params.get('camera')).toBe(camera)
})

it.each([
  [159, -1], [167, 1], [240.1, -1], [241, 0], [242.1, 0], [244.1, -1], [390, 0],
])('猎鹰演示 T+%s 翻转反向制动，滑行仅在原点喷窗口内排气', async (t, sign) => {
  document.body.innerHTML = '<div id="app"></div>'
  vi.stubGlobal('window', { location: { search: '?t=' + t }, addEventListener: vi.fn() })
  const schedule = vi.fn()
  vi.stubGlobal('requestAnimationFrame', schedule)
  await import('./demo')
  schedule.mock.calls[0]![0](0)
  expect(displayed.rcsFiring).toBe(sign !== 0)
  if (sign) expect(Math.sign(displayed.rcsTorque.z)).toBe(sign)
})
