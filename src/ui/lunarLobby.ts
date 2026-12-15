import { lunarVehicleOfProfile } from '@/core/lunar/lunarVehicles'
import { LUNAR_PROFILES, type LunarSimConfig } from '@/core/lunar/types'
import type { BilingualText } from '@/i18n'
import type { HomeLobbyOptions } from './homeLobby'
import { createCountryFlag } from './countryFlag'
import { LUNAR_PROFILE_DETAILS, LUNAR_VEHICLES } from './homeLobbyDomains'
import { ArrowLeft, Crosshair, Rocket, RotateCcw, createIcon } from './icons'
import { bindLocale, el } from './localizedDom'
import { createLunarObstacleEditor } from './lunarObstacleEditor'
import { createLunarParamEditor } from './lunarParamEditor'
import { attachTooltip } from './tooltip'
import './lunarLobby.css'

export function createLunarLobby(initial: LunarSimConfig, callbacks: HomeLobbyOptions['callbacks'], id: string, onBack: () => void) {
  let config = initial
  let vehicle = LUNAR_VEHICLES[lunarVehicleOfProfile(initial.profile)]
  const element = el('aside', 'lobby-setup lunar-lobby')
  element.id = id + '-lunar-setup'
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
  const title = el('h2', 'lobby-setup__title', vehicle.name)
  title.id = id + '-lunar-title'
  const origin = el('div', 'lobby-vehicle__origin')
  origin.append(createCountryFlag(vehicle.manufacturer.country), el('span', undefined, vehicle.manufacturer.name))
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
  const profileButtons: HTMLButtonElement[] = []
  function showVehicle() {
    bindLocale(title, vehicle.name)
    thumbnail.src = vehicle.artwork.src
    bindLocale(thumbnail, vehicle.name, 'alt')
    specs.replaceChildren()
    for (const [label, value] of vehicle.specs) {
      const row = el('div')
      row.append(el('dt', undefined, label), el('dd', undefined, value))
      specs.append(row)
    }
    target.replaceChildren(el('span', undefined, vehicle.site), el('br'), vehicle.coordinates)
    profileButtons.length = 0
    for (const profile of LUNAR_PROFILES) {
      if (lunarVehicleOfProfile(profile) !== vehicle.id) continue
      const button = action('lobby-profile__choice', LUNAR_PROFILE_DETAILS[profile].label, () => {
        if (profile !== config.profile) callbacks.onLunarProfileChange?.(profile)
      })
      button.dataset.profile = profile
      profileButtons.push(button)
    }
    profiles.replaceChildren(...profileButtons)
  }
  const description = el('p', 'lunar-lobby__profile')
  controls.append(profiles, description)
  const params = el('details', 'lobby-group')
  const fields = createLunarParamEditor(patch => callbacks.onLunarConfigChange?.(patch))
  params.append(el('summary', 'lobby-group__title', ['关键参数', 'Mission parameters']), fields.element)
  const editor = createLunarObstacleEditor(customObstacles => callbacks.onLunarConfigChange?.({ customObstacles }))
  const edit = action('ui-button', ['布放月面障碍', 'Place obstacles'], button => editor.open(config, button))
  edit.setAttribute('aria-haspopup', 'dialog')
  edit.setAttribute('aria-controls', editor.element.id)
  const obstacleCount = el('output')
  const obstacleRow = el('div', 'lunar-lobby__obstacles')
  obstacleRow.append(edit, obstacleCount)
  controls.append(params, obstacleRow)
  body.append(dossier, controls)

  const actions = el('footer', 'lobby-actions')
  const launch = action('lobby-launch ui-button--with-icon', ['启动模拟', 'Launch simulation'], callbacks.onLaunch)
  launch.prepend(createIcon(Rocket, { size: 16 }))
  const batch = action('lobby-monte-carlo ui-button--with-icon', ['蒙特卡洛打靶', 'Monte Carlo'], callbacks.onMonteCarlo)
  batch.prepend(createIcon(Crosshair, { size: 16 }))
  batch.setAttribute('aria-haspopup', 'dialog')
  actions.append(launch, batch)
  element.append(heading, body, actions, editor.element)

  function update(next: LunarSimConfig) {
    const slice = next.profile === 'CE5_SURFACE_ASCENT' || next.profile === 'CE5_ORBITAL_RENDEZVOUS'
    if (slice && (!profileButtons.length || config.profile !== next.profile)) params.open = true
    obstacleRow.hidden = batch.hidden = slice
    config = next
    if (!profileButtons.length || vehicle.id !== lunarVehicleOfProfile(config.profile)) {
      vehicle = LUNAR_VEHICLES[lunarVehicleOfProfile(config.profile)]
      showVehicle()
    }
    const details = LUNAR_PROFILE_DETAILS[next.profile]
    for (const button of profileButtons) button.setAttribute('aria-pressed', String(button.dataset.profile === next.profile))
    bindLocale(description, details.description)
    fields.update(next)
    bindLocale(obstacleCount, [`${next.customObstacles.length} 个自定义障碍`, `${next.customObstacles.length} custom obstacles`])
  }
  update(initial)
  return {
    element, back, update, dismiss: editor.dismiss, dispose: editor.dispose,
    setLoading(loading: boolean) {
      launch.disabled = batch.disabled = reset.disabled = loading
      controls.toggleAttribute('inert', loading)
      batch.setAttribute('aria-busy', String(loading))
      launch.setAttribute('aria-busy', String(loading))
    },
  }
}
