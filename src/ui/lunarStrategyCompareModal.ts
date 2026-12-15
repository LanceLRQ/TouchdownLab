import { LUNAR_STRATEGY_COLORS } from '@/core/lunar/lunarConstants'
import type { LunarSimConfig, LunarStrategyGhost } from '@/core/lunar/types'
import type { BilingualText } from '@/i18n'
import { LUNAR_OUTCOME_LABELS, type LunarSimulation } from '@/sim/lunarSimulation'
import { compareLunarStrategies, type LunarStrategyComparison } from '@/sim/lunarStrategyCompare'
import { broadcastButton, numberText } from './broadcastUi'
import { createInfoModal } from './infoModal'
import { bindLocale, el } from './localizedDom'
import { LUNAR_PRESET_LABELS, LUNAR_STRATEGY_LABELS } from './lunarLabels'

const title = ['算法对比', 'Compare HDA'] as const

function paintMap(canvas: HTMLCanvasElement, flight: Pick<LunarSimulation, 'terrain' | 'config'>, comparison: LunarStrategyComparison) {
  const ctx = typeof CanvasRenderingContext2D === 'undefined' ? null : canvas.getContext('2d')
  if (!ctx) return
  const scale = canvas.width / 70
  const center = canvas.width / 2
  for (let y = -70; y < 70; y++) {
    for (let x = -70; x < 70; x++) {
      const h = flight.terrain.heightAt(x / 2, y / 2)
      const shade = Math.round(63 + 24 * Math.tanh(h) + 65 * Math.tanh(3 * (h - flight.terrain.heightAt(x / 2 - .5, y / 2))))
      ctx.fillStyle = `rgb(${shade} ${shade + 8} ${shade + 16})`
      ctx.fillRect(center + x * scale / 2, center - (y + 1) * scale / 2, scale / 2, scale / 2)
    }
  }
  ctx.fillStyle = '#fff'
  ctx.fillRect(center - 12, center - 1, 24, 2)
  ctx.fillRect(center - 1, center - 12, 2, 24)
  comparison.results.forEach(({ path, strategy, landingPosition }, i) => {
    ctx.strokeStyle = ctx.fillStyle = LUNAR_STRATEGY_COLORS[strategy]
    ctx.lineWidth = strategy === flight.config.strategy ? 5 : 3
    ctx.beginPath()
    for (const { x, y } of path) ctx.lineTo(center + x * scale, center - y * scale)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(center + landingPosition.x * scale, center - landingPosition.y * scale, 6 + i * 5, 0, 2 * Math.PI)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(center + landingPosition.x * scale, center - landingPosition.y * scale, 3, 0, 2 * Math.PI)
    ctx.fill()
  })
}

