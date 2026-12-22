import { TIANWEN1_SPEC, UTOPIA_LZ } from '@/core/mars/tianwen1Spec'
import type { MarsFlightEvent, MarsRenderFrame, MarsTelemetrySample } from '@/core/mars/types'
import { bi, type BilingualText } from '@/i18n'
import { marsAtmosphereAt } from '@/core/mars/marsAtmosphere'
import { clockText, createBroadcastTabs, numberText } from './broadcastUi'
import { ChevronDown, createIcon } from './icons'
import { bindLocale, el, setText } from './localizedDom'
import './asteroidCompareDock.css'

type XY = [number, number]
const width = 436, height = 220
const white = '#f2fbff', cyan = '#58e5ff', amber = '#ffbc70', red = '#ff5954'
const terminalRange = (f: MarsRenderFrame) => f.altitudeAglM <= 24000 && f.airSpeedMps <= 800

function trace<T>(ctx: CanvasRenderingContext2D, points: readonly T[], map: (point: T) => XY, live?: T) {
  ctx.beginPath()
  for (const point of points) ctx.lineTo(...map(point))
  if (live) ctx.lineTo(...map(live))
  ctx.lineWidth = 2
  ctx.strokeStyle = live ? white : cyan
  ctx.setLineDash(live ? [] : [6, 4])
  ctx.stroke()
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, color = cyan) {
  ctx.beginPath()
  ctx.arc(x, y, 8, 0, Math.PI * 2)
  ctx.fillStyle = color + '44'
  ctx.fill()
  ctx.beginPath()
  ctx.arc(x, y, 4, 0, Math.PI * 2)
  ctx.fillStyle = white
  ctx.fill()
  ctx.strokeStyle = color
  ctx.stroke()
}

function corridor(ctx: CanvasRenderingContext2D, f: MarsRenderFrame, samples: readonly MarsTelemetrySample[], events: readonly MarsFlightEvent[]) {
  const hover = f.profile === 'TW1_HOVER_HDA'
  const terminal = terminalRange(f)
  const maxV = hover ? 20 : terminal ? 800 : 5000
  const maxH = hover ? 240 : terminal ? 24000 : f.altitudeAglM > 150000 ? 1100000 : 150000
  const left = 80, right = width - 18, top = hover ? 17 : 36, bottom = height - 26
  const x = (v: number) => left + v / maxV * (right - left)
  const y = (h: number) => bottom - h / maxH * (bottom - top)
  const map = (p: MarsTelemetrySample): XY => [x(hover ? p.speedMps : p.airSpeedMps), y(p.altitudeAglM)]
  ctx.fillStyle = '#a5b9d0'
  ctx.beginPath()
  for (let i = 0; i <= 4; i++) {
    const v = i * maxV / 4, h = i * maxH / 4
    ctx.moveTo(left, y(h))
    ctx.lineTo(right, y(h))
    ctx.moveTo(x(v), top)
    ctx.lineTo(x(v), bottom)
    ctx.textAlign = 'right'
    ctx.fillText(hover ? h + ' m' : h / 1000 + ' km', left - 13, y(h) + 4)
    ctx.textAlign = i === 4 ? 'right' : 'center'
    const tick = terminal ? v : v / 1000
    ctx.fillText(String(tick) + (i < 4 ? '' : terminal ? ' m/s' : ' km/s'), x(v), bottom + 18)
  }
  ctx.strokeStyle = '#a0c6fa35'
  ctx.stroke()
  ctx.save()
  ctx.beginPath()
  ctx.rect(left, top, right - left, bottom - top)
  ctx.clip()
  if (!terminal) {
    ctx.fillStyle = f.plasmaActive ? '#bd62ff63' : '#bd62ff30'
    ctx.fillRect(x(2600), y(88000), right - x(2600), y(32000) - y(88000))
  }
  if (!hover && terminal) {
    // 走廊的纵轴是乌托邦离地高度。按各高度声速、密度计算自动开伞的马赫数和动压边界。
    const { minDeployEllipsoidM, minDeployMach, deployMach, maxQPa } = TIANWEN1_SPEC.chute
    const floor = minDeployEllipsoidM - UTOPIA_LZ.elevation
    const scale = f.densityKgM3 ? f.densityKgM3 / marsAtmosphereAt(f.altitudeAglM).density : 1
    const low: XY[] = [], high: XY[] = []
    for (let i = 0; i <= 32; i++) {
      const h = floor + (maxH - floor) * i / 32
      const { density, speedOfSound } = marsAtmosphereAt(h, scale)
      const min = minDeployMach * speedOfSound
      const max = Math.min(deployMach * speedOfSound, Math.sqrt(2 * maxQPa / density))
      if (max < min) continue
      low.push([x(min), y(h)])
      high.push([x(max), y(h)])
    }
    ctx.beginPath()
    for (const point of [...low, ...high.reverse(), low[0]]) ctx.lineTo(...point)
    ctx.fillStyle = '#58e5ff30'
    ctx.strokeStyle = '#b5cde3'
    ctx.setLineDash([3, 2])
    ctx.fill()
    ctx.stroke()
  }
  if (f.predictedProfile.length) trace(ctx, f.predictedProfile, p => [x(p.speedMps), y(p.altitudeM)])
  trace(ctx, samples, map, f)
  ctx.restore()
  if (!hover) {
    const mark = (code: MarsFlightEvent['code'], label: string, tx: number, ty: number, mach?: number) => {
      const event = events.find(e => e.code === code)
      const point = event && samples.find(p => p.t >= event.t)
      const prediction = !point && mach && f.predictedProfile.find(p =>
        p.speedMps <= mach * marsAtmosphereAt(p.altitudeM).speedOfSound)
      const pos = point ? map(point) : prediction && [x(prediction.speedMps), y(prediction.altitudeM)]
      if (!pos && !mach) return
      ctx.fillStyle = point ? amber : '#b5cde3'
      if (pos) {
        const [px, py] = pos
        if (px < left || px > right || py < top || py > bottom) return
        ctx.beginPath()
        ctx.moveTo(px, py)
        ctx.lineTo(tx, mach ? ty + 6 : ty)
        ctx.lineWidth = 1
        ctx.strokeStyle = ctx.fillStyle + '88'
        ctx.stroke()
        ctx.fillRect(px - 2.5, py - 2.5, 5, 5)
      }
      ctx.textAlign = mach ? 'center' : 'left'
      const value = mach ? ' Ma ' + (point ? numberText(point.mach, 2) : '≈' + mach) : ''
      ctx.fillText(label + value, mach ? tx : tx + 4, ty + 4)
    }
    // 配平与开伞的标签独占图顶一行，预测轨迹与当前点均在其下方。
    mark('TRIM_WING_DEPLOY', bi('配平', 'Trim'), terminal ? 348 : 276, 12, 2.85)
    mark('PARACHUTE_DESCENT', bi('开伞', 'Chute'), terminal ? 218 : 148, 12, TIANWEN1_SPEC.chute.deployMach)
    mark('HEATSHIELD_JETTISON', bi('抛大底', 'Shield'), 218, 127)
    mark('LEGS_DEPLOY', bi('展腿', 'Leg deploy'), 218, 148)
    mark('POWERED_DESCENT', bi('抛背罩', 'Backshell'), 218, 169)
  }
  dot(ctx, ...map(f), f.plasmaActive ? '#ff994e' : cyan)
}

