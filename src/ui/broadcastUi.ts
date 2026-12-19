import { formatClock } from '@/core/missionClock'
import type { BilingualText } from '@/i18n'
import { createIcon } from './icons'
import { bindLocale, el } from './localizedDom'

export function clockText(t: number) {
  const clock = formatClock(t)
  return 'T+' + (t < 3600 ? clock.slice(3) : clock)
}

export function numberText(value: number, digits: number) {
  if (!Number.isFinite(value)) return '—'
  const normalized = Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value
  return normalized.toFixed(digits)
}

export function broadcastButton(label: BilingualText, action: () => void,
  icon?: Parameters<typeof createIcon>[0], iconOnly = false) {
  const button = el('button', 'ui-button')
  button.type = 'button'
  if (icon) {
    button.classList.add(iconOnly ? 'ui-button--icon-only' : 'ui-button--with-icon')
    button.append(createIcon(icon, { size: 16 }))
  }
  if (iconOnly) {
    bindLocale(button, label, 'aria-label')
    bindLocale(button, label, 'title')
  } else button.append(el('span', undefined, label))
  button.addEventListener('click', action)
  return button
}

export function reading(parent: HTMLElement, label: BilingualText, unit: string, code?: string) {
  const cell = el('div', 'tw2-reading')
  if (code) cell.dataset.reading = code
  const caption = el('div', 'tw2-caption')
  if (code) caption.append(el('span', 'tw2-code', code))
  caption.append(el('span', undefined, label))
  const value = el('div', 'tw2-value', '—')
  cell.append(caption, value, el('div', 'tw2-unit', unit))
  parent.append(cell)
  return { cell, value }
}

export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value))
  return node
}

export function createDial(label: BilingualText) {
  const element = el('div', 'tw2-dial lunar-dial')
  const face = svg('svg', { viewBox: '0 0 100 100', role: 'img' })
  bindLocale(face, label, 'aria-label')
  face.append(svg('circle', { class: 'tw2-dial__face', cx: 50, cy: 50, r: 45 }))
  for (let i = 0; i < 48; i++) {
    face.append(svg('line', { class: 'tw2-dial__tick', x1: 50, y1: 8, x2: 50, y2: i % 4 ? 11 : 14,
      transform: `rotate(${i * 7.5} 50 50)` }))
  }
  const ring = svg('circle', { class: 'tw2-dial__ring', cx: 50, cy: 50, r: 45, pathLength: 100,
    transform: 'rotate(-90 50 50)' })
  face.append(ring)
  const readout = el('div', 'tw2-dial__readout')
  element.append(face, readout)
  return { element, face, readout, ring }
}

export function canvasSurface(canvas: HTMLCanvasElement, fallbackHeight: number) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const width = canvas.clientWidth || 300
  const height = canvas.clientHeight || fallbackHeight
  const ratio = window.devicePixelRatio || 1
  const w = Math.round(width * ratio), h = Math.round(height * ratio)
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, width, height)
  return { ctx, width, height }
}
