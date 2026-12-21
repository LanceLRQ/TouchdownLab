import { canvasSurface } from './broadcastUi'

function formatTick(value: number): string {
  if (!Number.isFinite(value) || Math.abs(value) < 1e-6) return '0'
  if (Math.abs(value) >= 10_000) return `${Number((value / 1000).toPrecision(3))}k`
  return String(Number(value.toPrecision(3)))
}

type ChartLine = readonly (readonly [time: number, value: number])[]
export const CHART_COLORS = ['--brand', '--warn']
export function plotBroadcastChart(canvas: HTMLCanvasElement, lines: readonly ChartLine[], spark = false, tickLabel?: typeof formatTick) {
  if (typeof CanvasRenderingContext2D === 'undefined') return
  const surface = canvasSurface(canvas, spark ? 28 : 118)
  if (!surface) return
  const { ctx, width, height } = surface
  const style = getComputedStyle(canvas)
  const start = lines[0][0][0], end = lines[0].at(-1)![0]
  const left = spark ? 2 : tickLabel ? 48 : 42, right = width - (spark ? 2 : lines.length > 1 ? 42 : 6)
  const top = spark ? 2 : 9, bottom = height - (spark ? 2 : 20)
  ctx.font = '9px ' + style.getPropertyValue('--font-mono')
  if (!spark) {
    ctx.fillStyle = style.getPropertyValue('--ink-2')
    ctx.textAlign = 'left'
    ctx.fillText(start.toFixed(1) + ' s', left, height - 4)
    ctx.textAlign = 'right'
    ctx.fillText(end.toFixed(1) + ' s', right, height - 4)
    ctx.strokeStyle = style.getPropertyValue('--hair')
    for (let i = 0; i <= 4; i++) {
      const y = top + i * (bottom - top) / 4
      ctx.beginPath()
      ctx.moveTo(left, y)
      ctx.lineTo(right, y)
      ctx.stroke()
    }
  }
  lines.forEach((line, index) => {
    const values = line.map(p => p[1])
    const lo = Math.min(...values), hi = Math.max(...values)
    ctx.fillStyle = ctx.strokeStyle = style.getPropertyValue(CHART_COLORS[index])
    if (!spark) {
      ctx.textAlign = index ? 'left' : 'right'
      for (let i = 0; i <= 4; i++) {
        const tick = hi - i * (hi - lo) / 4
        if (hi === lo && i !== 2) continue
        ctx.fillText((tickLabel ?? formatTick)(tick), index ? right + 4 : left - 4, top + i * (bottom - top) / 4 + 3, index ? 34 : left - 8)
      }
    }
    ctx.lineWidth = 1.4
    ctx.beginPath()
    line.forEach(([time, value], i) => {
      const x = left + (time - start) / (end - start || 1) * (right - left)
      const y = hi === lo ? (top + bottom) / 2 : bottom - (value - lo) / (hi - lo) * (bottom - top)
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
      if (i === line.length - 1) ctx.fillRect(x - 1.5, y - 1.5, 3, 3)
    })
    ctx.stroke()
  })
}
