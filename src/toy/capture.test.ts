// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { saveScreenshot } from './capture'

const sdk = vi.hoisted(() => ({ isSupport: vi.fn(), saveImageToAlbum: vi.fn() }))
vi.mock('./sdk', () => ({ getToy: () => sdk }))

const viewport = document.createElement('div')
const source = document.createElement('canvas')
const jpeg = 'data:image/jpeg;base64,YWJj'

beforeEach(() => {
  viewport.innerHTML = '<div><canvas></canvas></div>'
  viewport.append(source)
  document.body.append(viewport)
  sdk.isSupport.mockResolvedValue(true)
  sdk.saveImageToAlbum.mockResolvedValue({ localPath: '/album/shot.jpg' })
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => draw(0))
})

afterEach(() => {
  viewport.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

it('等待下一帧，只把主画布交给 App 相册', async () => {
  const encode = vi.spyOn(source, 'toDataURL').mockReturnValue('data:,')
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => {
    encode.mockReturnValue(jpeg)
    draw(1)
  })
  await expect(saveScreenshot(viewport)).resolves.toBe('album')
  expect(sdk.isSupport).toHaveBeenCalledWith('saveImageToAlbum')
  expect(encode).toHaveBeenCalledWith('image/jpeg', expect.any(Number))
  expect(sdk.saveImageToAlbum).toHaveBeenCalledWith(expect.objectContaining({ base64Data: jpeg }))
})

it('超出相册上限时先降低质量，再等比缩小，仍超限则拒绝发送', async () => {
  const large = jpeg + 'x'.repeat(5 * 1024 * 1024)
  const encode = vi.spyOn(source, 'toDataURL').mockReturnValue(large)
  const drawImage = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(large)
  await expect(saveScreenshot(viewport)).rejects.toThrow('截图过大')
  expect(encode.mock.calls[1][1]).toBeLessThan(encode.mock.calls[0][1]!)
  const [, , , width, height] = drawImage.mock.calls[0]
  expect(width).toBeLessThan(source.width)
  expect(width / height).toBeCloseTo(source.width / source.height, 1)
  expect(sdk.saveImageToAlbum).not.toHaveBeenCalled()
})

it('拒绝相册授权时交由界面处理，不改为触发下载', async () => {
  vi.spyOn(source, 'toDataURL').mockReturnValue(jpeg)
  const denied = { type: 'user_denied' }
  sdk.saveImageToAlbum.mockRejectedValueOnce(denied)
  await expect(saveScreenshot(viewport)).rejects.toBe(denied)
})

it('Web 下载原画幅 PNG，移除链接并释放对象 URL', async () => {
  sdk.isSupport.mockResolvedValueOnce(false)
  const blob = new Blob(['image'], { type: 'image/png' })
  vi.spyOn(source, 'toBlob').mockImplementation(done => done(blob))
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:shot'), revokeObjectURL: vi.fn() })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.isConnected).toBe(true)
    expect(this.download).toBe('Tianwen-1-Zhurong.png')
  })
  await expect(saveScreenshot(viewport, 'Tianwen-1-Zhurong')).resolves.toBe('download')
  expect(sdk.saveImageToAlbum).not.toHaveBeenCalled()
  expect(click).toHaveBeenCalledOnce()
  expect(document.querySelector('a[download]')).toBeNull()
  expect(URL.createObjectURL).toHaveBeenCalledWith(blob)
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:shot')
})

it('没有主场景时拒绝导出 HUD 小窗', async () => {
  source.remove()
  await expect(saveScreenshot(viewport)).rejects.toThrow('当前画面不可用')
})
