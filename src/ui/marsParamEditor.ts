import { defaultMarsConfig, MARS_TERRAIN_PRESETS, TIANWEN1_SPEC } from '@/core/mars/tianwen1Spec'
import type { MarsHdaStrategy, MarsSimConfig, MarsTerrainPreset } from '@/core/mars/types'
import type { BilingualText } from '@/i18n'
import { MARS_LOBBY_PROFILES, MARS_PROFILE_DETAILS } from './homeLobbyDomains'
import { el } from './localizedDom'
import './drawer.css'
import './lunarLobby.css'

const PRESETS: Record<MarsTerrainPreset, BilingualText> = {
  NOMINAL_UTOPIA: ['标称乌托邦', 'Utopia Planitia'], BOULDER_FIELD: ['碎石荒原', 'Boulder field'],
  CRATER_RIM: ['浅坑边缘', 'Crater rim'], DUNE_SLOPE: ['沙丘斜坡', 'Dune slope'],
  DUST_STORM: ['沙尘重障', 'Dust storm'], FLAT_CALIBRATION: ['平坦标定场', 'Flat calibration'],
}
const STRATEGIES: Record<MarsHdaStrategy, BilingualText> = {
  SAFETY_MARGIN: ['安全裕度优先', 'Safety margin'], MINIMUM_FUEL: ['最省燃料', 'Minimum fuel'],
  FOOTPAD_AWARE: ['四足拟合', 'Footpad-aware'], CONSERVATIVE_CENTER: ['保守居中', 'Conservative center'],
}

export function createMarsParamEditor(onChange: (patch: Partial<MarsSimConfig>) => void, mode: 'lobby' | 'drawer' = 'drawer') {
  const element = el('div', 'ui-paramEditor__body lunar-params')
  const fields = new Map<keyof MarsSimConfig, HTMLInputElement | HTMLSelectElement>()
  let config: MarsSimConfig
  function field(name: keyof MarsSimConfig, copy: BilingualText, input: HTMLInputElement | HTMLSelectElement) {
    input.name = name
    const label = el('label', input.type === 'checkbox' ? 'ui-paramEditor__toggle' : 'ui-field')
    label.append(el('span', 'ui-field__label', copy), input)
    element.append(label)
    fields.set(name, input)
  }
  function choice<K extends 'profile' | 'terrainPreset' | 'strategy'>(name: K, copy: BilingualText,
    choices: readonly MarsSimConfig[K][], label: (key: MarsSimConfig[K]) => BilingualText, apply: (key: MarsSimConfig[K]) => void) {
    const select = el('select', 'ui-field__select')
    for (const value of choices) select.append(Object.assign(el('option', '', label(value)), { value }))
    select.onchange = () => apply(select.value as MarsSimConfig[K])
    field(name, copy, select)
  }
  if (mode === 'drawer') choice('profile', ['任务剖面', 'Mission profile'], MARS_LOBBY_PROFILES, id => MARS_PROFILE_DETAILS[id].label,
    profile => onChange({ profile, initialPropellantKg: defaultMarsConfig({ profile }).initialPropellantKg }))
  choice('terrainPreset', ['地形预设', 'Terrain preset'], MARS_TERRAIN_PRESETS, id => PRESETS[id], terrainPreset => {
    if (terrainPreset === 'DUST_STORM' || config.terrainPreset === 'DUST_STORM') {
      const { windSpeedMps, dustOpacity } = defaultMarsConfig({ terrainPreset })
      onChange({ terrainPreset, windSpeedMps, dustOpacity })
    } else onChange({ terrainPreset })
  })
  if (mode === 'drawer') choice('strategy', ['避障算法', 'HDA strategy'], Object.keys(STRATEGIES) as MarsHdaStrategy[],
    id => STRATEGIES[id], strategy => onChange({ strategy }))
  for (const [name, copy, min, max, step] of [
    ['densityScale', ['大气密度缩放', 'Density scale'], .75, 1.25, .01],
    ['windSpeedMps', ['风速 (m/s)', 'Wind speed (m/s)'], 0, 28, .1],
    ['windDirDeg', ['风吹向 (°)', 'Wind toward (°)'], 0, 360, 1],
    ['dustOpacity', ['沙尘不透明度', 'Dust opacity'], .1, 1, .01],
    ['entryFpaOffsetDeg', ['进入角偏差 (°)', 'Entry angle offset (°)'], -2, 2, .01],
    ['initialPropellantKg', ['起始推进剂 (kg)', 'Initial propellant (kg)'], 0, TIANWEN1_SPEC.propellantKg, .1],
  ] as const) {
    if (mode === 'lobby' && (name === 'entryFpaOffsetDeg' || name === 'initialPropellantKg')) continue
    const input = el('input', 'ui-field__number')
    Object.assign(input, { type: 'number', min, max, step, required: true })
    input.onchange = () => {
      if (input.checkValidity()) onChange({ [name]: input.valueAsNumber })
      else input.value = String(config[name])
    }
    field(name, copy, input)
  }
  for (const [name, copy] of [
    ['manualEdlGates', ['手动 EDL 闸门', 'Manual EDL gates']],
    ['manualSitePick', ['100 m 人工选址', 'Manual site pick at 100 m']],
  ] as const) {
    const input = el('input')
    input.type = 'checkbox'
    input.onchange = () => onChange({ [name]: input.checked })
    field(name, copy, input)
  }
  return { element, update(next: MarsSimConfig) {
    config = next
    for (const [name, input] of fields) {
      if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = Boolean(next[name])
      else input.value = String(next[name])
    }
  } }
}
