import type { SkipReentryRenderFrame } from '@/core/reentry/types'
import { bi } from '@/i18n'
import { clockText, createDial, numberText, reading, svg } from './broadcastUi'
import { bindLocale, el, setText } from './localizedDom'
import './asteroidInstruments.css'

export function createSkipInstruments() {
  const element = el('div', 'lunar-instrument-block')
  const dials = el('div', 'ui-broadcast-instruments lunar-instruments')
  const bank = createDial(['倾侧角与升力罗盘', 'Bank and lift compass'])
  const load = createDial(['过载与驻点热流', 'Load and heat flux'])
  bank.element.dataset.reading = 'BANK'
  load.element.dataset.reading = 'LOAD'
  const command = svg('path', { d: 'M45 1H55L50 10Z', fill: '#ffb367', 'data-bank': 'command' })
  const actual = svg('path', { d: 'M50 6L54 19H51.5V25H48.5V19H46Z', fill: '#62e4ff', 'data-bank': 'actual' })
  const angle = svg('text', { class: 'tw2-dial__center', x: 50, y: 50 })
  const reversal = svg('text', { class: 'tw2-dial__center', x: 50, y: 64 })
  const g = svg('text', { class: 'tw2-dial__center', x: 50, y: 50 })
  const heat = svg('text', { class: 'tw2-dial__center', x: 50, y: 64 })
  bank.face.append(command, actual, angle, reversal)
  load.face.append(g, heat)
  bindLocale(load.readout, ['过载 / 热流', 'Load / Heat'])
  dials.append(bank.element, load.element)

  const readings = el('div', 'tw2-main-readings lunar-main-readings tw2-readouts lunar-readouts')
  const alt = reading(readings, ['高度', 'Altitude'], 'km', 'ALT')
  const vel = reading(readings, ['速度', 'Speed'], 'km/s', 'VEL')
  const vertical = reading(readings, ['垂速', 'Vertical'], 'm/s', 'V_Z')
  const shield = reading(vertical.cell, ['大底温', 'Shield'], 'K', 'SHIELD')
  const range = reading(readings, ['剩余航程', 'Range'], 'km', 'RNG')
  element.append(dials, readings)

  const corner = el('div', 'ui-corner-hud tw2-corner lunar-corner')
  bindLocale(corner, ['极简角标', 'Minimal corner HUD'], 'aria-label')
  const telemetry = el('div', 'ui-corner-hud__telemetry')
  const mission = el('div', 'ui-corner-hud__mission')
  const time = el('time', 'ui-corner-hud__clock')
  const phase = el('span', 'ui-corner-hud__phase')
  const mini = el('div', 'tw2-main-readings')
  const miniAlt = reading(mini, ['高度', 'Altitude'], 'km', 'ALT')
  const miniVel = reading(mini, ['速度', 'Speed'], 'km/s', 'VEL')
  mission.append(time, phase)
  telemetry.append(mission, mini)
  corner.append(telemetry)

  return { element, corner, update(f: SkipReentryRenderFrame, phaseText: string, reversing: boolean) {
    const height = numberText(f.altitudeM / 1000, 2)
    const speed = numberText(f.speedMps / 1000, 3)
    if (!corner.hidden) {
      setText(time, clockText(f.t))
      setText(phase, phaseText)
      setText(miniAlt.value, height)
      setText(miniVel.value, speed)
    }
    if (element.hidden) return
    actual.setAttribute('transform', 'rotate(' + f.bankDeg + ' 50 50)')
    command.setAttribute('transform', 'rotate(' + f.bankCmdDeg + ' 50 50)')
    setText(angle, numberText(f.bankDeg, 1) + '°')
    setText(reversal, reversing ? bi('S 反转', 'S reversal') : bi('跟踪', 'Tracking'))
    reversal.dataset.reversal = String(reversing)
    setText(bank.readout, 'σ* ' + numberText(f.bankCmdDeg, 1) + '°')
    load.element.dataset.severity = f.gLoad > 8.5 ? 'danger' : f.gLoad > 5.5 ? 'warning' : 'normal'
    load.ring.setAttribute('stroke-dasharray', Math.min(100, f.gLoad * 10) + ' 100')
    setText(g, numberText(f.gLoad, 2) + ' g')
    const temperature = numberText(f.wallTemperatureK, 0)
    setText(heat, f.heatFluxWpm2 < 5000 ? temperature + ' K' : numberText(f.heatFluxWpm2 / 1e6, 2) + ' MW/m²')
    setText(alt.value, height)
    setText(vel.value, speed)
    setText(vertical.value, numberText(f.verticalSpeedMps, Math.abs(f.verticalSpeedMps) >= 1000 ? 1 : 2))
    setText(shield.value, temperature)
    setText(range.value, numberText(f.distanceToTargetKm, f.distanceToTargetKm >= 10000 ? 1 : 2))
  } }
}
