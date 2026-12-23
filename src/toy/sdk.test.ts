// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { watchContainer, type ToySDK } from './sdk'

afterEach(() => {
  history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})

it.each([
  ['?preview=1&mobile=1&theme=dark', true],
  ['?preview=1', false],
  ['?mobile=1', false],
  ['', false],
] as const)('只有发布后台的移动预览启用安全区回退 %s', (search, preview) => {
  history.replaceState(null, '', '/toy/demo/' + search)
  const root = document.createElement('div')
  watchContainer(root, vi.fn())
  expect(root.dataset.toyHeader === 'preview').toBe(preview)
})

it('宿主首次通知和切换半屏时都用实际安全区，包括零值', async () => {
  history.replaceState(null, '', '/toy/preview/test/?preview=1&mobile=1')
  let notify: Parameters<ToySDK['onContainerChange']>[0]
  vi.stubGlobal('toy', {
    isSupport: async (key: string) => key === 'onContainerChange',
    onContainerChange(listener) { notify = listener; return () => {} },
  } satisfies Partial<ToySDK>)
  const root = document.createElement('div')
  watchContainer(root, vi.fn())
  await Promise.resolve()
  for (const [height, top, immersive] of [[844, 103, true], [429, 0, false], [844, 0, true], [844, 94, true]] as const) {
    notify!({
      deviceType: 'phone', orientation: 'portrait', immersive,
      viewport: { width: 390, height }, safeArea: { top, bottom: 18, left: 0, right: 0 },
    })
    expect(root.dataset.toyHeader).toBe(immersive && top ? 'immersive' : undefined)
    expect(root.style.getPropertyValue('--safe-top')).toBe(top + 'px')
    expect(root.style.getPropertyValue('--safe-bottom')).toBe('18px')
    expect(root.style.height).toBe(height + 'px')
  }
})

it('只支持主动读取时按转屏更新安全区，迟到的全屏结果不会覆盖半屏', async () => {
  const events = new EventTarget()
  vi.stubGlobal('addEventListener', events.addEventListener.bind(events))
  const state = {
    deviceType: 'phone', orientation: 'landscape', immersive: true,
    viewport: { width: 844, height: 390 }, safeArea: { top: 12, bottom: 18, left: 44, right: 0 },
  } as const
  const getContainerState = vi.fn<ToySDK['getContainerState']>().mockResolvedValue(state)
  vi.stubGlobal('toy', {
    isSupport: async (key: string) => key === 'getContainerState',
    getContainerState,
  } satisfies Partial<ToySDK>)
  const root = document.createElement('div')
  watchContainer(root, vi.fn())
  await vi.waitFor(() => expect(root.style.getPropertyValue('--safe-left')).toBe('44px'))
  expect(root.dataset.toyHeader).toBeUndefined()
  expect(root.style.getPropertyValue('--safe-top')).toBe('12px')
  const full = {
    ...state, orientation: 'portrait', viewport: { width: 390, height: 844 },
    safeArea: { top: 98, bottom: 34, left: 0, right: 0 },
  } as const
  getContainerState.mockResolvedValue(full)
  events.dispatchEvent(new Event('resize'))
  await vi.waitFor(() => expect(root.dataset.toyHeader).toBe('immersive'))
  expect(root.style.getPropertyValue('--safe-left')).toBe('0px')

  let finishFull!: (value: typeof full) => void
  getContainerState.mockImplementationOnce(() => new Promise(resolve => { finishFull = resolve }))
  events.dispatchEvent(new Event('resize'))
  getContainerState.mockResolvedValueOnce({
    ...full, immersive: false, viewport: { width: 390, height: 429 },
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  })
  events.dispatchEvent(new Event('resize'))
  await vi.waitFor(() => expect(root.style.height).toBe('429px'))
  finishFull(full)
  await Promise.resolve()
  expect(root.style.height).toBe('429px')
  expect(root.style.getPropertyValue('--safe-top')).toBe('0px')
  expect(root.dataset.toyHeader).toBeUndefined()
})
