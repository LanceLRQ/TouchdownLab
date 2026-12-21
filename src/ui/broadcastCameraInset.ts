import { broadcastButton as button } from './broadcastUi'
import { ChevronDown, createIcon, Maximize2 } from './icons'
import { bindLocale, el } from './localizedDom'

export function createBroadcastCameraInset(onSwap: () => void) {
  const element = el('details', 'tw2-pip lunar-camera-inset')
  const summary = el('summary', 'tw2-pip__summary')
  summary.append(el('span', undefined, ['画中画相机', 'PiP camera']), createIcon(ChevronDown, { size: 13 }))
  const modes = el('div', 'lunar-camera-inset__modes')
  modes.setAttribute('role', 'group')
  bindLocale(modes, ['相机模式', 'Camera mode'], 'aria-label')
  const swap = button(['与主画面互换', 'Swap with main view'], onSwap, Maximize2, true)
  modes.append(swap)
  const canvas = el('canvas')
  canvas.width = 288
  canvas.height = 180
  const overlay = el('canvas', 'lunar-optical-overlay')
  overlay.width = canvas.width
  overlay.height = canvas.height
  overlay.hidden = true
  const image = el('div', 'lunar-camera-inset__image')
  image.append(canvas, overlay)
  const caption = el('span', 'lunar-camera-inset__caption')
  element.append(summary, modes, image, caption)

  let intersecting = typeof IntersectionObserver === 'undefined'
  const observer = intersecting ? undefined : new IntersectionObserver(([entry]) => { intersecting = entry.isIntersecting })
  observer?.observe(canvas)
  return {
    element, modes, canvas, overlay, caption, summary, swap,
    get visible() { return element.open && !element.hidden && intersecting },
    dispose() { observer?.disconnect() },
  }
}
