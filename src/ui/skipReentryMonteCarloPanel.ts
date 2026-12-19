import { SIZIWANG_LZ } from '@/core/reentry/change5Returner'
import type { SkipReentryConfig } from '@/core/reentry/types'
import { bi, onLocaleChange, type BilingualText } from '@/i18n'
import {
  skipReentryBatchTrials, startSkipReentryMonteCarlo, summarizeSkipReentryTrials, type SkipReentryTrialResult,
} from '@/sim/skipReentryMonteCarlo'
import { broadcastButton, svg } from './broadcastUi'
import { createInfoModal } from './infoModal'
import { bindLocale, el, refreshLocalized } from './localizedDom'
import { REENTRY_STARTS } from './skipReentryParamEditor'
import './monteCarloPanel.css'

export const REENTRY_RESULTS: Record<SkipReentryTrialResult['outcome'], BilingualText> = {
  SAFE_TOUCHDOWN: ['安全着陆', 'Safe touchdown'], HARD_LANDING: ['硬着陆', 'Hard landing'],
  THERMAL_EXCEEDED: ['热载荷超限', 'Heat load exceeded'], OVERLOAD_EXCEEDED: ['过载超限', 'Overload'],
  SKIP_ESCAPE: ['弹飞逃逸', 'Skip escape'], TIMEOUT: ['超时', 'Timeout'],
} as const

