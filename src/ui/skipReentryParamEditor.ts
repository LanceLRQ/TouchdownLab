import type { SkipReentryConfig } from '@/core/reentry/types'
import type { BilingualText } from '@/i18n'
import { el } from './localizedDom'
import './drawer.css'

export const REENTRY_STARTS = {
  SEPARATION_5000KM: ['5,000 km 轨返分离', '5,000 km separation'],
  ENTRY_120KM: ['120 km 再入界面', '120 km entry interface'],
} as const

export function createSkipReentryParamEditor(onChange: (patch: Partial<SkipReentryConfig>) => void) {
  const element = el('div', 'ui-paramEditor__body lunar-params skip-params')
  let config: SkipReentryConfig
  const fields = new Map<keyof SkipReentryConfig, HTMLInputElement | HTMLSelectElement>()
  function field(name: keyof SkipReentryConfig, copy: BilingualText, input: HTMLSelectElement | HTMLInputElement) {
    input.name = name
    const row = el('div', 'ui-field'), label = el('label')
    label.append(el('span', 'ui-field__label', copy), input)
    row.append(label)
    element.append(row)
    fields.set(name, input)
  }
  function choice(name: 'startMode' | 'guidanceMode', copy: BilingualText, options: Record<string, BilingualText>) {
    const select = el('select', 'ui-field__select')
    for (const [value, text] of Object.entries(options)) select.append(Object.assign(el('option', undefined, text), { value }))
    select.onchange = () => onChange({ [name]: select.value })
    field(name, copy, select)
  }
  choice('startMode', ['起点', 'Start'], REENTRY_STARTS)
  choice('guidanceMode', ['再入模式', 'Entry mode'], {
    SKIP_REENTRY: ['半弹道跳跃再入', 'Semi-ballistic skip'],
    DIRECT_BALLISTIC: ['直接弹道对比', 'Direct ballistic'],
  })
  for (const [name, copy, min, max, step] of [
    ['entryFpaOffsetDeg', ['再入角偏差 (°)', 'Entry angle offset (°)'], -1.8, 1.2, .01],
    ['ldScale', ['升阻比缩放', 'L/D scale'], .8, 1.2, .01],
    ['densityScale', ['大气密度缩放', 'Density scale'], .75, 1.25, .01],
    ['windSpeedMps', ['四子王旗风速 (m/s)', 'Siziwang wind (m/s)'], 0, 15, .1],
    ['seed', ['随机种子', 'Seed'], 0, 0xffffffff, 1],
  ] as const) {
    const input = el('input', 'ui-field__number')
    Object.assign(input, { type: 'number', min, max, step, required: true })
    input.onchange = () => {
      if (input.checkValidity()) onChange({ [name]: input.valueAsNumber })
      else input.value = String(config[name])
    }
    field(name, copy, input)
  }
  return { element, update(next: SkipReentryConfig) {
    config = next
    for (const [name, input] of fields) input.value = String(next[name])
  } }
}
