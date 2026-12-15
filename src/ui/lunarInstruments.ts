import { MOON_BODY } from '@/core/bodies'
import { LUNAR_MAIN_ENGINE } from '@/core/lunar/lunarConstants'
import { moonRadialUp } from '@/core/lunar/moonGeometry'
import type { LunarRenderFrame, LunarState } from '@/core/lunar/types'
import { bi } from '@/i18n'
import { clamp, RAD } from '@/core/math'
import { lunarMotion } from '@/sim/lunarSimulation'
import { lunarVehicleSpec } from '@/core/lunar/lunarVehicles'
import { LUNAR_ASCENT_LABELS, LUNAR_CLAW_LABELS } from './lunarLabels'
import { reading, svg, numberText } from './broadcastUi'
import { bindLocale, el, refreshLocalized, setText } from './localizedDom'
import './asteroidInstruments.css'

export function nozzleSeverity(clearance: number) {
  return clearance <= 0 ? 'danger' : clearance <= 0.25 ? 'warning' : 'normal'
}

export function createPadReadings(parent: HTMLElement) {
  const tilt = reading(parent, ['发射台倾角', 'Pad Tilt'], '°')
  const permit = reading(parent, ['起飞许可 ≤ 8°', 'Liftoff ≤ 8°'], '')
  const sample = reading(parent, ['月壤样品', 'Samples'], 'g')
  return (frame: LunarRenderFrame) => {
    if (frame.vehicle !== 'CHANGE5' || frame.ascent || frame.rendezvous) {
      tilt.cell.remove()
      permit.cell.remove()
      sample.cell.remove()
      return
    }
    if (!tilt.cell.parentNode) parent.append(tilt.cell, permit.cell, sample.cell)
    setText(tilt.value, frame.padTiltRad === undefined ? '—' : numberText(frame.padTiltRad * RAD, 2))
    setText(permit.value, frame.padTiltOk === undefined ? '—'
      : frame.padTiltOk && frame.phase !== 'FAILED' ? bi('允许', 'Go') : bi('禁止', 'No-go'))
    setText(sample.value, (frame.sampling?.sampleGrams ?? 0).toLocaleString('en-US'))
  }
}

export function createAscentReadings(view: 'guidance' | 'strip' | 'result') {
  const element = el('div', 'lunar-ascent-readings')
  const title = el('strong')
  if (view === 'guidance') element.append(title)
  const pad = reading(element, ['发射台倾角', 'Pad tilt'], '°', 'PAD')
  const residual = reading(element, ['调平残差', 'Residual'], '°', 'LVL')
  const pe = view === 'result' ? reading(element, ['入轨高度', 'Orbit'], 'km', 'Pe × Ap')
    : reading(element, ['近月点', 'Perilune'], 'km', 'Pe')
  const ap = view === 'result' ? undefined : reading(element, ['远月点', 'Apolune'], 'km', 'Ap')
  const plane = reading(element, ['倾角误差', 'Plane error'], '°', 'Δi')
  const time = view === 'result' ? undefined : reading(element, ['剩余时间', 'Time to go'], 's', 't_go')
  const thrust = view === 'guidance' ? reading(element, ['3000 N 主发', '3000 N engine'], 'N') : undefined
  const fuel = view === 'strip' ? undefined : reading(element, ['剩余推进剂', 'Propellant'], 'kg')
  const duration = view === 'result' ? reading(element, ['总历时', 'Duration'], 's') : undefined
  return { element, update(state: LunarState, ascent: NonNullable<LunarRenderFrame['ascent']>) {
    if (view === 'guidance') setText(title, bi(...LUNAR_ASCENT_LABELS[ascent.guidanceMode]) + ' · 15 × 180 km')
    setText(pad.value, numberText(ascent.padTiltRad * RAD, 1))
    pad.cell.dataset.severity = ascent.padTiltRad * RAD > 8 ? 'danger' : ascent.padTiltRad * RAD >= 6 ? 'warning' : 'normal'
    setText(residual.value, ascent.levelResidualRad === undefined ? '—' : numberText(ascent.levelResidualRad * RAD, 5))
    const perilune = numberText(ascent.periluneM / 1000, ascent.periluneM < -100_000 ? 1 : 3)
    const apolune = numberText(ascent.apoluneM / 1000, 3)
    setText(pe.value, ap ? perilune : perilune + ' × ' + apolune)
    if (ap) setText(ap.value, apolune)
    setText(plane.value, numberText(ascent.inclinationErrRad * RAD, 4))
    if (time) setText(time.value, ascent.tGoS === undefined ? '—' : numberText(ascent.tGoS, 1))
    if (thrust) setText(thrust.value, state.thrustN ? numberText(state.thrustN, 0) : 'OFF')
    if (fuel) setText(fuel.value, numberText(state.propellantKg, 2))
    if (duration) setText(duration.value, numberText(state.t, 1))
  } }
}

