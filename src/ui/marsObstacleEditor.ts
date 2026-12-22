import { generateMarsObstacles, MarsTerrainField, type MarsHazardMap, type MarsObstacle, type MarsSimConfig } from '@/core/mars'
import { clamp } from '@/core/math'
import { onLocaleChange } from '@/i18n'
import { broadcastButton as button } from './broadcastUi'
import { createInfoModal } from './infoModal'
import { bindLocale, el, refreshLocalized } from './localizedDom'
import './lunarObstacleEditor.css'

const span = 60, scale = 6

export function createMarsObstacleEditor(onApply: (obstacles: readonly MarsObstacle[]) => void) {
  const modal = createInfoModal('mars-obstacle-editor', ['乌托邦平原布障', 'Utopia Planitia obstacles'],
    ['60 m × 60 m 火面靶区', '60 m × 60 m landing zone'])
  modal.element.classList.add('lunar-obstacle-editor')
  modal.element.style.setProperty('--brand', '#e47244')
  const unsubscribe = onLocaleChange(() => refreshLocalized(modal.element))
  const controls = el('div', 'lunar-obstacle-editor__controls')
  const kind = el('select', 'ui-field__select')
  const rock = el('option', '', ['玄武岩块', 'Basalt boulder'])
  rock.value = 'BOULDER'
  const crater = el('option', '', ['浅撞击坑', 'Shallow crater'])
  crater.value = 'CRATER'
  const erase = el('option', '', ['移除障碍', 'Erase'])
  erase.value = 'ERASE'
  kind.append(rock, crater, erase)
  const size = el('select', 'ui-field__select')
  size.append(el('option', '', ['小', 'Small']), el('option', '', ['中', 'Medium']), el('option', '', ['大', 'Large']))
  size.selectedIndex = 1
  kind.onchange = () => { size.disabled = kind.value === 'ERASE' }
  bindLocale(kind, ['障碍类型', 'Obstacle type'], 'aria-label')
  bindLocale(size, ['尺寸', 'Size'], 'aria-label')
  controls.append(kind, size)

  const map = el('canvas', 'lunar-obstacle-editor__map')
  map.width = map.height = span * scale
  map.tabIndex = 0
  bindLocale(map, ['火面俯视图。方向键移动，Enter 布放，Delete 移除。',
    'Terrain map. Arrow keys move, Enter places, Delete removes.'], 'aria-label')
  const position = el('output', 'lunar-obstacle-editor__position')
  const count = el('output', 'lunar-obstacle-editor__status')
  const base = el('canvas')
  base.width = base.height = span * 2
  let config: MarsSimConfig
  let draft: MarsObstacle[] = []
  let center = { x: 0, y: 0 }, scanRadius = 0
  let generation = 0, serial = 0, x = 0, y = 0
  const limit = (v: number) => clamp(Math.round(v * 2) / 2, -span / 2, span / 2)

  function draw(changed = false) {
    position.value = `E ${(center.x + x).toFixed(1)} m · N ${(center.y + y).toFixed(1)} m`
    if (changed) bindLocale(count, [
      `${draft.length} 个自定义障碍 · ${scanRadius ? '虚线为精扫范围' : '未到达精扫，显示原点附近'}`,
      `${draft.length} custom obstacles · ${scanRadius ? 'Dashed line marks the fine scan' : 'No fine scan, showing origin'}`,
    ])
    const ctx = typeof CanvasRenderingContext2D === 'undefined' ? null : map.getContext('2d')
    if (!ctx) return
    if (changed) {
      // 与激光雷达共用 0.5 m 采样间距，只在地形变化时重绘底图。
      const terrain = new MarsTerrainField({ ...config, customObstacles: draft })
      const datum = terrain.heightAt(center.x, center.y)
      const layer = base.getContext('2d')!
      for (let j = 0; j < base.height; j++) {
        const north = center.y + (span - j) / 2
        let prev = terrain.heightAt(center.x - span / 2, north)
        for (let i = 0; i < base.width; i++) {
          const h = terrain.heightAt(center.x + (i - span) / 2, north)
          layer.fillStyle = `hsl(19 46% ${clamp(37 + (h - datum) * 12 + (h - prev) * 54, 10, 78)}%)`
          layer.fillRect(i, j, 1, 1)
          prev = h
        }
      }
    }
    ctx.drawImage(base, 0, 0, map.width, map.height)
    const mid = map.width / 2, r = scanRadius * scale
    ctx.strokeStyle = '#ffffff9c'
    ctx.setLineDash([5, 5])
    if (r) ctx.strokeRect(mid - r, mid - r, 2 * r, 2 * r)
    ctx.setLineDash([])
    for (const obstacle of draft) {
      ctx.strokeStyle = obstacle.kind === 'CRATER' ? '#72e7ff' : '#ffd584'
      ctx.beginPath()
      ctx.arc(mid + (obstacle.x - center.x) * scale, mid - (obstacle.y - center.y) * scale, obstacle.radiusM * scale, 0, Math.PI * 2)
      ctx.stroke()
    }
    const u = mid + x * scale, v = mid - y * scale
    ctx.fillStyle = '#fff'
    ctx.fillRect(u - 6, v - 1, 12, 2)
    ctx.fillRect(u - 1, v - 6, 2, 12)
  }

  function place(remove = false) {
    if (remove || kind.value === 'ERASE') {
      let nearest = -1, distance = Infinity
      for (const [i, o] of draft.entries()) {
        const d = Math.hypot(o.x - center.x - x, o.y - center.y - y)
        if (d <= Math.max(1, o.radiusM) && d <= distance) { nearest = i; distance = d }
      }
      if (nearest >= 0) draft.splice(nearest, 1)
    } else {
      const crater = kind.value === 'CRATER'
      const radiusM = (crater ? [2.5, 4, 6] : [.45, .8, 1.4])[size.selectedIndex]
      let id: string
      do { id = 'custom-' + ++serial } while (draft.some(o => o.id === id))
      draft.push({ id, kind: crater ? 'CRATER' : 'BOULDER', x: center.x + x, y: center.y + y,
        radiusM, heightM: radiusM * (crater ? .14 : .95) })
    }
    draw(true)
  }
  function pointAt(event: PointerEvent) {
    const rect = map.getBoundingClientRect()
    x = limit(((event.clientX - rect.left) / rect.width - .5) * span)
    y = limit((.5 - (event.clientY - rect.top) / rect.height) * span)
  }
  map.oncontextmenu = event => event.preventDefault()
  map.onpointermove = event => { pointAt(event); draw() }
  map.onpointerdown = event => {
    if (event.button !== 0 && event.button !== 2) return
    map.focus()
    pointAt(event)
    place(event.button === 2)
  }
  map.onkeydown = event => {
    const step = event.shiftKey ? 5 : .5
    if (event.key === 'Enter' || event.key === ' ') place()
    else if (event.key === 'Delete' || event.key === 'Backspace') place(true)
    else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') y = limit(y + (event.key === 'ArrowUp' ? step : -step))
    else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') x = limit(x + (event.key === 'ArrowRight' ? step : -step))
    else return
    event.preventDefault()
    event.stopPropagation()
    draw()
  }
  const actions = el('div', 'lunar-obstacle-editor__actions')
  const apply = button(['应用并重跑', 'Apply and restart'], () => { modal.dismiss(); onApply(draft) })
  apply.classList.add('ui-button--primary')
  actions.append(button(['自动随机', 'Auto-Randomize'], () => {
    draft = generateMarsObstacles(config.seed + ++generation, 16, center, scanRadius || 25)
    draw(true)
  }), button(['清空自定义', 'Clear custom'], () => { draft = []; draw(true) }), apply)
  modal.body.append(controls, map, position, actions, count)
  return { element: modal.element, dismiss: modal.dismiss,
    open(next: MarsSimConfig, trigger?: HTMLElement, grid?: MarsHazardMap) {
      config = next
      scanRadius = grid ? (grid.width - 1) * grid.spacingM / 2 : 0
      center = grid ? { x: grid.originX + scanRadius, y: grid.originY + scanRadius } : { x: 0, y: 0 }
      draft = [...next.customObstacles]
      serial = x = y = 0
      draw(true)
      modal.open(trigger)
    },
    dispose() { unsubscribe(); modal.dispose(); modal.element.remove() },
  }
}
