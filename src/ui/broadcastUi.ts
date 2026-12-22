import { formatClock } from '@/core/missionClock'
import type { BilingualText } from '@/i18n'
import { toyStore } from '@/toy/session'
import { createIcon, Volume2, VolumeX } from './icons'
import { attachTooltip } from './tooltip'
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

// 结算时让主画面和分屏都落在卡片与底栏之间，沿用主程序的视口尺寸监听。
export function createResultViewportFit(viewport: HTMLElement | undefined, element: HTMLElement, result: HTMLElement,
  drawer: HTMLElement, footer: HTMLElement, compact?: MediaQueryList) {
  return () => {
    if (!viewport) return
    const visible = !element.hidden && !result.hidden && result.offsetHeight && !(compact?.matches && !drawer.hidden)
    viewport.style.inset = visible
      ? `${result.offsetTop + result.offsetHeight}px ${drawer.offsetWidth}px ${footer.offsetHeight}px 0px` : ''
  }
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

interface SoundCallbacks { onMuted(muted: boolean): void; onVolume(volume: number): void }

export function connectBroadcastAudio(callbacks: SoundCallbacks) {
  const store = import.meta.env.MODE === 'toy' ? toyStore : undefined
  const prefs = store?.prefs
  if (prefs?.muted !== undefined) callbacks.onMuted(prefs.muted)
  if (prefs?.volume !== undefined) callbacks.onVolume(prefs.volume)
  return {
    muted: prefs?.muted ?? false,
    volume: prefs?.volume ?? .7,
    onMuted(muted: boolean) { callbacks.onMuted(muted); store?.savePrefs({ muted }) },
    onVolume(volume: number) { callbacks.onVolume(volume); store?.savePrefs({ volume }) },
  }
}

export function createBroadcastSounds(callbacks: SoundCallbacks) {
  const audio = connectBroadcastAudio(callbacks)
  let muted = audio.muted
  const sounds = [0, 1].map(() => {
    const group = el('div', 'lunar-sound')
    const mute = broadcastButton(['静音', 'Mute'], () => {
      muted = !muted
      for (const sound of sounds) {
        sound.mute.setAttribute('aria-pressed', String(muted))
        sound.mute.replaceChildren(createIcon(muted ? VolumeX : Volume2))
      }
      audio.onMuted(muted)
    }, muted ? VolumeX : Volume2, true)
    mute.setAttribute('aria-pressed', String(muted))
    attachTooltip(mute, ['静音', 'Mute'], { shortcut: 'M' })
    const volume = el('input')
    Object.assign(volume, { type: 'range', min: 0, max: 1, step: .01, value: audio.volume })
    bindLocale(volume, ['音量', 'Volume'], 'aria-label')
    volume.oninput = () => {
      for (const sound of sounds) sound.volume.value = volume.value
      audio.onVolume(volume.valueAsNumber)
    }
    group.append(mute, volume)
    return { group, mute, volume }
  })
  return sounds
}

export function createBroadcastTabs(labels: readonly BilingualText[], panels: HTMLElement[], select: (index: number) => void) {
  const bar = el('div', 'skip-tabs')
  bar.setAttribute('role', 'tablist')
  const tabs = labels.map((label, i) => {
    const tab = broadcastButton(label, () => {
      tabs.forEach((item, j) => {
        item.tabIndex = i === j ? 0 : -1
        item.setAttribute('aria-selected', String(i === j))
        panels[j].hidden = i !== j
      })
      select(i)
    })
    tab.id = panels[i].id + '-tab'
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-controls', panels[i].id)
    panels[i].setAttribute('role', 'tabpanel')
    panels[i].setAttribute('aria-labelledby', tab.id)
    tab.tabIndex = i === 0 ? 0 : -1
    tab.setAttribute('aria-selected', String(i === 0))
    panels[i].hidden = i !== 0
    tab.onkeydown = event => {
      const index = ['ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(event.key)
      if (index < 0) return
      event.preventDefault()
      event.stopPropagation()
      const next = tabs[[(i + tabs.length - 1) % tabs.length, (i + 1) % tabs.length, 0, tabs.length - 1][index]]
      next.focus()
      next.click()
    }
    bar.append(tab)
    return tab
  })
  return bar
}