export function createRendezvousReadings(view: 'guidance' | 'strip' | 'result') {
  const element = el('div', 'lunar-ascent-readings lunar-rendezvous')
  const result = view === 'result'
  const range = result ? undefined : reading(element, ['相对距离', 'Range'], 'm', 'RNG')
  const rate = reading(element, result ? ['接触速度', 'Contact speed'] : ['接近率', 'Closing'], 'm/s', 'V_REL')
  const lat = reading(element, result ? ['捕获偏差', 'Capture offset'] : ['横向偏差', 'Lateral'], 'mm', 'LAT')
  const attitude = result ? undefined : reading(element, ['姿角偏差', 'Attitude'], '°', 'ATT')
  const claw = reading(element, ['三抱爪', 'Claws'], result ? 's' : '/ 21 s', 'CLAW')
  const transfer = reading(element, ['样品转移', 'Transfer'], result ? 'mm / 1,731 g' : 'mm', 'XFER')
  const fuel = view === 'strip' ? undefined : reading(element, ['剩余推进剂', 'Propellant'], 'kg')
  const duration = result ? reading(element, ['总历时', 'Duration'], 's') : undefined
  const vector = el('strong')
  const progress = el('progress')
  if (view === 'guidance') {
    element.prepend(vector)
    bindLocale(progress, ['三抱爪进度', 'Claw progress'], 'aria-label')
    claw.cell.append(progress)
  }
  return { element, update(state: LunarState, rv: NonNullable<LunarRenderFrame['rendezvous']>) {
    if (range) setText(range.value, numberText(rv.rangeM, rv.rangeM > 1000 ? 0 : 2))
    setText(rate.value, numberText(result ? rv.contact?.axialMps ?? rv.closingRateMps : rv.closingRateMps, 3))
    const offset = result ? rv.contact?.lateralM ?? rv.lateralErrorM : rv.lateralErrorM
    setText(lat.value, numberText(offset * 1000, offset < 1 ? 2 : 0))
    if (attitude) setText(attitude.value, numberText(rv.attitudeErrorRad * RAD, 2))
    setText(claw.value, rv.docked && result ? bi('锁紧 21', 'Locked 21') : numberText(21 * rv.clawProgress, 1))
    setText(transfer.value, numberText(rv.transferMm, 0))
    if (fuel) setText(fuel.value, numberText(state.propellantKg, 2))
    if (duration) setText(duration.value, numberText(state.t, 2))
    if (view === 'guidance') {
      const { x, y, z } = rv.relativePosition
      setText(vector, bi(...LUNAR_CLAW_LABELS[rv.stage]) + ' · ρ [' + [x, y, z].map(v => v.toFixed(2)).join(', ') + '] m')
      progress.value = rv.clawProgress
    }
  } }
}

function createDial(label: readonly [string, string]) {
  const element = el('div', 'tw2-dial lunar-dial')
  const face = svg('svg', { viewBox: '0 0 100 100', role: 'img' })
  bindLocale(face, label, 'aria-label')
  face.append(svg('circle', { class: 'tw2-dial__face', cx: 50, cy: 50, r: 45 }))
  for (let i = 0; i < 48; i++) {
    face.append(svg('line', { class: 'tw2-dial__tick', x1: 50, y1: 8, x2: 50, y2: i % 4 ? 11 : 14,
      transform: `rotate(${i * 7.5} 50 50)` }))
  }
  const ring = svg('circle', { class: 'tw2-dial__ring', cx: 50, cy: 50, r: 45, pathLength: 100,
    transform: 'rotate(-90 50 50)' })
  face.append(ring)
  const readout = el('div', 'tw2-dial__readout')
  element.append(face, readout)
  return { element, face, readout, ring }
}

