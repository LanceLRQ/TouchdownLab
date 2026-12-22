import type { MarsTelemetrySample as Sample } from '@/core/mars/types'
import type { BilingualText } from '@/i18n'
import type { MarsSimulation } from '@/sim/marsSimulation'
import { CHART_COLORS, plotBroadcastChart } from './broadcastCharts'
import { broadcastButton } from './broadcastUi'
import { triggerDownload } from './download'
import { bindLocale, el, setText } from './localizedDom'

const CHARTS = [
  ['altitude', ['对地高度', 'Altitude AGL'], 'm', s => s.altitudeAglM],
  ['speed', ['空速 / 马赫数', 'Airspeed / Mach'], 'm/s', s => s.airSpeedMps],
  ['load', ['过载', 'Load'], 'g', s => s.gLoad],
  ['heat', ['驻点热流', 'Heat flux'], 'kW/m²', s => s.heatFluxWpm2 / 1000],
  ['pressure', ['动压', 'Dynamic pressure'], 'Pa', s => s.dynamicPressurePa],
  ['throttle', ['主发节流', 'Throttle'], '%', s => s.throttle * 100],
] as const satisfies readonly (readonly [string, BilingualText, string, (s: Sample) => number])[]

export function createMarsCharts() {
  const element = el('div', 'lunar-charts tw2-charts')
  const charts = CHARTS.map(([key, label, unit, read]) => {
    const figure = el('figure', 'tw2-chart lunar-chart')
    figure.dataset.chart = key
    const caption = el('figcaption', undefined, label)
    const legend = el('div', 'tw2-chart__legend')
    const traces = key === 'speed' ? [read, (s: Sample) => s.mach] : [read]
    const outputs = traces.map((_, i) => {
      const value = el('span')
      value.style.setProperty('--trace', 'var(' + CHART_COLORS[i] + ')')
      legend.append(value)
      return value
    })
    const canvas = el('canvas')
    canvas.setAttribute('role', 'img')
    bindLocale(canvas, label, 'aria-label')
    figure.append(caption, legend, canvas)
    element.append(figure)
    const tickLabel = key === 'heat' ? (value: number) => value < .01 ? '0.00' : value.toFixed(2) : undefined
    return { canvas, traces, outputs, unit, tickLabel }
  })
  let latest: Sample | undefined
  let last = -Infinity
  return { element, update(samples: readonly Sample[], force = false) {
    const now = performance.now()
    const current = samples.at(-1)
    if (!current || !force && (latest === current || now - last < 160)) return
    latest = current
    last = now
    const stride = Math.ceil(samples.length / 1999)
    const data = samples.filter((_, i) => i % stride === 0)
    if (data.at(-1) !== current) data.push(current)
    for (const { canvas, traces, outputs, unit, tickLabel } of charts) {
      const series = traces.map((read, i) => {
        const value = read(current)
        setText(outputs[i], i ? 'Ma ' + value.toFixed(2) : (tickLabel?.(value) ?? value.toFixed(2)) + ' ' + unit)
        return data.map(s => [s.t, read(s)] as const)
      })
      plotBroadcastChart(canvas, series, false, tickLabel)
    }
  } }
}

export function createMarsExportButtons(getFlight: () => MarsSimulation) {
  const actions = el('div', 'tw2-actions')
  for (const [kind, label] of [
    ['json', ['JSON', 'JSON']], ['samples', ['采样 CSV', 'Samples CSV']], ['events', ['事件 CSV', 'Events CSV']],
  ] as const) {
    actions.append(broadcastButton(label, () => {
      const { config, telemetry, events, decisions, extrema, outcome } = getFlight()
      const name = config.profile + '-' + config.seed
      if (kind === 'json') {
        triggerDownload(name + '.json', 'application/json', JSON.stringify({ config, telemetry, events, decisions, extrema, outcome }))
        return
      }
      const rows = kind === 'events'
        ? ['time_s,phase,code,altitude_agl_m,mach,q_Pa,aoa_deg,east_m,north_m,up_m',
          ...events.map(e => [e.t, e.phase, e.code, e.altitudeAglM, e.mach, e.dynamicPressurePa, e.aoaDeg,
            e.positionEnu.x, e.positionEnu.y, e.positionEnu.z].join(','))]
        : [['time_s,phase,altitude_m,altitude_agl_m,speed_m_s,airspeed_m_s,mach,vz_m_s,vh_m_s,remaining_m',
          'east_m,north_m,up_m,ve_m_s,vn_m_s,vu_m_s,tilt_deg,mass_kg,propellant_kg,thrust_N,throttle,g_load',
          'heat_flux_W_m2,wall_temp_K,heat_load_J_m2,char_progress,blackout,q_Pa,aoa_deg,bank_deg,bank_cmd_deg,trim_wing,chute,opening_load_N',
          'leg_deploy_ratio,navigation_mode,plasma_active,entry_rcs_used_kg'].join(','),
          ...telemetry.map(s => [s.t, s.phase, s.altitudeM, s.altitudeAglM, s.speedMps, s.airSpeedMps, s.mach,
            s.verticalSpeedMps, s.horizontalSpeedMps, s.remainingM, s.positionEnu.x, s.positionEnu.y, s.positionEnu.z,
            s.velocityEnu.x, s.velocityEnu.y, s.velocityEnu.z, s.tiltDeg, s.massKg, s.propellantKg, s.thrustN, s.throttle,
            s.gLoad, s.heatFluxWpm2, s.wallTempK, s.heatLoadJpm2, s.charProgress, s.blackout, s.dynamicPressurePa,
            s.aoaDeg, s.bankDeg, s.bankCmdDeg, s.trimWingDeploy, s.chuteInflation, s.openingLoadN,
            s.legDeployRatio, s.navigationMode, s.plasmaActive, s.entryRcsUsedKg].join(','))]
      triggerDownload(name + '-' + kind + '.csv', 'text/csv;charset=utf-8', rows.join('\r\n'))
    }))
  }
  return actions
}
