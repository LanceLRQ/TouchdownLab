import { MOON_BODY } from '@/core/bodies'
import { lunarVehicleSpec } from '@/core/lunar/lunarVehicles'
import { LUNAR_COARSE_CAMERA } from '@/core/lunar/lunarConstants'
import { moonRadialUp, moonSphericalAltitudeM } from '@/core/lunar/moonGeometry'
import type { LunarRenderFrame } from '@/core/lunar/types'
import { Q, V } from '@/core/math'
import { formatClock } from '@/core/missionClock'
import { bi } from '@/i18n'
import type { LunarSimulation } from '@/sim/lunarSimulation'
import type { Vec3 } from '@/types'
import { canvasSurface, numberText } from './broadcastUi'
import { ChevronDown, createIcon } from './icons'
import { bindLocale, el, setText } from './localizedDom'

function drawOrbit(canvas: HTMLCanvasElement, flight: LunarSimulation, frame: LunarRenderFrame) {
  const orbits = frame.referenceOrbits
  const { altitudeM } = lunarVehicleSpec(frame.vehicle ?? 'CHANGE4').orbit
  if (!orbits || typeof CanvasRenderingContext2D === 'undefined') return
  const surface = canvasSurface(canvas, 180)
  if (!surface) return
  const { ctx, width, height } = surface
  ctx.translate(width / 2, height / 2)
  const scale = Math.min(width / 300, height / 180)
  ctx.scale(scale, scale)

  // The reference circle starts at PDI. Stretch only altitude, keeping angles and attitude in the same plane.
  const circular = orbits.orbiterWait ?? orbits.circular
  const transfer = orbits.ascentTarget ?? orbits.transfer
  const rv = frame.rendezvous
  const p = moonRadialUp(circular[0]), q = moonRadialUp(circular[circular.length / 4])
  const radius = 47, blue = '#91caff', gold = '#ffbf64', aqua = '#65f3da'
  function project(position: Vec3) {
    const up = moonRadialUp(position)
    const r = radius + 28 * moonSphericalAltitudeM(position) / altitudeM
    return { x: r * V.dot(up, p), y: r * V.dot(up, q) }
  }
  function disc(x: number, y: number, r: number, fill: string | CanvasGradient) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 2 * Math.PI)
    ctx.fillStyle = fill
    ctx.fill()
  }

  ctx.save()
  const sun = V.normalize(LUNAR_COARSE_CAMERA.sunDirection)
  ctx.rotate(Math.atan2(V.dot(sun, q), V.dot(sun, p)))
  const light = ctx.createRadialGradient(33, 0, 1, 0, 0, radius)
  light.addColorStop(0, '#c0cbd3')
  light.addColorStop(1, '#64768c')
  disc(0, 0, radius, light)
  for (const [x, y, r] of [[-15, 27, 9], [28, -13, 7], [12, 22, 4], [22, 16, 2], [-6, -23, 12]]) {
    disc(x, y, r, '#30415638')
  }
  ctx.beginPath()
  ctx.arc(0, 0, radius, Math.PI / 2, 1.5 * Math.PI)
  const phase = V.dot(sun, V.cross(q, p))
  ctx.ellipse(0, 0, radius * Math.abs(phase), radius, 0, -Math.PI / 2, Math.PI / 2, phase > 0)
  ctx.fillStyle = '#0c182bc9'
  ctx.fill()
  ctx.restore()

  ctx.lineWidth = 1
  ctx.strokeStyle = blue
  ctx.setLineDash([3, 4])
  ctx.beginPath()
  ctx.arc(0, 0, radius + 28, 0, 2 * Math.PI)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.strokeStyle = gold
  ctx.lineWidth = 1.6
  ctx.beginPath()
  const elements = rv && flight.orbitalElements
  if (rv && elements) {
    const r = V.create(frame.position.x, frame.position.y, frame.position.z + MOON_BODY.equatorialRadius)
    const v = flight.state.velocity
    const eccentricity = V.sub(V.scale(V.cross(v, V.cross(r, v)), 1 / MOON_BODY.mu), V.normalize(r))
    const peri = Math.atan2(V.dot(eccentricity, q), V.dot(eccentricity, p))
    const a = MOON_BODY.equatorialRadius + (elements.periluneM + elements.apoluneM) / 2, e = V.length(eccentricity)
    for (let i = 0; i < 180; i++) {
      const theta = i * Math.PI / 90
      const h = a * (1 - e * e) / (1 + e * Math.cos(theta - peri)) - MOON_BODY.equatorialRadius
      const r = radius + 28 * h / altitudeM
      ctx.lineTo(r * Math.cos(theta), r * Math.sin(theta))
    }
  } else for (let i = 0; i < transfer.length; i += 4) {
    const point = project(transfer[i])
    ctx.lineTo(point.x, point.y)
  }
  ctx.closePath()
  ctx.stroke()
  const craft = project(frame.position)
  if (rv) {
    const target = project(rv.orbiterPosition)
    ctx.font = 'bold 11px "JetBrains Mono", monospace'
    ctx.textAlign = 'center'
    for (const [i, point] of (rv.burnPositions ?? []).entries()) {
      const b = project(point)
      const color = i < (rv.burnIndex ?? 0) ? gold : '#aab3c0'
      const x = Math.sign(b.x) * (97 + (i === 3 ? 26 : 0))
      const y = i === 0 ? -30 : i === 2 ? 9 : 30
      ctx.beginPath()
      ctx.moveTo(b.x, b.y)
      ctx.lineTo(x, y)
      ctx.strokeStyle = color
      ctx.stroke()
      disc(b.x, b.y, 2.5, color)
      ctx.fillText('B' + (i + 1), x, y - 4)
    }
    disc(target.x, target.y, 6, blue)
    disc(craft.x, craft.y, 3.8, '#0b1728')
    disc(craft.x, craft.y, 2.7, gold)
    ctx.fillStyle = blue
    ctx.fillText(bi('轨返', 'ORBITER'), -111, -61)
    ctx.fillText('200 km', -111, -47)
    ctx.fillStyle = gold
    ctx.fillText(bi('上升器', 'ASCENDER'), 109, 67)
    return
  }
  ctx.beginPath()
  const stride = Math.max(1, Math.ceil(flight.telemetry.length / 360))
  for (let i = 0; i < flight.telemetry.length; i += stride) {
    const point = project(flight.telemetry[i].position)
    ctx.lineTo(point.x, point.y)
  }
  ctx.lineTo(craft.x, craft.y)
  ctx.lineWidth = 2.3
  ctx.strokeStyle = aqua
  ctx.stroke()

  const site = project(V.zero())
  disc(site.x, site.y, 4, '#092233')
  ctx.strokeStyle = aqua
  ctx.lineWidth = 1.3
  ctx.stroke()
  disc(site.x, site.y, 1.5, aqua)
  ctx.font = 'bold 11px "JetBrains Mono", "PingFang SC", monospace'
  ctx.textAlign = 'center'
  const labels = frame.ascent
    ? [[-72.2, 'Ap', '180 km', gold], [49.1, 'Pe', '15 km', gold]] as const
    : [[-75, 'APO', altitudeM / 1000 + ' km', blue], [51, 'PDI', '15 km', gold]] as const
  for (const [x, label, altitude, color] of labels) {
    const side = Math.sign(x)
    ctx.strokeStyle = color
    ctx.lineWidth = .8
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(side * 95, 0)
    ctx.lineTo(side * 105, -10)
    ctx.stroke()
    disc(x, 0, 2.5, color)
    ctx.fillText(label, side * 119, -13)
    ctx.fillStyle = '#e5edf7'
    ctx.fillText(altitude, side * 119, 3)
  }
  ctx.fillStyle = aqua
  ctx.fillText(bi('顶板 +Z', 'TOP +Z'), -115, 77)
  ctx.fillStyle = gold
  ctx.fillText(bi('喷管 -Z', 'BELL -Z'), 115, 77)
  const top = Q.rotate(frame.attitude, V.create(0, 0, 1))
  ctx.translate(craft.x, craft.y)
  ctx.rotate(Math.atan2(V.dot(top, q), V.dot(top, p)))
  ctx.fillStyle = gold
  ctx.beginPath()
  ctx.moveTo(-3, 0)
  ctx.lineTo(-11, 4)
  ctx.lineTo(-11, -4)
  ctx.fill()
  ctx.fillStyle = aqua
  ctx.fillRect(4, -6, 3, 12)
  disc(0, 0, 4.5, '#091525')
  disc(0, 0, 2.9, '#fff')
}