export function createLunarInstruments() {
  const element = el('div', 'ui-broadcast-instruments lunar-instruments')
  const propulsion = createDial(['7500 N 主发与姿控', '7500 N main engine and RCS'])
  const attitude = createDial(['姿态、四腿与喷管净空', 'Attitude, legs and nozzle clearance'])
  attitude.element.dataset.reading = 'CLEAR'
  const jets = [0, 1, 2, 3].map(i => {
    const dot = svg('circle', { class: 'tw2-dial__jet', cx: i % 2 ? 72 : 28, cy: i < 2 ? 28 : 72,
      r: 3, 'data-thruster': i + 1 })
    propulsion.face.append(dot)
    return dot
  })
  const thrust = svg('text', { class: 'tw2-dial__center', x: 50, y: 49 })
  const percent = svg('text', { class: 'tw2-dial__center', x: 50, y: 62 })
  const minimum = 360 * LUNAR_MAIN_ENGINE.minN / LUNAR_MAIN_ENGINE.maxN
  propulsion.face.append(thrust, percent, svg('path', { d: 'M50 3v8', stroke: 'currentColor',
    transform: `rotate(${minimum} 50 50)` }))
  const silhouette = svg('g', { class: 'tw2-dial__probe lunar-lander' })
  silhouette.append(svg('path', { d: 'M35 39H65V55H35Z M41 39V34H58V39 M48 55L45 61H55L52 55 M51 34V26 M45 25Q51 32 57 25 M28 67L36 48 M72 67L64 48 M24 67H32 M68 67H76' }))
  attitude.face.append(svg('path', { class: 'tw2-dial__horizon', d: 'M18 69H82 M50 15V21' }), silhouette)
  const legs = [0, 1, 2, 3].map(i => {
    const bar = svg('rect', { x: 32 + 10 * i, y: 75, width: 6, height: 4, rx: 1, 'data-leg': i + 1 })
    attitude.face.append(bar)
    return bar
  })
  element.append(propulsion.element, attitude.element)
  function update(state: LunarState, frame: LunarRenderFrame, motion = lunarMotion(state, !!frame.profile)) {
    const spec = lunarVehicleSpec(frame.vehicle ?? 'CHANGE4')
    const spacecraft = !!(frame.ascent || frame.rendezvous)
    const throttle = frame.ascent ? frame.mainThrottle * 100 : clamp(frame.mainThrottle, 0, 1) * 100
    if (spacecraft !== (element.dataset.ascent === 'true')) {
      element.dataset.ascent = String(spacecraft)
      bindLocale(propulsion.face, spacecraft ? ['3000 N 主发与姿控', '3000 N main engine and RCS']
        : ['7500 N 主发与姿控', '7500 N main engine and RCS'], 'aria-label')
      bindLocale(attitude.face, spacecraft ? ['上升器姿态', 'Ascender attitude']
        : ['姿态、四腿与喷管净空', 'Attitude, legs and nozzle clearance'], 'aria-label')
    }
    propulsion.ring.setAttribute('stroke-dasharray', `${throttle} 100`)
    setText(thrust, state.thrustN > 0 ? Math.round(state.thrustN) + ' N' : 'OFF')
    setText(percent, Math.round(throttle) + '%')
    setText(propulsion.readout, 'PROP ' + numberText(state.propellantKg, 1) + ' kg')
    // The model exposes signed body torques, not individual nozzle duty cycles.
    const { x, y, z } = frame.rcsThrottle
    const demand = [Math.max(x, z), Math.max(y, -z), Math.max(-y, -z), Math.max(-x, z)]
    jets.forEach((dot, i) => {
      dot.dataset.active = String(demand[i] > 0.001)
      dot.style.setProperty('--duty', String(Math.max(0, demand[i])))
    })
    const tilt = (frame.rendezvous?.attitudeErrorRad ?? motion.tiltRad) * RAD
    silhouette.setAttribute('transform', `rotate(${tilt} 50 50)`)
    if (spacecraft) {
      attitude.element.dataset.severity = 'normal'
      attitude.ring.setAttribute('stroke-dasharray', `${100 * tilt / 180} 100`)
      setText(attitude.readout, `TILT ${numberText(tilt, 1)}°`)
      return
    }
    attitude.element.dataset.severity = nozzleSeverity(state.nozzleClearanceM)
    attitude.ring.setAttribute('stroke-dasharray', `${100 * clamp(state.nozzleClearanceM / spec.nozzleClearanceM, 0.05, 1)} 100`)
    legs.forEach((bar, i) => {
      const leg = state.legs[i]
      const height = 3 + 7 * clamp(leg.compressionM / spec.legStrokeM, 0, 1)
      bar.dataset.active = String(leg.engaged)
      bar.setAttribute('height', String(height))
      bar.setAttribute('y', String(80 - height))
    })
    setText(attitude.readout, `TILT ${numberText(tilt, 1)}° · ${state.legs.filter(l => l.engaged).length}/4`)
  }
  return { element, update }
}

