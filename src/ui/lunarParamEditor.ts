import { LUNAR_HDA_STRATEGIES, LUNAR_TERRAIN_PRESETS, type LunarSimConfig } from '@/core/lunar/types'
import type { BilingualText } from '@/i18n'
import { LUNAR_PROFILE_DETAILS } from './homeLobbyDomains'
import { LUNAR_ASCENT_LABELS, LUNAR_PRESET_LABELS, LUNAR_STRATEGY_LABELS } from './lunarLabels'
import { bindLocale, el, refreshLocalized } from './localizedDom'
import { MANUAL_SITE_LABEL } from './lunarUi'
import './drawer.css'

export function createLunarParamEditor(onChange: (patch: Partial<LunarSimConfig>) => void) {
  const controls = el('div', 'ui-paramEditor__body lunar-params')
  let config: LunarSimConfig
  function field<T extends HTMLElement>(copy: BilingualText, control: T): T {
    const row = el('div', 'ui-field')
    const label = el('label')
    label.append(el('span', 'ui-field__label', copy), control)
    row.append(label)
    controls.append(row)
    return control
  }
  function select<T extends string>(name: string, label: BilingualText, keys: readonly T[], copies: Record<T, BilingualText>, onChange: (key: T) => void) {
    const input = field(label, el('select', 'ui-field__select'))
    input.name = name
    for (const value of keys) {
      const option = el('option', undefined, copies[value])
      option.value = value
      input.append(option)
    }
    input.addEventListener('change', () => onChange(input.value as T))
    return input
  }
  function numeric(name: keyof Pick<LunarSimConfig, 'seed' | 'initialPropellantKg' | 'lidarNoiseSigmaM' | 'padTiltDeg' | 'ascentThrustBiasPct' | 'rendezvousLateralOffsetM' | 'rendezvousAttitudeOffsetDeg'>, copy: BilingualText,
    min: number, max: number, step: number) {
    const input = field(copy, el('input', 'ui-field__number'))
    Object.assign(input, { name, type: 'number', min: String(min), max: String(max), step: String(step), required: true })
    input.addEventListener('change', () => {
      if (input.checkValidity()) onChange({ [name]: input.valueAsNumber })
      else input.value = String(config[name])
    })
    return input
  }
  const terrain = select('terrainPreset', ['地形预设', 'Terrain preset'], LUNAR_TERRAIN_PRESETS, LUNAR_PRESET_LABELS,
    terrainPreset => onChange({ terrainPreset }))
  const seed = numeric('seed', ['地形 Seed', 'Terrain seed'], 0, 0xffffffff, 1)
  const strategy = select('strategy', ['避障算法', 'HDA strategy'], LUNAR_HDA_STRATEGIES, LUNAR_STRATEGY_LABELS,
    strategy => onChange({ strategy }))
  const manualRow = el('label', 'ui-paramEditor__toggle')
  const manual = el('input')
  manualRow.append(el('span', 'ui-field__label', MANUAL_SITE_LABEL), manual)
  manual.type = 'checkbox'
  manual.name = 'manualSitePick'
  manual.onchange = () => onChange({ manualSitePick: manual.checked })
  const mode = select('ascentGuidance', ['起飞制导', 'Ascent guidance'], ['EXPLICIT_ADAPTIVE', 'OPEN_LOOP_PITCH'] as const,
    LUNAR_ASCENT_LABELS, ascentGuidance => onChange({ ascentGuidance }))
  const tilt = numeric('padTiltDeg', ['发射台倾角 (°)', 'Pad tilt (°)'], 0, 15, .1)
  const bias = numeric('ascentThrustBiasPct', ['3000 N 推力偏差 (%)', '3000 N thrust bias (%)'], -5, 5, .1)
  const fuel = numeric('initialPropellantKg', ['起始推进剂 (kg)', 'Initial propellant (kg)'],
    0, 0, 1)
  const fuelSlider = el('input')
  fuelSlider.type = 'range'
  bindLocale(fuelSlider, ['调节起始推进剂 (kg)', 'Adjust initial propellant (kg)'], 'aria-label')
  fuelSlider.oninput = () => { fuel.value = fuelSlider.value }
  fuelSlider.onchange = () => onChange({ initialPropellantKg: fuelSlider.valueAsNumber })
  fuel.addEventListener('change', () => { fuelSlider.value = fuel.value })
  const noise = numeric('lidarNoiseSigmaM', ['激光测距噪声 σ (m)', 'LiDAR range noise σ (m)'], 0, 0.3, 0.005)

  const rows = (fields: HTMLElement[]) => fields.map(field => field.closest<HTMLElement>('.ui-field')!)
  const distance = select('rendezvousStartM', ['起始距离', 'Initial range'], ['100', '5000'] as const,
    { '100': ['100 m', '100 m'], '5000': ['5 km', '5 km'] }, value => onChange({ rendezvousStartM: value === '100' ? 100 : 5000 }))
  const lateral = numeric('rendezvousLateralOffsetM', ['初始横向偏移 (m)', 'Lateral offset (m)'], 0, 15, .1)
  const attitude = numeric('rendezvousAttitudeOffsetDeg', ['初始姿角偏差 (°)', 'Attitude error (°)'], 0, 15, .1)
  const dockingRows = rows([distance, lateral, attitude])
  const ascentRows = rows([mode, tilt, bias, fuel])
  const descentRows = [...rows([terrain, seed, strategy, fuel, noise]), manualRow]
  function update(next: LunarSimConfig) {
    const details = LUNAR_PROFILE_DETAILS[next.profile]
    const ascent = next.profile === 'CE5_SURFACE_ASCENT'
    if (config?.profile !== next.profile) {
      controls.replaceChildren(...(next.profile === 'CE5_ORBITAL_RENDEZVOUS' ? dockingRows : ascent ? ascentRows : descentRows))
      refreshLocalized(controls)
    }
    config = next
    distance.value = String(next.rendezvousStartM ?? 100)
    lateral.value = String(next.rendezvousLateralOffsetM ?? 1.5)
    attitude.value = String(next.rendezvousAttitudeOffsetDeg ?? 4)
    mode.value = next.ascentGuidance ?? 'EXPLICIT_ADAPTIVE'
    tilt.value = String(next.padTiltDeg ?? 2)
    bias.value = String(next.ascentThrustBiasPct ?? 0)
    terrain.value = next.terrainPreset
    strategy.value = next.strategy
    manual.checked = !!next.manualSitePick
    seed.value = String(next.seed)
    fuel.min = String(details.propellantRangeKg[0])
    fuel.max = String(details.propellantRangeKg[1])
    fuel.value = String(next.initialPropellantKg)
    Object.assign(fuelSlider, { min: fuel.min, max: fuel.max, value: fuel.value })
    if (next.profile.startsWith('CE5_')) fuel.closest('.ui-field')!.append(fuelSlider)
    else fuelSlider.remove()
    noise.value = String(next.lidarNoiseSigmaM)
  }
  return { element: controls, update, manual, manualRow }
}
