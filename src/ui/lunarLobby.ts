import { createSkipReentryParamEditor } from './skipReentryParamEditor'
import type { HomeLobbyOptions } from './homeLobby'
import { LUNAR_LOBBY_PROFILES, LUNAR_PROFILE_DETAILS, LUNAR_VEHICLES, lobbyVehicleOfProfile, type LunarLobbyConfig } from './homeLobbyDomains'
import { createLanderLobby } from './landerLobby'
import { bindLocale, el, refreshLocalized } from './localizedDom'
import { createLunarObstacleEditor } from './lunarObstacleEditor'
import { createLunarParamEditor } from './lunarParamEditor'

export function createLunarLobby(initial: LunarLobbyConfig, callbacks: HomeLobbyOptions['callbacks'], id: string, onBack: () => void) {
  let config = initial
  let vehicle = LUNAR_VEHICLES[lobbyVehicleOfProfile(initial.profile)]
  const lobby = createLanderLobby(id + '-lunar', callbacks, onBack)
  const { element, back, action, profiles, description, params, target, batch, setLoading } = lobby
  const profileButtons: HTMLButtonElement[] = []
  function showVehicle() {
    lobby.showVehicle(vehicle)
    profileButtons.length = 0
    for (const profile of LUNAR_LOBBY_PROFILES) {
      if (lobbyVehicleOfProfile(profile) !== vehicle.id) continue
      const button = action('lobby-profile__choice', LUNAR_PROFILE_DETAILS[profile].label, () => {
        if (profile !== config.profile) callbacks.onLunarProfileChange?.(profile)
      })
      button.dataset.profile = profile
      profileButtons.push(button)
    }
    profiles.replaceChildren(...profileButtons)
  }
  const fields = createLunarParamEditor(patch => callbacks.onLunarConfigChange?.(patch))
  const reentry = createSkipReentryParamEditor(patch => callbacks.onSkipReentryConfigChange?.(patch))
  params.append(fields.element)
  const editor = createLunarObstacleEditor(customObstacles => callbacks.onLunarConfigChange?.({ customObstacles }))
  const edit = action('ui-button', ['布放月面障碍', 'Place obstacles'], button => {
    if (!('reentry' in config)) editor.open(config, button)
  })
  edit.setAttribute('aria-haspopup', 'dialog')
  edit.setAttribute('aria-controls', editor.element.id)
  const obstacleCount = el('output')
  const obstacleRow = el('div', 'lunar-lobby__obstacles')
  obstacleRow.append(edit, obstacleCount)
  lobby.controls.append(obstacleRow)
  element.append(editor.element)

  function update(next: LunarLobbyConfig) {
    const slice = next.profile === 'CE5_SURFACE_ASCENT' || next.profile === 'CE5_ORBITAL_RENDEZVOUS'
    const returning = 'reentry' in next
    if ((slice || returning) && (!profileButtons.length || config.profile !== next.profile)) params.open = true
    obstacleRow.hidden = returning || slice
    batch.hidden = slice
    config = next
    if (!profileButtons.length || vehicle.id !== lobbyVehicleOfProfile(config.profile)) {
      vehicle = LUNAR_VEHICLES[lobbyVehicleOfProfile(config.profile)]
      showVehicle()
    }
    const details = LUNAR_PROFILE_DETAILS[next.profile]
    for (const button of profileButtons) button.setAttribute('aria-pressed', String(button.dataset.profile === next.profile))
    bindLocale(description, details.description)
    const active = returning ? reentry.element : fields.element
    if (params.lastElementChild !== active) {
      params.lastElementChild!.replaceWith(active)
      refreshLocalized(active)
    }
    if (returning) {
      target.replaceChildren(el('span', undefined, ['内蒙古 · 四子王旗', 'Siziwang · Inner Mongolia']), el('br'), '42.30°N · 111.30°E')
      reentry.update(next.reentry)
      return
    }
    target.replaceChildren(el('span', undefined, vehicle.site), el('br'), vehicle.coordinates)
    fields.update(next)
    bindLocale(obstacleCount, [`${next.customObstacles.length} 个自定义障碍`, `${next.customObstacles.length} custom obstacles`])
  }
  update(initial)
  return { element, back, update, dismiss: editor.dismiss, dispose: editor.dispose, setLoading }
}