export function createLunarReadings() {
  const element = el('div', 'tw2-main-readings lunar-main-readings')
  const alt = reading(element, ['月面高', 'Altitude'], 'm', 'ALT')
  const vz = reading(element, ['垂速', 'Vertical'], 'm/s', 'V_Z')
  const vh = reading(element, ['水平速', 'Horizontal'], 'm/s', 'V_H')
  const ascent = createAscentReadings('strip')
  const docking = createRendezvousReadings('strip')
  const dist = reading(element, ['距靶弧距', 'Distance'], 'km', 'DIST')
  const margin = reading(element, ['安全裕度', 'Margin'], 'm', 'MARGIN')
  const clear = reading(element, ['喷管净空', 'Clearance'], 'm', 'CLEAR')
  const stroke = el('small', 'tw2-stroke-readout')
  clear.cell.append(stroke)
  return { element, update(state: LunarState, frame: LunarRenderFrame, motion = lunarMotion(state, !!frame.profile)) {
    alt.cell.hidden = !!frame.rendezvous
    if (frame.rendezvous) {
      ascent.element.remove()
      for (const field of [vz, vh, dist, margin, clear]) field.cell.hidden = true
      if (!docking.element.parentNode) {
        element.append(docking.element)
        refreshLocalized(docking.element)
      }
      docking.update(state, frame.rendezvous)
      return
    }
    docking.element.remove()
    const { position, phase } = state
    const { verticalSpeed: vertical, horizontalSpeed: horizontal } = motion
    const km = frame.altitudeM >= 1000
    setText(alt.value, numberText(km ? frame.altitudeM / 1000 : frame.altitudeM, 2))
    setText(alt.cell.lastElementChild!, km ? 'km' : 'm')
    setText(vz.value, numberText(vertical, 2))
    setText(vh.value, numberText(horizontal, 2))
    vh.cell.hidden = phase === 'ASCENT_PREFLIGHT' || phase === 'ASCENT_VERTICAL'
    vz.cell.hidden = !!frame.ascent && !vh.cell.hidden
    if (frame.ascent) {
      dist.cell.hidden = margin.cell.hidden = clear.cell.hidden = true
      if (!ascent.element.parentNode) {
        element.append(ascent.element)
        refreshLocalized(ascent.element)
      }
      ascent.update(state, frame.ascent)
      return
    }
    ascent.element.remove()
    const landing = ['SLOW_DESCENT', 'FREE_FALL_TOUCHDOWN', 'SURFACE_SAMPLING', 'TOUCHDOWN', 'FAILED'].includes(phase)
    const high = ['ORBIT_COAST', 'DEORBIT_BURN', 'TRANSFER_COAST', 'MAIN_BRAKING', 'PITCH_UP'].includes(phase)
    dist.cell.hidden = !high
    margin.cell.hidden = high || landing
    clear.cell.hidden = !landing
    if (high) {
      const up = moonRadialUp(position)
      const angle = Math.atan2(Math.hypot(up.x, up.y), up.z)
      setText(dist.value, numberText(MOON_BODY.equatorialRadius * angle / 1000, 2))
    } else if (landing) {
      setText(clear.value, numberText(state.nozzleClearanceM, 2))
      clear.cell.dataset.severity = nozzleSeverity(state.nozzleClearanceM)
      setText(stroke, 'MAX ' + numberText(Math.max(...state.legs.map(leg => leg.maxCompressionM)) * 100, 1) + ' cm')
    } else {
      let value = frame.target?.marginM
      const map = frame.coarseHazardMap, target = frame.coarseTarget
      if (value === undefined && map && target) {
        const col = Math.round((target.x - map.originX) / map.spacingM)
        const row = Math.round((target.y - map.originY) / map.spacingM)
        value = map.marginM[row * map.width + col]
      }
      setText(margin.value, value === undefined ? '—' : numberText(value, 2))
    }
  } }
}