export function createSkipReentryMonteCarloPanel(replay: (config: SkipReentryConfig) => void) {
  const modal = createInfoModal('ui-monte-carlo-modal', ['四子王旗 · 蒙特卡洛打靶', 'Siziwang · Monte Carlo'],
    ['落点散布', 'Landing dispersion'], stop)
  modal.element.classList.add('skip-batch')
  const controls = el('div', 'tw2-actions')
  function select(copy: BilingualText, choices: Record<string, BilingualText>) {
    const field = el('label'), input = el('select', 'ui-field__select')
    for (const [value, text] of Object.entries(choices)) input.append(Object.assign(el('option', '', text), { value }))
    field.append(el('span', '', copy), input)
    controls.append(field)
    return input
  }
  const count = select(['发数', 'Trials'], { 12: ['12', '12'], 32: ['32', '32'], 64: ['64', '64'] })
  const start = select(['起点', 'Start'], REENTRY_STARTS)
  const run = broadcastButton(['开始打靶', 'Run batch'], launch)
  run.classList.add('ui-button--primary')
  const progress = el('output')
  controls.append(run, progress)
  const grid = el('div', 'ui-monte-carlo')
  const target = svg('svg', { viewBox: '-132 -132 264 264', class: 'skip-target' })
  bindLocale(target, ['四子王旗落点散布', 'Siziwang dispersion'], 'aria-label')
  const statistics = el('dl', 'skip-statistics')
  const list = el('div', 'skip-runs')
  const column = el('div', 'ui-monte-carlo__column')
  column.append(statistics, list)
  grid.append(target, column)
  modal.body.append(controls, grid)
  let cancel: (() => void) | undefined
  let config: SkipReentryConfig
  let results: SkipReentryTrialResult[] = []
  let failed = false
  function stop() {
    cancel?.()
    cancel = undefined
    run.disabled = count.disabled = start.disabled = false
  }
  count.onchange = start.onchange = () => {
    results = []
    failed = false
    draw()
  }
  function launch() {
    results = []
    failed = false
    run.disabled = count.disabled = start.disabled = true
    const trials = skipReentryBatchTrials({
      baseConfig: { ...config, startMode: start.value as SkipReentryConfig['startMode'] },
      seeds: Array.from({ length: Number(count.value) }, (_, i) => (config.seed + i) >>> 0),
    })
    draw()
    cancel = startSkipReentryMonteCarlo(trials,
      () => new Worker(new URL('../sim/skipReentryMonteCarloWorker.ts', import.meta.url), { type: 'module' }),
      result => {
        results.push(result)
        if (results.length === trials.length) stop()
        draw()
      }, () => { failed = true; stop(); draw() })
  }
  function draw() {
    results.sort((a, b) => a.index - b.index)
    const stats = summarizeSkipReentryTrials(results)
    progress.textContent = failed ? bi('打靶失败，请重试', 'Batch failed. Retry.') : stats.total + ' / ' + count.value
    const distance = (km: number | null) => km === null ? '—' : km.toFixed(2) + ' km'
    statistics.replaceChildren()
    function metric(name: string, value: string) {
      statistics.append(el('dt', '', name), el('dd', '', value))
    }
    metric('CEP50 / CEP90', distance(stats.cep50Km) + ' / ' + distance(stats.cep90Km))
    metric(bi('成功率', 'Success'), stats.total ? (stats.successRate * 100).toFixed(1) + '%' : '—')
    metric(bi('平均 / 最大过载', 'Mean / max load'), stats.total ? stats.peakGMean.toFixed(2) + ' / ' + stats.peakGMax.toFixed(2) + ' g' : '—')
    for (const key of Object.keys(stats.counts) as (keyof typeof stats.counts)[]) {
      if (key !== 'SAFE_TOUCHDOWN' && stats.counts[key]) metric(bi(...REENTRY_RESULTS[key]), String(stats.counts[key]))
    }
    const limit = Math.max(1, Math.ceil(Math.max(...results.map(r => r.landingErrorKm ?? 0))))
    const scale = 112 / limit
    const axis = svg('path', { d: 'M-116 0H116M0 -116V116', stroke: '#81aacc73' })
    const north = svg('text', { x: 0, y: -119, fill: '#c4daef', 'text-anchor': 'middle' })
    north.textContent = 'N'
    const unit = svg('text', { x: 124, y: 124, fill: '#c4daef', 'text-anchor': 'end' })
    unit.textContent = limit + ' km'
    target.replaceChildren(axis, north, unit)
    for (const [r, color] of [[limit, '#829db7'], [stats.cep90Km, '#ffba69'], [stats.cep50Km, '#54e2ff']] as const) {
      if (r !== null) target.append(svg('circle', { r: r * scale, stroke: color, fill: color + '0c' }))
    }
    for (const [text, y, fill] of [['CEP50', 107, '#54e2ff'], ['CEP90', 122, '#ffba69']] as const) {
      const key = svg('text', { x: -124, y, fill })
      key.textContent = text
      target.append(key)
    }
    list.replaceChildren()
    for (const result of results) {
      const copy = '#' + result.index + '  ·  ' + bi(...REENTRY_RESULTS[result.outcome]) + '  ·  ' +
        distance(result.landingErrorKm) + '  ·  ' + result.peakGLoad.toFixed(2) + ' g'
      const again = () => { modal.dismiss(); replay(result.config) }
      const row = broadcastButton([copy, copy], again)
      row.dataset.trial = String(result.index)
      row.title = bi('复现', 'Replay') + ' · Seed ' + result.config.seed
      list.append(row)
      if (!result.landing || result.landingErrorKm === null) continue
      const east = (result.landing.lonDeg - SIZIWANG_LZ.longitude) * Math.cos(SIZIWANG_LZ.latitude * Math.PI / 180)
      const angle = Math.atan2(result.landing.latDeg - SIZIWANG_LZ.latitude, east)
      const r = scale * result.landingErrorKm
      const dot = svg('circle', { cx: r * Math.cos(angle), cy: -r * Math.sin(angle), r: 3,
        fill: result.outcome === 'SAFE_TOUCHDOWN' ? '#90f6d4' : '#ff8368', 'data-trial': result.index })
      const title = svg('title')
      title.textContent = copy
      dot.append(title)
      dot.addEventListener('click', again)
      target.append(dot)
    }
  }
  const unsubscribe = onLocaleChange(() => { refreshLocalized(modal.element); if (modal.element.open) draw() })
  return { element: modal.element, dismiss: modal.dismiss,
    open(next: SkipReentryConfig, trigger?: HTMLElement) {
      config = next
      start.value = next.startMode
      failed = false
      results = []
      draw()
      modal.open(trigger)
    },
    dispose() { stop(); unsubscribe(); modal.dispose(); modal.element.remove() },
  }
}
