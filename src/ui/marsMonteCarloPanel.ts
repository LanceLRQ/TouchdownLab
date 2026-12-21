import type { MarsOutcome, MarsSimConfig } from '@/core/mars/types'
import { onLocaleChange, type BilingualText } from '@/i18n'
import type { MarsBatchRequest, runMarsMonteCarlo } from '@/sim/marsMonteCarlo'
import { broadcastButton, svg } from './broadcastUi'
import { createInfoModal } from './infoModal'
import { bindLocale, el, refreshLocalized } from './localizedDom'
import './monteCarloPanel.css'
import './skipReentryHud.css'

export const MARS_RESULTS: Record<MarsOutcome | 'TIMEOUT', BilingualText> = {
  SAFE_TOUCHDOWN: ['安全着陆', 'Safe touchdown'], HARD_LANDING: ['硬着陆', 'Hard landing'],
  TIP_OVER: ['着陆倾覆', 'Tip-over'], NOZZLE_STRIKE: ['喷管触地', 'Nozzle strike'],
  PROPELLANT_EXHAUSTED: ['推进剂耗尽', 'Propellant exhausted'], OVERLOAD_EXCEEDED: ['过载超限', 'Overload'],
  THERMAL_EXCEEDED: ['热载荷超限', 'Heat load exceeded'], CHUTE_SHRED: ['伞衣撕裂', 'Chute shredded'],
  LINE_TANGLE: ['伞绳缠绕', 'Line tangle'], BACKSHELL_COLLISION: ['背罩碰撞', 'Backshell collision'],
  NO_SAFE_SITE: ['无安全着陆点', 'No safe site'], TIMEOUT: ['超时', 'Timeout'],
}