function ground(ctx: CanvasRenderingContext2D, f: MarsRenderFrame, samples: readonly MarsTelemetrySample[], shieldLabel: string) {
  const p = f.positionEnu, zone = f.backshellExclusion
  const shield = f.heatshieldDebris?.impactEnu ?? f.heatshieldDebris?.predictedImpactEnu
  const r = zone?.radiusM ?? 0, zx = zone?.x ?? 0, zy = zone?.y ?? 0
  const west = Math.min(-30, p.x, shield?.x ?? 0, zx - r), east = Math.max(30, p.x, shield?.x ?? 0, zx + r)
  const south = Math.min(-30, p.y, shield?.y ?? 0, zy - r), north = Math.max(30, p.y, shield?.y ?? 0, zy + r)
  const scale = Math.min((width - 64) / (east - west), (height - 68) / (north - south))
  const x = (e: number) => width / 2 + (e - (west + east) / 2) * scale
  const y = (n: number) => height / 2 - (n - (north + south) / 2) * scale
  ctx.beginPath()
  for (let i = 0; i < 10; i++) {
    ctx.moveTo(44 * i, 0)
    ctx.lineTo(44 * i, height)
    ctx.moveTo(0, 44 * i)
    ctx.lineTo(width, 44 * i)
  }
  ctx.strokeStyle = '#a0c6fa29'
  ctx.stroke()
  ctx.fillStyle = '#a5b9d0'
  ctx.fillText('↑ N', 10, 18)
  const metres = Math.pow(10, Math.floor(Math.log10(100 / scale)))
  ctx.fillRect(12, height - 22, metres * scale, 2)
  ctx.fillText(metres >= 1000 ? metres / 1000 + ' km' : metres + ' m', 12, height - 6)
  trace(ctx, samples, s => [x(s.positionEnu.x), y(s.positionEnu.y)], f)
  ctx.fillStyle = amber
  ctx.fillRect(x(0) - 10, y(0) - 1, 20, 2)
  ctx.fillRect(x(0) - 1, y(0) - 10, 2, 20)
  ctx.textAlign = 'center'
  ctx.fillText('Utopia', x(0), y(0) + 24)
  if (shield) {
    ctx.fillStyle = cyan
    ctx.fillRect(x(shield.x) - 3, y(shield.y) - 3, 6, 6)
    ctx.fillText(shieldLabel, Math.max(72, Math.min(width - 72, x(shield.x))), y(shield.y) - 13)
  }
  if (zone) {
    ctx.beginPath()
    ctx.setLineDash([5, 3])
    ctx.strokeStyle = red
    ctx.arc(x(zx), y(zy), r * scale, 0, Math.PI * 2)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.fillStyle = red
    ctx.fillText(bi('背罩禁区', 'Backshell'), Math.min(width - 38, x(zx)), y(zy + r) - 10)
  }
  dot(ctx, x(p.x), y(p.y))
}

