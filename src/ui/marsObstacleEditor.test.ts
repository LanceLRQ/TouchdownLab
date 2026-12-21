// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { defaultMarsConfig, generateMarsObstacles, MarsTerrainField, type MarsObstacle } from '@/core/mars'
import { resetLocaleForTests, setLocale } from '@/i18n'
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
