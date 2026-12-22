import { bi } from '@/i18n'
import { getToy } from './sdk'

const ALBUM_LIMIT = 5 * 1024 * 1024 // SDK 计入整个 data URL 的字符数。

function imageCanvas(source: HTMLCanvasElement, scale: number, filter: string) {
  if (scale === 1 && (!filter || filter === 'none')) return source
  const copy = document.createElement('canvas')
  copy.width = Math.max(1, Math.round(source.width * scale))
  copy.height = Math.max(1, Math.round(source.height * scale))
  const ctx = copy.getContext('2d')!
  // 天问二号导航相机的灰度、离焦在 CSS 中，直接导出 WebGL 不会包含它们。
  ctx.filter = filter
  ctx.drawImage(source, 0, 0, copy.width, copy.height)
  return copy
}

export async function saveScreenshot(viewport: HTMLElement, filename = 'TouchdownLab'): Promise<'album' | 'download'> {
  const source = viewport.querySelector<HTMLCanvasElement>(':scope > canvas')
  const toy = getToy()
  const album = toy && await toy.isSupport('saveImageToAlbum').catch(() => false)
  // 主循环已先注册下一帧，暂停仿真也会重绘。呈现前读取，不长期保留 WebGL 缓冲。
  await new Promise(requestAnimationFrame)
  if (!source || source.parentElement !== viewport || !source.width || !source.height) {
    throw new Error(bi('当前画面不可用', 'Scene unavailable'))
  }
  const frame = imageCanvas(source, 1, getComputedStyle(source).filter)
  if (toy && album) {
    let base64Data = frame.toDataURL('image/jpeg', 0.94)
    if (base64Data.length > 1_800_000) base64Data = frame.toDataURL('image/jpeg', 0.82)
    if (base64Data.length > ALBUM_LIMIT) {
      const scale = Math.sqrt(1_800_000 / base64Data.length)
      base64Data = imageCanvas(frame, scale, 'none').toDataURL('image/jpeg', 0.82)
    }
    if (base64Data === 'data:,' || base64Data.length > ALBUM_LIMIT) {
      throw new Error(bi('截图过大，请切换到流畅画质后重试', 'Image too large. Try Balanced quality.'))
    }
    await toy.saveImageToAlbum({ base64Data, hintMsg: bi('保存模拟截图到相册', 'Save a simulation screenshot to your album') })
    return 'album'
  }
  const blob = await new Promise<Blob | null>(resolve => frame.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error(bi('截图生成失败', 'Screenshot failed'))
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = filename + '.png'
  document.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(link.href)
  return 'download'
}
