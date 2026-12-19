import type { SkipReentryRenderFrame, SkipReentryTelemetrySample as Sample } from '@/core/reentry/types'
import type { createSkipReentrySimulation } from '@/sim/skipReentrySimulation'
import { broadcastButton, canvasSurface, clockText } from './broadcastUi'
import { triggerDownload } from './download'
import { Download } from './icons'
import { bindLocale, el } from './localizedDom'
import { corridor } from './skipProfileInset'

type Flight = ReturnType<typeof createSkipReentrySimulation>
const titles = [
  ['高度—时间 · 全剖面', 'Altitude–time · full profile'],
  ['速度—高度 · 走廊示意', 'Speed–altitude · schematic corridor'],
  ['过载 (g) / 驻点热流 (MW/m²)', 'Load (g) / heat flux (MW/m²)'],
  ['倾侧角 / 指令 (°) · 剩余航程 (km)', 'Bank / command (°) · range (km)'],
] as const
const cyan = '#58e5ff', gold = '#ffba69', violet = '#d59aff'

export function createSkipExportButtons(getFlight: () => Flight) {
  const actions = el('div', 'tw2-actions')
  for (const format of ['JSON', 'CSV']) {
    const button = broadcastButton([format, format], () => {
      const { config, telemetry, events, decisions, extrema, outcome } = getFlight()
      const name = 'CE5-' + config.guidanceMode + '-' + config.seed
      if (format === 'JSON') {
        triggerDownload(name + '.json', 'application/json', JSON.stringify({ config, telemetry, events, decisions, extrema, outcome }))
      } else {
        const keys = Object.keys(telemetry[0]) as (keyof Sample)[]
        triggerDownload(name + '.csv', 'text/csv;charset=utf-8', [keys.join(','),
          ...telemetry.map(row => keys.map(k => row[k]).join(','))].join('\r\n'))
      }
    }, Download)
    actions.append(button)
  }
  return actions
}

export function createSkipReentryCharts(getFlight: () => Flight) {
  const element = el('div', 'skip-charts')
  const charts = titles.map((copy, i) => {
    const figure = el('figure')
    const canvas = el('canvas')
    bindLocale(canvas, copy, 'aria-label')
    const caption = el('figcaption')
    if (i < 2) bindLocale(caption, copy)
    else if (i === 2) caption.append(el('span', '', ['过载 (g)', 'Load (g)']), ' · ', el('span', '', ['驻点热流 (MW/m²)', 'Heat flux (MW/m²)']))
    else caption.append(el('span', '', ['实际倾侧角', 'Bank']), ' / ', el('span', '', ['指令 (°)', 'Command (°)']),
      ' · ', el('span', '', ['剩余航程 (km)', 'Range (km)']))
    figure.append(caption, canvas)
    element.append(figure)
    canvas.dataset.chart = ['altitude', 'corridor', 'load', 'bank'][i]
    return canvas
  })
  element.append(createSkipExportButtons(getFlight))

  function update(flight: Flight, frame: SkipReentryRenderFrame) {
    const { telemetry, events } = flight
    const step = Math.ceil(telemetry.length / 1999)
    const data = telemetry.filter((_, i) => i % step === 0)
    if (data.at(-1)?.t !== frame.t) data.push(frame)
    const maxTime = Math.max(1, frame.t)
    charts.forEach((canvas, index) => {
      const surface = canvasSurface(canvas, 144)
      if (!surface) return
      const { ctx, width, height } = surface
      const xmax = index === 1 ? 11.5 : maxTime
      const ymax = [Math.max(150, Math.ceil(telemetry[0].altitudeM / 1000)), 150,
        Math.max(6, Math.ceil(frame.extrema.peakGLoad)), 180][index]
      const rightMax = index === 2 ? Math.max(3, Math.ceil(frame.extrema.peakHeatFluxWpm2 / 1e6))
        : Math.ceil(telemetry[0].distanceToTargetKm)
      const min = index === 3 ? -180 : 0
      const w = width - (index > 1 ? 80 : 50), h = height - 32
      const x = (v: number) => 39 + w * v / xmax
      const y = (v: number) => 11 + h * (ymax - v) / (ymax - min)
      const y2 = (v: number) => 11 + h * (1 - v / rightMax)
      ctx.font = '10px monospace'
      for (let i = 0; i <= 4; i++) {
        const u = i / 4, value = min + (ymax - min) * u
        ctx.fillStyle = '#a0bce225'
        ctx.fillRect(x(0), y(value), w, 1)
        ctx.fillStyle = cyan
        ctx.textAlign = 'right'
        ctx.fillText(String(+value.toFixed(1)), 34, y(value) + 3)
        if (index > 1) {
          ctx.fillStyle = gold
          ctx.textAlign = 'left'
          ctx.fillText(String(+(rightMax * u).toFixed(1)), x(xmax) + 4, y(value) + 3)
        }
        if (index <= 1 || i % 2 === 0) {
          ctx.textAlign = i === 4 ? 'right' : i === 0 ? 'left' : 'center'
          ctx.fillStyle = '#a8bed4'
          const tick = index === 1 ? String(+(xmax * u).toFixed(1)) + (i === 4 ? ' km/s' : '') : clockText(xmax * u).slice(2)
          ctx.fillText(tick, x(xmax * u), height - 4)
        }
      }
      if (index < 2) ctx.fillText('km', 24, height - 4)
      ctx.save()
      ctx.beginPath()
      ctx.rect(39, 10, w, h + 2)
      ctx.clip()
      function trace(value: (p: Sample) => number, color = cyan, secondary = false, dashed = false) {
        ctx.strokeStyle = color
        ctx.lineWidth = 1.6
        ctx.setLineDash(dashed ? [4, 3] : [])
        ctx.beginPath()
        for (const p of data) ctx.lineTo(x(index === 1 ? p.speedMps / 1000 : p.t), (secondary ? y2 : y)(value(p)))
        ctx.stroke()
      }
      if (index === 0) {
        ctx.fillStyle = '#b265fc44'
        for (const { startS, endS } of frame.extrema.blackoutSegments) ctx.fillRect(x(startS), 11, x(endS ?? frame.t) - x(startS), h)
        ctx.fillStyle = '#ffc271a0'
        for (const event of events) if (event.code !== 'BANK_REVERSAL') ctx.fillRect(x(event.t), 11, 1, h)
        trace(p => p.altitudeM / 1000)
      } else if (index === 1) {
        for (const { points, edge, color } of corridor) {
          ctx.fillStyle = color + '40'
          ctx.beginPath()
          ctx.moveTo(x(0), y(edge))
          for (const [v, km] of points) ctx.lineTo(x(v), y(km))
          ctx.lineTo(x(xmax), y(edge))
          ctx.fill()
        }
        trace(p => p.altitudeM / 1000)
      } else if (index === 2) {
        trace(p => p.gLoad)
        trace(p => p.heatFluxWpm2 / 1e6, gold, true)
      } else {
        trace(p => p.distanceToTargetKm, gold, true)
        trace(p => p.bankDeg)
        trace(p => p.bankCmdDeg, violet, false, true)
      }
      ctx.restore()
    })
  }
  return { element, update }
}
