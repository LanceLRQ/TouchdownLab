import type { MarsSimConfig } from '@/core/mars/types'
import type { HomeLobbyOptions } from './homeLobby'
import { MARS_LOBBY_PROFILES, MARS_PROFILE_DETAILS, MARS_VEHICLE as vehicle } from './homeLobbyDomains'
import { createLanderLobby } from './landerLobby'
import { bindLocale, el } from './localizedDom'
import { createMarsParamEditor } from './marsParamEditor'

export function createMarsLobby(initial: MarsSimConfig, callbacks: HomeLobbyOptions['callbacks'], id: string, onBack: () => void) {
  const lobby = createLanderLobby(id + '-mars', callbacks, onBack)
  const { element, back, setLoading } = lobby
  element.classList.add('mars-lobby')
  lobby.showVehicle(vehicle)
  lobby.target.append(el('span', undefined, vehicle.site), el('br'), vehicle.coordinates)
  const buttons = MARS_LOBBY_PROFILES.map(profile => {
    const button = lobby.action('lobby-profile__choice', MARS_PROFILE_DETAILS[profile].label, () => {
      if (button.getAttribute('aria-pressed') !== 'true') callbacks.onMarsProfileChange?.(profile)
    })
    button.dataset.profile = profile
    lobby.profiles.append(button)
    return button
  })
  const fields = createMarsParamEditor(patch => callbacks.onMarsConfigChange?.(patch), 'lobby')
  lobby.params.open = true
  lobby.params.append(fields.element)

  function update(config: MarsSimConfig) {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.profile === config.profile))
    bindLocale(lobby.description, MARS_PROFILE_DETAILS[config.profile].description)
    fields.update(config)
  }
  update(initial)
  return { element, back, update, setLoading }
}