export function createLunarOrbitInset() {
  const element = el('details', 'tw2-pip lunar-orbit-inset')
  const summary = el('summary', 'tw2-pip__summary')
  summary.append(el('span', undefined, ['轨道态势', 'Orbit status']), createIcon(ChevronDown, { size: 13 }))
  const canvas = el('canvas')
  bindLocale(canvas, ['环月轨道、着陆靶区与实时姿态', 'Lunar orbits, landing site and live attitude'], 'aria-label')
  const stats = el('div', 'lunar-orbit-inset__stats')
  const [ap, pe, alt, pdi] = ['Ap', 'Pe', 'ALT', 'T-PDI'].map(label => {
    const cell = el('div'), value = el('strong')
    cell.append(el('span', undefined, label), value)
    stats.append(cell)
    return value
  })
  const note = el('div', 'lunar-orbit-inset__note')
  element.append(summary, canvas, stats, note)
  const km = (m: number) => numberText(m / 1000, 1) + ' km'
  return { element, update(flight: LunarSimulation, frame: LunarRenderFrame) {
    const orbit = flight.orbitalElements
    const altitude = frame.sphericalAltitudeM ?? frame.altitudeM
    const parking = frame.phase === 'TRANSFER_COAST'
    setText(ap, orbit ? km(orbit.apoluneM) : '—')
    setText(pe, orbit ? km(orbit.periluneM) : '—')
    setText(alt, altitude < 1000 ? numberText(altitude, 0) + ' m' : km(altitude))
    setText(pdi.previousElementSibling!, frame.rendezvous ? 'RNG' : frame.ascent ? 'T-GO' : 'T-PDI')
    setText(pdi, frame.rendezvous ? frame.rendezvous.rangeM > 1000 ? km(frame.rendezvous.rangeM) : numberText(frame.rendezvous.rangeM, 1) + ' m'
      : frame.ascent ? frame.ascent.tGoS === undefined ? '—' : numberText(frame.ascent.tGoS, 1) + ' s'
      : orbit ? formatClock(Math.ceil(orbit.timeToPeriluneS)).slice(3) : bi('PDI 已点火', 'PDI active'))
    note.dataset.parking = String(parking)
    const spec = lunarVehicleSpec(frame.vehicle ?? 'CHANGE4')
    const apKm = spec.orbit.altitudeM / 1000
    const site = spec.id === 'CHANGE5' ? bi('吕姆克山北', 'Mons Rümker') : bi('冯·卡门着陆区', 'Von Kármán')
    setText(note, frame.rendezvous ? frame.phase === 'LOR_FAR_PHASING'
      ? bi('双星追赶 · 变轨 ', 'Phasing · Burn ') + frame.rendezvous.burnIndex + '/4'
      : bi('轨返组合体 · 200 km 圆轨', 'Orbiter · 200 km circular orbit')
      : frame.ascent ? bi('目标 15 × 180 km · 轨返等待轨 200 km', 'Target 15 × 180 km · Orbiter 200 km')
      : parking
      ? spec.id === 'CHANGE5' ? bi('15×200 km 停泊轨道 · 直达落月圈', '15×200 km parking orbit · landing pass')
        : bi('停泊准备轨道 · 实况停泊约 4 天（~48 圈），仿真直落落月圈', 'Parking orbit · ~4 days (~48 orbits) in reality; sim jumps to landing pass')
      : orbit ? bi(`${apKm} km 环月圆轨 · 远月点降轨切入 ${apKm}×15 km 椭圆轨`, `${apKm} km circular orbit · Apolune deorbit to ${apKm}×15 km`)
        : bi('动力下降弧段 · 15 km → ', 'Powered descent · 15 km to ') + site)
    drawOrbit(canvas, flight, frame)
  } }
}