export function createLunarStrategyCompareModal(run: (config: LunarSimConfig) => void,
  showGhosts: (ghosts: readonly LunarStrategyGhost[]) => void) {
  const modal = createInfoModal('lunar-compare', title, ['同地形避障结果', 'Same-terrain HDA results'])
  const context = el('div', 'lunar-compare-context')
  const note = el('small')
  const canvas = el('canvas')
  canvas.width = canvas.height = 560
  bindLocale(canvas, ['月面落点俯视图 ±35 m', 'Landing sites from above ±35 m'], 'aria-label')
  const table = el('table', 'lunar-candidates')
  bindLocale(table, title, 'aria-label')
  const header = table.createTHead().insertRow()
  for (const label of [
    ['算法', 'Strategy'], ['裁定', 'Outcome'], ['平移 m', 'Divert m'], ['耗油 kg', 'Fuel kg'],
    ['倾角 °', 'Tilt °'], ['净空 m', 'Clearance m'], ['特征', 'Feature'], ['操作', 'Action'],
  ] satisfies BilingualText[]) header.append(el('th', undefined, label))
  const rows = table.createTBody()
  const scroll = el('div', 'lunar-candidate-scroll')
  scroll.append(table)
  const loading = el('output', undefined, ['计算中…', 'Computing…'])
  let flight: Pick<LunarSimulation, 'terrain' | 'config'>
  let key = ''
  let comparison: LunarStrategyComparison | undefined
  let worker: Worker | undefined
  let ghosts: readonly LunarStrategyGhost[] = []

  function ghostToggle() {
    const label = el('label', 'lunar-ghost-toggle')
    const input = el('input')
    input.type = 'checkbox'
    input.onchange = () => {
      tools.input.checked = footer.input.checked = input.checked
      if (input.checked && !comparison) compute()
      else applyGhosts()
    }
    label.append(input, el('span', undefined, ['3D 视口叠加幽灵轨迹', 'Show 3D ghost trails']))
    return { label, input }
  }
  const tools = ghostToggle(), footer = ghostToggle()
  const map = el('figure')
  map.append(canvas, el('figcaption', undefined, ['东 / 北 · ±35 m', 'E / N · ±35 m']))
  modal.body.append(context, note, loading, map, scroll, footer.label)

  function applyGhosts() {
    ghosts = tools.input.checked && comparison ? comparison.results.map(row => ({
      strategy: row.strategy, path: row.path, landingPosition: row.landingPosition,
      outcome: row.outcome, active: row.strategy === flight.config.strategy,
    })) : []
    showGhosts(ghosts)
  }

  function populate(result: LunarStrategyComparison) {
    comparison = result
    bindLocale(header.cells[4], flight.config.profile === 'CE5_LUNAR_DESCENT' ? ['发射台倾角 °', 'Pad Tilt °'] : ['倾角 °', 'Tilt °'])
    loading.hidden = true
    map.hidden = scroll.hidden = false
    note.hidden = !result.profileNote
    if (result.profileNote) bindLocale(note, result.profileNote)
    rows.replaceChildren()
    for (const item of result.results) {
      const row = rows.insertRow()
      const name = row.insertCell()
      name.style.color = LUNAR_STRATEGY_COLORS[item.strategy]
      name.append(el('span', undefined, LUNAR_STRATEGY_LABELS[item.strategy]))
      if (item.strategy === flight.config.strategy) name.append(el('small', undefined, [' · 当前', ' · Current']))
      const verdict = el('span', 'lunar-verdict', item.outcome ? LUNAR_OUTCOME_LABELS[item.outcome] : ['超时', 'Time limit'])
      verdict.dataset.safe = String(item.outcome === 'SAFE_TOUCHDOWN')
      row.insertCell().append(verdict)
      for (const n of [item.divertM, item.fuelUsedKg, item.padTiltDeg ?? item.finalTiltDeg, item.minNozzleClearanceM]) {
        row.insertCell().textContent = numberText(n, 2)
      }
      const feature = row.insertCell()
      if (item.retargeted) bindLocale(feature, ['45 m 复扫改道', '45 m retarget'])
      else if (item.yawDeg) bindLocale(feature, [`偏航 ${item.yawDeg.toFixed(0)}°`, `Yaw ${item.yawDeg.toFixed(0)}°`])
      else feature.textContent = '—'
      row.insertCell().append(broadcastButton(['切此策略重跑', 'Run'], () => {
        modal.close()
        run({ ...flight.config, strategy: item.strategy })
      }))
    }
    paintMap(canvas, flight, result)
    if (tools.input.checked) applyGhosts()
  }

  function compute() {
    if (comparison || worker) return
    const { config } = flight
    if (typeof Worker === 'undefined') return populate(compareLunarStrategies(config))
    worker = new Worker(new URL('../sim/lunarStrategyCompareWorker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<LunarStrategyComparison>) => {
      worker?.terminate()
      worker = undefined
      populate(event.data)
    }
    worker.onerror = () => {
      worker?.terminate()
      worker = undefined
      populate(compareLunarStrategies(config))
    }
    worker.postMessage(config)
  }

  return {
    ...modal, tools: tools.label,
    hideGhosts() {
      worker?.terminate()
      worker = undefined
      tools.input.checked = footer.input.checked = false
      ghosts = []
    },
    get ghosts() { return ghosts },
    setFlight(next: LunarSimulation) {
      flight = { config: next.config, terrain: next.terrain }
      const { terrainPreset, seed, customObstacles, lidarNoiseSigmaM, profile, initialPropellantKg } = next.config
      const nextKey = JSON.stringify([profile, terrainPreset, seed, customObstacles, lidarNoiseSigmaM, profile === 'CE4_HOVER_HDA' ? initialPropellantKg : null])
      if (key === nextKey) {
        if (comparison) populate(comparison)
        return
      }
      key = nextKey
      worker?.terminate()
      worker = comparison = undefined
      ghosts = []
      tools.input.checked = footer.input.checked = false
      loading.hidden = false
      map.hidden = scroll.hidden = note.hidden = true
      context.replaceChildren(el('strong', undefined, LUNAR_PRESET_LABELS[terrainPreset]), el('span', undefined, 'Seed ' + seed),
        el('span', undefined, [`障碍 ${customObstacles.length}`, `Obstacles ${customObstacles.length}`]))
    },
    open(trigger?: HTMLElement) { modal.open(trigger); compute() },
    dispose() { worker?.terminate(); modal.dispose() },
  }
}
