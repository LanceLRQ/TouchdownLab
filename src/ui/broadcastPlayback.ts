import { bi, type BilingualText } from '@/i18n'
import type { AutoWarpSnapshot } from '@/sim/autoWarp'
import { createAutoWarpToggle, type AutoWarpCallbacks } from './autoWarpControls'
import { broadcastButton as button } from './broadcastUi'
import { ChevronDown, createIcon, Pause, Play, Square } from './icons'
import { bindLocale, el, setText } from './localizedDom'
import { attachTooltip } from './tooltip'

const PINNED_SPEEDS = [1, 2, 4, 16, 64]

export function createBroadcastPlayback(callbacks: {
  onTogglePause(): void
  onSpeed(rate: number): void
  autoWarp: AutoWarpCallbacks
}) {
  const element = el('div', 'tw2-playback tw2-actions lunar-playback')
  const play = button(['暂停', 'Pause'], callbacks.onTogglePause, Pause, true)
  play.setAttribute('aria-keyshortcuts', 'Space')
  let previousSpeeds: readonly number[] | undefined
  const speedSelect = el('select', 'tw2-speed tw2-select')
  speedSelect.dataset.speed = ''
  bindLocale(speedSelect, ['播放倍速', 'Playback speed'], 'aria-label')
  speedSelect.onchange = () => { setSpeed(Number(speedSelect.value)); speedSelect.blur() }
  const speedMenu = el('details', 'tw2-rates')
  const speedSummary = el('summary', 'ui-button')
  const speedReadout = el('span')
  bindLocale(speedSummary, ['展开播放倍速', 'Expand playback speeds'], 'aria-label')
  speedSummary.append(speedReadout, createIcon(ChevronDown, { size: 12 }))
  const moreRates = el('div', 'tw2-rates__more')
  speedMenu.append(speedSummary, moreRates)
  function setSpeed(rate: number) {
    speedMenu.open = false
    callbacks.onSpeed(rate)
  }
  const speedButtons = new Map<number, HTMLButtonElement>()
  const quickRates = el('div', 'tw2-rates__quick')
  element.append(play, quickRates, speedMenu, speedSelect)
  const autoWarp = createAutoWarpToggle(callbacks.autoWarp.onToggle)
  element.append(autoWarp.element)

  function update(availableSpeeds: readonly number[], timeScale: number, paused: boolean, finished: boolean, warp?: AutoWarpSnapshot) {
    const nextPlay = finished ? 'stop' : paused ? 'play' : 'pause'
    if (nextPlay !== play.dataset.action) {
      play.dataset.action = nextPlay
      play.replaceChildren(createIcon(finished ? Square : paused ? Play : Pause, { size: 16 }))
      const copy: BilingualText = finished ? ['已结束', 'Stopped'] : paused ? ['开始', 'Play'] : ['暂停', 'Pause']
      bindLocale(play, copy, 'aria-label')
      attachTooltip(play, copy, { shortcut: 'Space', placement: 'top' })
    }
    play.disabled = speedSelect.disabled = autoWarp.element.disabled = finished
    autoWarp.update(warp)
    if (availableSpeeds !== previousSpeeds) {
      previousSpeeds = availableSpeeds
      speedSelect.replaceChildren(...availableSpeeds.map(rate => new Option(rate + '×', String(rate))))
      speedButtons.clear()
      quickRates.replaceChildren()
      moreRates.replaceChildren()
      for (const rate of availableSpeeds) {
        const b = button([rate + '×', rate + '×'], () => setSpeed(rate))
        speedButtons.set(rate, b)
        const group = PINNED_SPEEDS.includes(rate) ? quickRates : moreRates
        group.append(b)
      }
      speedMenu.hidden = !moreRates.childElementCount
    }
    if (speedSelect.value !== String(timeScale)) speedSelect.value = String(timeScale)
    const inMore = !PINNED_SPEEDS.includes(timeScale)
    setText(speedReadout, inMore ? timeScale + '×' : bi('更多', 'More'))
    speedSummary.dataset.active = String(inMore)
    for (const [rate, b] of speedButtons) {
      if (b.disabled !== finished) b.disabled = finished
      const pressed = String(rate === timeScale)
      if (b.getAttribute('aria-pressed') !== pressed) b.setAttribute('aria-pressed', pressed)
    }
  }
  return { element, update, speedMenu, setSpeed }
}
