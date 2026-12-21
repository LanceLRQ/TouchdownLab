import type { BilingualText } from '@/i18n'
import type { HomeLobbyOptions } from './homeLobby'
import type { HangarVehicle } from './homeLobbyDomains'
import { createCountryFlag } from './countryFlag'
import { ArrowLeft, Crosshair, Rocket, RotateCcw, createIcon } from './icons'
import { bindLocale, el } from './localizedDom'
import { attachTooltip } from './tooltip'
import './lunarLobby.css'

interface LanderVehicle extends HangarVehicle {
  specs: readonly (readonly [BilingualText, string])[]
}

export function createLanderLobby(id: string, callbacks: HomeLobbyOptions['callbacks'], onBack: () => void) {
  const element = el('aside', 'lobby-setup lunar-lobby')
  element.id = id + '-setup'
  element.setAttribute('role', 'dialog')
  const heading = el('header', 'lobby-setup__header')
  function action(className: string, copy: BilingualText, callback: (button: HTMLButtonElement) => void) {
    const button = el('button', className)
    if (copy[0]) button.append(el('span', undefined, copy))
    button.type = 'button'
    button.addEventListener('click', () => callback(button))
    return button
  }
  const back = action('lobby-back lobby-text-button ui-button--with-icon', ['返回机库', 'Back'], onBack)
  back.prepend(createIcon(ArrowLeft, { size: 16 }))
  attachTooltip(back, ['返回机库', 'Back'], { shortcut: 'Esc' })
  const identity = el('div', 'lobby-setup__heading')
  const title = el('h2', 'lobby-setup__title')
  title.id = id + '-title'
  const origin = el('div', 'lobby-vehicle__origin')
  identity.append(origin, title)
  const tools = el('div', 'lobby-setup__tools')
  const reset = action('lobby-text-button ui-button--icon-only', ['', ''], callbacks.onRestoreDefaults)
  bindLocale(reset, ['恢复默认参数', 'Restore defaults'], 'aria-label')
  reset.append(createIcon(RotateCcw, { size: 16 }))
  tools.append(reset)
  heading.append(back, identity, tools)
  element.setAttribute('aria-labelledby', title.id)

  const body = el('div', 'lobby-setup__body')
  const dossier = el('div', 'lobby-dossier')
  const thumbnail = el('img', 'lobby-dossier__thumbnail')
  const specs = el('dl', 'lobby-specs')
  const target = el('p', 'lunar-lobby__target')
  dossier.append(thumbnail, specs, target)
  const controls = el('div', 'lobby-setup__scroll lunar-lobby__controls')
  const profiles = el('div', 'lobby-profile')
  profiles.setAttribute('role', 'group')
  bindLocale(profiles, ['任务剖面', 'Mission profile'], 'aria-label')
  function showVehicle(vehicle: LanderVehicle) {
    origin.replaceChildren(createCountryFlag(vehicle.manufacturer.country), el('span', undefined, vehicle.manufacturer.name))
    bindLocale(title, vehicle.name)
    thumbnail.src = vehicle.artwork.src
    bindLocale(thumbnail, vehicle.name, 'alt')
    specs.replaceChildren()
    for (const [label, value] of vehicle.specs) {
      const row = el('div')
      row.append(el('dt', undefined, label), el('dd', undefined, value))
      specs.append(row)
    }
  }
  const description = el('p', 'lunar-lobby__profile')
  const params = el('details', 'lobby-group')
  params.append(el('summary', 'lobby-group__title', ['关键参数', 'Mission parameters']))
  controls.append(profiles, description, params)
  body.append(dossier, controls)

  const actions = el('footer', 'lobby-actions')
  const launch = action('lobby-launch ui-button--with-icon', ['启动模拟', 'Launch simulation'], callbacks.onLaunch)
  launch.prepend(createIcon(Rocket, { size: 16 }))
  const batch = action('lobby-monte-carlo ui-button--with-icon', ['蒙特卡洛打靶', 'Monte Carlo'], callbacks.onMonteCarlo)
  batch.prepend(createIcon(Crosshair, { size: 16 }))
  batch.setAttribute('aria-haspopup', 'dialog')
  actions.append(launch, batch)
  element.append(heading, body, actions)

  return {
    element, back, action, target, controls, profiles, description, params, batch, showVehicle,
    setLoading(loading: boolean) {
      launch.disabled = batch.disabled = reset.disabled = loading
      controls.toggleAttribute('inert', loading)
      batch.setAttribute('aria-busy', String(loading))
      launch.setAttribute('aria-busy', String(loading))
    },
  }
}
