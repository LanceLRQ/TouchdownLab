import type { LunarTelemetrySample } from '@/core/lunar/types'
import { CHANGE5_SPEC } from '@/core/lunar/lunarVehicles'
import { LUNAR_MAIN_ENGINE } from '@/core/lunar/lunarConstants'
import { RAD } from '@/core/math'
import type { BilingualText } from '@/i18n'
import { CHART_COLORS as COLORS, plotBroadcastChart as plot } from './broadcastCharts'
import { bindLocale, el } from './localizedDom'

type Trace = readonly [label: BilingualText, unit: string, value: (sample: LunarTelemetrySample) => number]
const CHARTS = [
  ['altitude', ['月面高度', 'Altitude'], [[['月面高', 'ALT'], 'm', s => s.altitudeM]]],
  ['speed', ['垂速与水平速', 'Velocity'], [
    [['垂速', 'V_Z'], 'm/s', s => s.verticalSpeed], [['水平速', 'V_H'], 'm/s', s => s.horizontalSpeed],
  ]],
  ['thrust', ['7500 N 主发节流', '7500 N throttle'], [
    [['主发推力', 'Thrust'], 'N', s => s.thrustN], [['节流', 'Throttle'], '%', s => 100 * s.thrustN / (s.phase.startsWith('ASCENT_') ? CHANGE5_SPEC.ascender.engine.thrustN : LUNAR_MAIN_ENGINE.maxN)],
  ]],
  ['attitude', ['姿态与净空', 'Attitude & clearance'], [
    [['倾角', 'Tilt'], '°', s => s.tiltRad * RAD], [['喷管净空', 'Clearance'], 'm', s => s.nozzleClearanceM],
  ]],
] as const satisfies readonly (readonly [string, BilingualText, readonly Trace[]])[]

export function lunarChartSeries(samples: readonly LunarTelemetrySample[]) {
  return CHARTS.map(([, , traces]) => traces.map(([, , value]) => samples.map(s => [s.t, value(s)] as const)))
}

export function createLunarCharts() {
  const element = el('div', 'lunar-charts tw2-charts')
  const canvases = CHARTS.map(([key, title, traces]) => {
    const figure = el('figure', 'tw2-chart lunar-chart')
    figure.dataset.chart = key
    const caption = el('figcaption', undefined, title)
    const legend = el('div', 'tw2-chart__legend')
    traces.forEach(([name, unit], i) => {
      const label = el('span', undefined, [name[0] + ' · ' + unit, name[1] + ' · ' + unit])
      label.style.setProperty('--trace', 'var(' + COLORS[i] + ')')
      legend.append(label)
    })
    const canvas = el('canvas')
    canvas.setAttribute('role', 'img')
    bindLocale(canvas, title, 'aria-label')
    figure.append(caption, legend, canvas)
    element.append(figure)
    return canvas
  })
  let latest: LunarTelemetrySample | undefined
  let last = -Infinity
  return { element, update(samples: readonly LunarTelemetrySample[], force = false) {
    const now = performance.now()
    if (!samples.length || !force && (latest === samples.at(-1) || now - last < 160)) return
    last = now
    latest = samples.at(-1)
    const label: BilingualText = latest!.phase.startsWith('ASCENT_') ? ['3000 N 主发推力', '3000 N thrust'] : CHARTS[2][1]
    bindLocale(canvases[2], label, 'aria-label')
    bindLocale(canvases[2].parentElement!.querySelector('figcaption')!, label)
    const series = lunarChartSeries(samples)
    canvases.forEach((canvas, i) => plot(canvas, series[i]))
  } }
}

export function createLunarSparklines() {
  const element = el('div', 'ui-sparklines')
  const canvases = ([['月面高 · m', 'Altitude · m'], ['垂速 · m/s  /  推力 · N', 'Vertical · m/s  /  Thrust · N']] as const).map(label => {
    const wrap = el('div', 'ui-sparkline')
    const canvas = el('canvas', 'ui-sparkline__canvas')
    canvas.setAttribute('aria-hidden', 'true')
    wrap.append(el('span', 'ui-sparkline__label', label), canvas)
    element.append(wrap)
    return canvas
  })
  let latest: LunarTelemetrySample | undefined
  return { element, update(samples: readonly LunarTelemetrySample[], force: boolean) {
    if (!samples.length || !force && latest === samples.at(-1)) return
    latest = samples.at(-1)
    const series = lunarChartSeries(samples.slice(-96))
    plot(canvases[0], series[0], true)
    plot(canvases[1], [series[1][0], series[2][0]], true)
  } }
}