export function createMarsMonteCarloPanel(replay: (config: MarsSimConfig) => void) {
  const modal = createInfoModal('ui-monte-carlo-modal', ['乌托邦平原 · 蒙特卡洛打靶', 'Utopia Planitia · Monte Carlo'],
    ['落点散布', 'Landing dispersion'], stop)
  modal.element.classList.add('skip-batch')
  const controls = el('div', 'tw2-actions')
  const count = el('select', 'ui-field__select')
  count.name = 'count'
  for (const n of [12, 32, 64]) count.append(el('option', '', String(n)))
  const seed = el('input', 'ui-field__number')
  Object.assign(seed, { type: 'number', name: 'seed', min: 0, max: 0xffffffff, step: 1, required: true })
  for (const [field, copy] of [[count, ['发数', 'Trials']], [seed, ['批次种子', 'Batch seed']]] as const) {
    const label = el('label')
    label.append(el('span', '', copy), field)
    controls.append(label)
  }
  const run = broadcastButton(['开始打靶', 'Run batch'], launch)
  run.classList.add('ui-button--primary')
  const cancel = broadcastButton(['取消', 'Cancel'], () => { stop(); bindLocale(status, ['已取消', 'Cancelled']) })
  const status = el('output')
  controls.append(run, cancel, status)
  const grid = el('div', 'ui-monte-carlo')
  const target = svg('svg', { class: 'skip-target', viewBox: '-132 -132 264 264', role: 'img' })
  bindLocale(target, ['乌托邦平原落点散布', 'Utopia Planitia dispersion'], 'aria-label')
  const statistics = el('dl', 'ui-monte-carlo__stats skip-statistics')
  const list = el('div', 'skip-runs')
  const column = el('div', 'ui-monte-carlo__column')
  column.append(statistics, list)
  grid.append(target, column)
  modal.body.append(controls, grid)
  let config: MarsSimConfig
  let worker: Worker | undefined

  function stop() {
    worker?.terminate()
    worker = undefined
    seed.disabled = count.disabled = run.disabled = false
    cancel.hidden = true
  }
  function launch() {
    if (!seed.reportValidity()) return
    draw()
    seed.disabled = count.disabled = run.disabled = true
    cancel.hidden = false
    bindLocale(status, ['计算中…', 'Computing…'])
    worker = new Worker(new URL('../sim/marsMonteCarloWorker.ts', import.meta.url), { type: 'module' })
    worker.onerror = () => { stop(); bindLocale(status, ['打靶失败，请重试', 'Batch failed. Retry.']) }
    worker.onmessage = (event: MessageEvent<ReturnType<typeof runMarsMonteCarlo>>) => {
      stop()
      draw(event.data)
    }
    worker.postMessage({ baseConfig: config, seed: seed.valueAsNumber, count: Number(count.value) } satisfies MarsBatchRequest)
  }
  function draw(result?: ReturnType<typeof runMarsMonteCarlo>) {
    const runs = result?.runs ?? [], stats = result?.summary
    bindLocale(status, stats ? [`已完成 ${stats.total} 发`, `${stats.total} trials complete`] : ['', ''])
    statistics.replaceChildren()
    function metric(label: BilingualText, value: string) {
      statistics.append(el('dt', '', label), el('dd', '', value))
    }
    metric(['成功率', 'Success'], stats ? (stats.successRate * 100).toFixed(1) + '%' : '—')
    metric(['CEP50', 'CEP50'], stats?.cep50M != null ? stats.cep50M.toFixed(1) + ' m' : '—')
    metric(['峰值过载', 'Peak load'], stats ? stats.peakGLoad.max.toFixed(2) + ' g' : '—')
    metric(['峰值热流', 'Peak heat flux'], stats ? (stats.peakHeatFluxWpm2.max / 1000).toFixed(1) + ' kW/m²' : '—')
    metric(['平均剩余推进剂', 'Mean propellant left'], stats ? stats.propellantRemainingKg.mean.toFixed(1) + ' kg' : '—')

    const limit = Math.max(1, ...runs.map(({ landingEnu: p }) => p ? Math.ceil(Math.hypot(p.x, p.y)) : 0))
    const scale = 112 / limit
    const north = svg('text', { x: 0, y: -119, fill: '#c4daef', 'text-anchor': 'middle' })
    north.textContent = 'N'
    const unit = svg('text', { x: 124, y: 124, fill: '#c4daef', 'text-anchor': 'end' })
    unit.textContent = limit + ' m'
    target.replaceChildren(svg('path', { d: 'M-116 0H116M0 -116V116', stroke: '#81aacc73' }),
      svg('circle', { r: 112, stroke: '#829db7', fill: '#829db70c' }), north, unit)
    if (stats?.cep50M != null) {
      target.append(svg('circle', { r: stats.cep50M * scale, stroke: '#54e2ff', fill: '#54e2ff0c' }))
      const key = svg('text', { x: -124, y: 124, fill: '#54e2ff' })
      key.textContent = 'CEP50'
      target.append(key)
    }
    list.replaceChildren()
    for (const { config, index, outcome, landingEnu: p } of runs) {
      const again = () => { modal.dismiss(); replay(config) }
      const [zh, en] = MARS_RESULTS[outcome]
      const prefix = '#' + index + ' · Seed ' + config.seed + ' · '
      const distance = p ? ' · ' + Math.hypot(p.x, p.y).toFixed(1) + ' m' : ''
      const copy: BilingualText = [prefix + zh + distance, prefix + en + distance]
      const row = broadcastButton(copy, again)
      row.dataset.trial = String(index)
      bindLocale(row, ['复现单发', 'Replay run'], 'title')
      list.append(row)
      if (!p) continue
      const point = svg('circle', { cx: p.x * scale, cy: -p.y * scale, r: 3, 'data-trial': index,
        fill: outcome === 'SAFE_TOUCHDOWN' ? '#90f6d4' : '#ff8368' })
      const title = svg('title')
      bindLocale(title, copy)
      point.append(title)
      point.addEventListener('click', again)
      target.append(point)
    }
  }
  count.onchange = seed.onchange = () => draw()
  modal.element.addEventListener('close', () => { if (!modal.element.open) stop() })
  const unsubscribe = onLocaleChange(() => refreshLocalized(modal.element))
  return { element: modal.element, dismiss: modal.dismiss,
    open(next: MarsSimConfig, trigger?: HTMLElement) {
      stop()
      config = next
      seed.value = String(config.seed)
      draw()
      modal.open(trigger)
    },
    dispose() { stop(); unsubscribe(); modal.dispose(); modal.element.remove() },
  }
}
