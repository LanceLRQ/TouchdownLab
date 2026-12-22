// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { defaultMarsConfig, generateMarsObstacles, MarsTerrainField, type MarsObstacle } from '@/core/mars'
import { resetLocaleForTests, setLocale } from '@/i18n'
import { createMarsSimulation } from '@/sim/marsSimulation'
import { createMarsObstacleEditor } from './marsObstacleEditor'

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  resetLocaleForTests()
})

it('在乌托邦平原按东、北坐标放置玄武岩和浅坑，应用前不改变任务地形', () => {
  const config = defaultMarsConfig({ terrainPreset: 'FLAT_CALIBRATION' })
  const apply = vi.fn<(obstacles: readonly MarsObstacle[]) => void>()
  const editor = createMarsObstacleEditor(apply)
  document.body.append(editor.element)
  editor.open(config)
  const map = editor.element.querySelector('canvas')!
  vi.spyOn(map, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 300, 300))
  map.dispatchEvent(new MouseEvent('pointerdown', { clientX: 210, clientY: 120 }))
  editor.element.querySelector('select')!.value = 'CRATER'
  map.dispatchEvent(new MouseEvent('pointerdown', { clientX: 110, clientY: 170 }))
  expect(config.customObstacles).toEqual([])
  expect(apply).not.toHaveBeenCalled()
  editor.element.querySelector<HTMLButtonElement>('.ui-button--primary')!.click()
  expect(editor.element.open).toBe(false)
  const [customObstacles] = apply.mock.calls[0]
  expect(customObstacles).toMatchObject([{ kind: 'BOULDER', x: 10, y: 10 }, { kind: 'CRATER', x: -10, y: 0 }])
  const terrain = new MarsTerrainField({ ...config, customObstacles })
  expect(terrain.heightAt(10, 10)).toBeGreaterThan(0)
  expect(terrain.heightAt(-10, 0)).toBeLessThan(0)
  editor.dispose()
})

it('远离 ENU 原点的精扫靶区使用世界坐标，指针、键盘、删除和自动随机共用同一中心', () => {
  const sim = createMarsSimulation({ profile: 'TW1_HOVER_HDA', manualSitePick: true })
  sim.stepBy(30)
  const grid = { ...sim.state.hazardMap!, originX: 1320.25, originY: -440.125 }
  const center = { x: grid.originX + 25, y: grid.originY + 25 }
  const apply = vi.fn()
  const editor = createMarsObstacleEditor(apply)
  document.body.append(editor.element)
  editor.open(sim.config, undefined, grid)
  const map = editor.element.querySelector('canvas')!
  vi.spyOn(map, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 300))
  map.dispatchEvent(new MouseEvent('pointerdown', { clientX: 150, clientY: 150 }))
  map.dispatchEvent(new MouseEvent('pointerdown', { clientX: 150, clientY: 150, button: 2 }))
  map.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }))
  map.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  map.dispatchEvent(new MouseEvent('pointerdown', { clientX: 200, clientY: 100 }))
  editor.element.querySelector<HTMLButtonElement>('.ui-button--primary')!.click()
  expect(apply.mock.calls[0][0]).toMatchObject([{ x: center.x, y: center.y + .5 }, { x: center.x + 10, y: center.y + 10 }])
  editor.open(sim.config, undefined, grid)
  editor.element.querySelector<HTMLButtonElement>('.lunar-obstacle-editor__actions button')!.click()
  editor.element.querySelector<HTMLButtonElement>('.ui-button--primary')!.click()
  expect(apply.mock.calls[1][0]).toEqual(generateMarsObstacles(sim.config.seed + 1, 16, center))
  editor.dispose()
})

it('自动随机复用地形种子，支持键盘布放与删除，取消后丢弃草稿', () => {
  const config = defaultMarsConfig({ seed: 42 })
  const apply = vi.fn()
  const editor = createMarsObstacleEditor(apply)
  document.body.append(editor.element)
  editor.open(config)
  setLocale('en')
  const map = editor.element.querySelector('canvas')!
  const key = (key: string) => map.dispatchEvent(new KeyboardEvent('keydown', { key }))
  key('ArrowUp')
  key('Enter')
  expect(editor.element.textContent).toContain('1 custom')
  key('Delete')
  expect(editor.element.textContent).toContain('0 custom')
  const random = [...editor.element.querySelectorAll('button')].find(b => b.textContent === 'Auto-Randomize')!
  random.click()
  editor.dismiss()
  expect(apply).not.toHaveBeenCalled()
  editor.open(config)
  expect(editor.element.textContent).toContain('0 custom')
  random.click()
  random.click()
  editor.element.querySelector<HTMLButtonElement>('.ui-button--primary')!.click()
  expect(apply).toHaveBeenCalledWith(generateMarsObstacles(config.seed + 3, 16))
  editor.dispose()
})
