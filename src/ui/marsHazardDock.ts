import type { MarsCoarseMap, MarsHazardMap, MarsRenderFrame } from '@/core/mars/types'
import { bi } from '@/i18n'
import { ChevronDown, createIcon } from './icons'
import { bindLocale, el, setText } from './localizedDom'
import './asteroidCompareDock.css'

export function createMarsHazardDock(onPick?: (x: number, y: number) => void, onHover = onPick) {
  const element = el('details', 'tw2-pip lunar-hazard-dock mars-hazard-dock')
  element.id = 'mars-hazard-dock'
  const summary = el('summary', 'tw2-pip__summary')
  summary.append(el('span', '', ['避障监视小窗', 'Hazard monitor']), createIcon(ChevronDown, { size: 13 }))
  const radar = el('div', 'lunar-radar')
  const canvas = el('canvas', 'lunar-radar__canvas')
  canvas.setAttribute('role', 'img')
  bindLocale(canvas, ['安全地形热力图', 'Terrain safety heatmap'], 'aria-label')
  const pending = el('div', 'lunar-radar__pending')
  const legend = el('div', 'lunar-radar__legend')
  radar.append(canvas, pending, legend)
  element.append(summary, radar)
  const terrain = el('canvas')
  const size = canvas.width = canvas.height = terrain.width = terrain.height = 480
  let cached: MarsHazardMap | MarsCoarseMap | undefined
  let frame: MarsRenderFrame | undefined
  function pointAt(event: MouseEvent) {
    if (!frame?.hazardMap || frame.manualSite.status !== 'AWAITING' || !onPick) return
    const { originX, originY, spacingM, width, height } = frame.hazardMap
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const col = Math.floor((event.clientX - rect.left) / rect.width * width)
    const row = height - 1 - Math.floor((event.clientY - rect.top) / rect.height * height)
    if (col < 0 || col >= width || row < 0 || row >= height) return
    const x = originX + col * spacingM, y = originY + row * spacingM
    if (event.type === 'click') onPick(x, y)
    else onHover?.(x, y)
  }
  canvas.onpointermove = canvas.onclick = pointAt

  function draw() {
    if (!frame || !element.open || element.hidden) return
    const map = frame.hazardMap ?? frame.coarseMap
    const awaiting = frame.manualSite.status === 'AWAITING'
    element.classList.toggle('is-selecting', awaiting)
    canvas.style.cursor = awaiting ? 'crosshair' : ''
    canvas.hidden = legend.hidden = !map
    pending.hidden = !!map
    if (!map) {
      setText(pending, frame.scanProgress > 0 ? 'LiDAR · ' + Math.round(frame.scanProgress * 100) + '%'
        : bi('等待 100 m 激光扫描', 'Awaiting 100 m LiDAR'))
      return
    }
    const { width, height, originX, originY, spacingM, safe, elevation } = map
    const zone = frame.backshellExclusion ?? map.backshellExclusion
    const lander = frame.positionEnu
    const target = frame.hazardMap ? frame.manualSite.preview?.candidate ?? frame.target : frame.coarseTarget
    const hint = awaiting && frame.manualSite.showAiHint ? frame.manualSite.aiTarget : undefined
    const step = size / width
    const px = (x: number) => ((x - originX) / spacingM + .5) * step
    const py = (y: number) => (height - .5 - (y - originY) / spacingM) * step
    const dx = zone ? px(zone.x) - size / 2 : 0, dy = zone ? py(zone.y) - size / 2 : 0
    const radius = zone ? zone.radiusM * step / spacingM : 0
    const outside = Math.hypot(Math.max(0, Math.abs(dx) - size / 2), Math.max(0, Math.abs(dy) - size / 2)) > radius
    const sensor = !frame.hazardMap ? bi('800 m 光学', '800 m optical') :
      frame.hazardMap.binocularBackup ? bi('100 m 双目备份', '100 m stereo backup') : '100 m LiDAR'
    const notes = [sensor, bi('绿色安全', 'Green safe')]
    if (hint) notes.push('AI · E ' + hint.x.toFixed(1) + ' N ' + hint.y.toFixed(1))
    if (target) notes.push(bi('◎ 靶点', '◎ Target'))
    if (zone) notes.push(bi('背罩禁区 ', 'Backshell zone ') + (outside ? bi('图外 ', 'off-map ') : '') +
      Math.round(Math.hypot(zone.x - lander.x, zone.y - lander.y)) + ' m')
    setText(legend, notes.join(' · '))
    const ctx = typeof CanvasRenderingContext2D === 'undefined' ? null : canvas.getContext('2d')
    if (!ctx) return
    // DEM 不随平台运动变化。每次扫描只栅格化一次，其余帧只更新准星、靶标和背罩禁区。
    if (cached !== map) {
      const layer = terrain.getContext('2d')!
      const min = Math.min(...elevation), range = Math.max(.01, Math.max(...elevation) - min)
      for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
        const i = row * width + col
        const lightness = Math.round(22 + 28 * (elevation[i] - min) / range)
        layer.fillStyle = 'hsl(' + (safe[i] ? 158 : 14) + ' 57% ' + lightness + '%)'
        layer.fillRect(Math.floor(col * step), Math.floor((height - 1 - row) * step), Math.ceil(step), Math.ceil(step))
      }
      cached = map
    }
    ctx.drawImage(terrain, 0, 0)
    if (zone) {
      // 背罩常在 50 m 扫描区外数百米，此时仅在边缘标方向，完整比例见地面航迹图。
      const scale = outside ? (size / 2 - 24) / Math.max(Math.abs(dx), Math.abs(dy)) : 1
      ctx.beginPath()
      ctx.arc(size / 2 + dx * scale, size / 2 + dy * scale, outside ? 18 : radius, 0, 2 * Math.PI)
      ctx.fillStyle = '#ff28284a'
      ctx.fill()
      ctx.setLineDash([10, 6])
      ctx.strokeStyle = '#320915'
      ctx.lineWidth = 10
      ctx.stroke()
      ctx.strokeStyle = '#ff443f'
      ctx.lineWidth = 6
      ctx.stroke()
      ctx.setLineDash([])
    }
    ctx.lineWidth = 4
    if (awaiting) {
      const reach = frame.manualSite.preview?.reachableRadiusM
      if (reach && reach < width * spacingM) {
        ctx.beginPath()
        ctx.strokeStyle = '#ffffffaa'
        ctx.setLineDash([8, 6])
        ctx.arc(px(lander.x), py(lander.y), reach * step / spacingM, 0, 2 * Math.PI)
        ctx.stroke()
        ctx.setLineDash([])
      }
      if (hint) {
        ctx.beginPath()
        ctx.strokeStyle = '#58e5ff'
        ctx.arc(px(hint.x), py(hint.y), 23, 0, 2 * Math.PI)
        ctx.stroke()
      }
    }
    if (target) {
      ctx.beginPath()
      ctx.strokeStyle = '#ffcf65'
      ctx.arc(px(target.x), py(target.y), 15, 0, 2 * Math.PI)
      ctx.stroke()
    }
    const x = px(lander.x), y = py(lander.y)
    ctx.beginPath()
    ctx.strokeStyle = '#f2fbff'
    ctx.moveTo(x - 11, y)
    ctx.lineTo(x + 11, y)
    ctx.moveTo(x, y - 11)
    ctx.lineTo(x, y + 11)
    ctx.stroke()
  }
  element.addEventListener('toggle', draw)
  return { element, reset() { frame = cached = undefined }, update(next: MarsRenderFrame) { frame = next; draw() } }
}
