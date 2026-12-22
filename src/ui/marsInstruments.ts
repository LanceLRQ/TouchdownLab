import { marsFootpadGeometry, TIANWEN1_SPEC } from '@/core/mars/tianwen1Spec'
import type { MarsRenderFrame } from '@/core/mars/types'
import { bi, type BilingualText } from '@/i18n'
import { clockText, createDial, numberText, reading, svg } from './broadcastUi'
import { bindLocale, el, setText } from './localizedDom'
import './flightInstruments.css'
import './asteroidInstruments.css'
import './asteroidCompareDock.css'

export function createMarsInstruments() {
  const element = el('div', 'lunar-instrument-block')
  const dials = el('div', 'ui-broadcast-instruments lunar-instruments')
  function dial(code: string, label: BilingualText) {
    const { element, face, ring, readout } = createDial(label)
    element.dataset.reading = code
    const primary = svg('text', { class: 'tw2-dial__center', x: 50, y: 48 })
    const secondary = svg('text', { class: 'tw2-dial__center', x: 50, y: 63, lengthAdjust: 'spacingAndGlyphs' })
    face.append(primary, secondary)
    dials.append(element)
    return (ratio: number, value: string, extra: string, caption: string) => {
      ring.setAttribute('stroke-dasharray', Math.max(0, Math.min(100, 100 * ratio)) + ' 100')
      setText(primary, value)
      setText(secondary, extra)
      if (extra.length >= 12) secondary.setAttribute('textLength', '64')
      else secondary.removeAttribute('textLength')
      setText(readout, caption)
    }
  }
  const airspeed = dial('AIRSPEED', ['空速与马赫数', 'Airspeed and Mach'])
  const altitude = dial('AGL', ['离地高度与垂速', 'Altitude AGL and vertical speed'])
  const readings = el('div', 'tw2-main-readings lunar-main-readings tw2-readouts lunar-readouts')
  const compact = el('div', 'lunar-ascent-readings')
  readings.append(compact)
  const pressure = reading(compact, ['动压', 'Pressure'], 'Pa', 'q')
  const load = reading(compact, ['过载', 'Load'], 'g', 'G')
  const aoa = reading(compact, ['攻角', 'AoA'], '°', 'α')
  const bank = reading(compact, ['倾侧', 'Bank'], '°', 'σ')
  function bar(code: string, label: BilingualText, max = 1) {
    const { cell, value } = reading(compact, label, max === 1 ? '' : 'kg', code)
    const progress = el('progress', 'tw2-compare-dock__progress')
    progress.max = max
    bindLocale(progress, label, 'aria-label')
    cell.append(progress)
    return (n: number, released = false, hidden = false) => {
      cell.hidden = hidden
      progress.value = released ? 0 : n
      setText(value, released ? bi('已抛', 'JET') : max === 1 ? Math.round(n * 100) + '%' : numberText(n, 1))
    }
  }
  const fuel = bar('PROP', ['推进剂', 'Fuel'], TIANWEN1_SPEC.propellantKg)
  const throttle = bar('THR', ['节流', 'Throttle'])
  const wing = bar('TRIM', ['配平翼', 'Wing'])
  const legs = bar('LEGS', ['着陆腿', 'Legs'])
  const chute = bar('CHUTE', ['降落伞', 'Chute'])
  element.append(dials, readings)

  const corner = el('div', 'ui-corner-hud tw2-corner lunar-corner')
  bindLocale(corner, ['极简角标', 'Minimal corner HUD'], 'aria-label')
  const telemetry = el('div', 'ui-corner-hud__telemetry')
  const mission = el('div', 'ui-corner-hud__mission')
  const time = el('time', 'ui-corner-hud__clock')
  const phase = el('span', 'ui-corner-hud__phase')
  const mini = el('div', 'tw2-main-readings')
  const miniAlt = reading(mini, ['离地高度', 'Altitude'], 'm', 'AGL')
  const miniVel = reading(mini, ['空速', 'Airspeed'], 'm/s', 'VEL')
  mission.append(time, phase)
  telemetry.append(mission, mini)
  corner.append(telemetry)

  return { element, corner, update(f: MarsRenderFrame, phaseText: string) {
    const offset = f.heatshieldAttached ? 0 : marsFootpadGeometry(f.legDeployRatio).heightM
    const clearance = f.outcome === 'SAFE_TOUCHDOWN' ? 0 : Math.max(0, f.altitudeAglM - offset)
    const km = clearance >= 1000
    const value = km ? clearance / 1000 : clearance
    const height = numberText(value, value < 100 ? 2 : 1)
    const speed = numberText(f.airSpeedMps, f.airSpeedMps >= 100 ? 1 : 2)
    if (!corner.hidden) {
      setText(time, clockText(f.t))
      setText(phase, phaseText)
      setText(miniAlt.value, height)
      setText(miniAlt.cell.lastElementChild!, km ? 'km' : 'm')
      setText(miniVel.value, speed)
    }
    if (element.hidden) return
    airspeed(f.airSpeedMps / 5000, speed, 'Ma ' + numberText(f.mach, 2), bi('空速', 'Airspeed') + ' · m/s')
    const precision = Math.abs(f.verticalSpeedMps) < 10 && !f.outcome ? 2 : 1
    altitude(clearance / 125000, height, 'Vz ' + numberText(f.verticalSpeedMps, precision) + ' m/s',
      bi('高度', 'ALT') + (km ? ' · km' : ' · m'))
    setText(pressure.value, numberText(f.dynamicPressurePa, f.dynamicPressurePa < 10 ? 1 : 0))
    setText(load.value, numberText(f.gLoad, 2))
    setText(aoa.value, numberText(f.aoaDeg, 1))
    setText(bank.value, numberText(f.bankDeg, 1))
    fuel(f.propellantKg)
    throttle(f.throttle)
    wing(f.trimWingDeploy, false, !f.heatshieldAttached)
    legs(f.legDeployRatio, false, f.heatshieldAttached)
    chute(f.chuteInflation, !f.backshellAttached)
  } }
}