export function createMarsProfileInset() {
  const element = el('details', 'tw2-inset skip-profile-inset tw2-pip mars-profile-inset')
  element.id = 'mars-profile-inset'
  element.open = true
  const heading = el('summary', 'tw2-pip__summary')
  heading.append(el('span', '', ['火星 EDL 剖面', 'Mars EDL profile']), createIcon(ChevronDown, { size: 13 }))
  const titles: readonly BilingualText[] = [['高度–速度走廊', 'H–V corridor'], ['航迹与落骸', 'Track & debris']]
  const panels = ['corridor', 'track'].map(name => {
    const panel = el('section')
    panel.id = 'mars-' + name
    return panel
  })
  const plot = el('canvas', 'skip-plot')
  plot.width = width * 2
  plot.height = height * 2
  plot.setAttribute('role', 'img')
  const legend = el('div', 'skip-legend')
  const windowLabel = el('span', '', ['自动开伞', 'Auto chute'])
  legend.append(windowLabel, el('span', '', ['NPC 预测', 'NPC']),
    el('span', '', ['实飞', 'Flown']), el('span', '', ['等离子体', 'Plasma']))
  panels[0].append(plot, legend)
  const summary = el('div', 'skip-summary')
  const stats = ['h', 'v', 'Ma', 'R'].map(key => {
    const value = el('strong'), row = el('span', '', key + ' ')
    row.append(value)
    summary.append(row)
    return value
  })
  let tab = 0
  let latest: { frame: MarsRenderFrame; samples: readonly MarsTelemetrySample[]; events: readonly MarsFlightEvent[] } | undefined
  const tabs = createBroadcastTabs(titles, panels, i => { tab = i; panels[i].prepend(plot); draw() })
  bindLocale(tabs, ['火星视图', 'Mars views'], 'aria-label')
  element.append(heading, tabs, ...panels, summary)
  element.addEventListener('toggle', draw)
  function draw() {
    if (!latest || !element.open || element.hidden) return
    const { frame: f, samples, events } = latest
    legend.hidden = f.profile === 'TW1_HOVER_HDA'
    windowLabel.hidden = !terminalRange(f)
    const shield = f.heatshieldDebris?.impactEnu ? bi('大底落点', 'Shield · Impact') : bi('大底预测', 'Shield · Predicted')
    const distance = (m: number) => m < 1000 ? numberText(m, 0) + 'm' : numberText(m / 1000, m < 30000 ? 2 : 1) + 'km'
    const speed = f.profile === 'TW1_HOVER_HDA' ? f.speedMps : f.airSpeedMps
    const values = [distance(f.altitudeAglM), numberText(speed, speed < 100 ? 1 : 0) + 'm/s',
      numberText(f.mach, 2), distance(f.remainingM)]
    stats.forEach((v, i) => setText(v, values[i]))
    const axis = f.profile === 'TW1_HOVER_HDA' ? bi('对地速度', 'Ground speed') : bi('空速', 'Airspeed')
    plot.setAttribute('aria-label', bi(...titles[tab]) + ' · ' + clockText(f.t) +
      (tab === 0 ? ' · AGL · ' + axis : f.heatshieldDebris ? ' · ' + shield : ''))
    const ctx = typeof CanvasRenderingContext2D === 'undefined' ? null : plot.getContext('2d')
    if (!ctx) return
    ctx.setTransform(2, 0, 0, 2, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.font = '12px "JetBrains Mono", monospace'
    ctx.textAlign = 'left'
    ctx.lineWidth = 1
    if (tab === 0) corridor(ctx, f, samples, events)
    else ground(ctx, f, samples, shield)
  }
  return { element, reset() { latest = undefined },
    update(frame: MarsRenderFrame, samples: readonly MarsTelemetrySample[], events: readonly MarsFlightEvent[]) {
      latest = { frame, samples, events }
      draw()
    } }
}
