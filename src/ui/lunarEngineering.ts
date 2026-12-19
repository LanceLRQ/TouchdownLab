import { computeLunarCommLink } from '@/core/lunar/lunarRelay'
import { CHANGE5_SPEC, lunarVehicleSpec } from '@/core/lunar/lunarVehicles'
import { LUNAR_MAIN_ENGINE } from '@/core/lunar/lunarConstants'
import type { LunarDecision, LunarRenderFrame, LunarSimConfig } from '@/core/lunar/types'
import { RAD } from '@/core/math'
import { bi, type BilingualText } from '@/i18n'
import type { TimelineAlarm } from '@/sim/alarmClock'
import type { AutoWarpSnapshot } from '@/sim/autoWarp'
import type { LunarSimulation } from '@/sim/lunarSimulation'
import { defaultLunarSimConfig } from '@/vehicle/change4'
import { createAlarmPanel } from './alarmPanel'
import { broadcastButton, clockText, reading, svg, numberText } from './broadcastUi'
import { X } from './icons'
import { bindLocale, el, setText } from './localizedDom'
import { createLunarCharts } from './lunarCharts'
import { createLunarExportButtons } from './lunarDecisionLogModal'
import { createLunarRadar } from './lunarHazardDock'
import { createAscentReadings, createRendezvousReadings, createPadReadings, nozzleSeverity } from './lunarInstruments'
import { createLunarParamEditor } from './lunarParamEditor'
import type { LunarHudCallbacks } from './lunarUi'
import './drawer.css'

const TABS = [['动力与机构', 'Propulsion'], ['避障与制导', 'Guidance'], ['飞行图表', 'Charts'], ['运行与调参', 'Settings']] as const

export function createLunarEngineering(id: string, callbacks: LunarHudCallbacks,
  getFlight: () => LunarSimulation | undefined, onClose: () => void, openLog: (trigger: HTMLElement) => void,
  requestRestart: (trigger: HTMLElement, config: LunarSimConfig, defaults?: boolean) => void, view: HTMLElement,
  sound: HTMLElement, compare: HTMLButtonElement) {
  const element = el('aside', 'ui-drawer lunar-drawer')
  element.id = id
  element.hidden = true
  bindLocale(element, ['工程数据面板', 'Engineering panel'], 'aria-label')
  const close = broadcastButton(['关闭工程数据面板', 'Close engineering panel'], onClose, X, true)
  close.classList.add('ui-drawer__close', 'lunar-drawer__close')
  const tabBar = el('div', 'ui-drawer__tabs lunar-tabs')
  tabBar.setAttribute('role', 'tablist')
  bindLocale(tabBar, ['工程数据面板', 'Engineering panel'], 'aria-label')
  let tab = 0
  const panes = TABS.map((_, i) => {
    const pane = el('section', 'tw2-pane lunar-pane')
    pane.id = id + '-pane-' + i
    pane.setAttribute('role', 'tabpanel')
    pane.setAttribute('aria-labelledby', id + '-tab-' + i)
    pane.tabIndex = 0
    pane.hidden = i !== 0
    return pane
  })
  const tabs = TABS.map((label, i) => {
    const button = broadcastButton(label, () => {
      tab = i
      tabs.forEach((item, index) => {
        item.setAttribute('aria-selected', String(index === i))
        item.tabIndex = index === i ? 0 : -1
        panes[index]!.hidden = index !== i
      })
      panes[i].scrollTop = 0
      update(true)
    })
    button.classList.add('ui-drawer__tab')
    button.id = id + '-tab-' + i
    button.setAttribute('role', 'tab')
    button.setAttribute('aria-selected', String(i === 0))
    button.setAttribute('aria-controls', panes[i]!.id)
    button.tabIndex = i === 0 ? 0 : -1
    button.onkeydown = event => {
      const next = ({ ArrowRight: (i + 1) % TABS.length, ArrowLeft: (i + TABS.length - 1) % TABS.length,
        Home: 0, End: TABS.length - 1 } as Record<string, number>)[event.key]
      if (next === undefined) return
      event.preventDefault()
      tabs[next]!.click()
      tabs[next]!.focus()
    }
    tabBar.append(button)
    return button
  })
  element.append(close, tabBar, ...panes)


  const power = el('div', 'tw2-engineering-values')
  function gauge(label: BilingualText, unit: string, max: number) {
    const { value, cell } = reading(power, label, unit)
    const bar = el('progress')
    bindLocale(bar, label, 'aria-label')
    bar.max = max
    cell.append(bar)
    return { value, cell, bar, unit: cell.querySelector('.tw2-unit')! }
  }
  const thrust = gauge(['主发推力', 'Main thrust'], '/ 7500 N', LUNAR_MAIN_ENGINE.maxN)
  const throttle = gauge(['节流', 'Throttle'], '%', 100)
  const fuel = gauge(['推进剂余量', 'Propellant'], 'kg', 1)
  const legs = [1, 2, 3, 4].map(i => gauge([`着陆腿 ${i}`, `Leg ${i}`], 'cm', 1))
  const clearance = reading(power, ['喷管净空', 'Nozzle clearance'], 'm')
  const relay = reading(power, ['鹊桥中继', 'Queqiao relay'], '')
  relay.cell.classList.add('lunar-relay-reading')
  const updatePad = createPadReadings(power)
  const layout = el('div', 'tw2-nozzle-diagram lunar-rcs')
  const vectors = (['y', 'z'] as const).map(axis => {
    const side = axis === 'z'
    const title: BilingualText = side ? ['RCS 侧视 · XZ', 'RCS side · XZ'] : ['RCS 俯视 · XY', 'RCS top · XY']
    const face = svg('svg', { viewBox: '0 0 304 124', role: 'img' })
    bindLocale(face, title, 'aria-label')
    const caption = svg('text', { x: 152, y: 14, class: 'tw2-projection' })
    bindLocale(caption, title)
    const bus = svg('path', { class: 'tw2-projection__bus', d: side
      ? 'M126 51H178V79H126Z M126 67L109 98H100 M178 67L195 98H204 M147 79L143 90H161L157 79'
      : 'M129 44H175V90H129Z M129 44L115 30 M175 44L189 30 M129 90L115 104 M175 90L189 104' })
    const arrow = svg('path', { class: 'lunar-rcs__arrow', 'data-axis': axis })
    const value = svg('text', { x: 152, y: 117, class: 'tw2-projection' })
    face.append(caption, svg('path', { class: 'tw2-projection__axis', d: 'M50 67H254 M152 20V104' }), bus, arrow, value)
    layout.append(face)
    return { arrow, value, axis }
  })
  panes[0].append(power, layout)

  const radar = createLunarRadar(false, callbacks)
  const table = el('table', 'lunar-candidates')
  table.append(el('caption', undefined, ['前三候选落点', 'Top three landing sites']))
  const headings = el('tr')
  for (const copy of [
    ['东 / 北 (m)', 'E / N (m)'], ['坡度', 'Slope'], ['粗糙', 'Rough.'], ['裕度', 'Margin'],
    ['推进剂', 'Fuel'], ['偏航', 'Yaw'], ['代价', 'Cost'],
  ] satisfies BilingualText[]) {
    const cell = el('th', undefined, copy)
    cell.scope = 'col'; headings.append(cell)
  }
  table.createTHead().append(headings)
  const tableBody = table.createTBody()
  const scroll = el('div', 'lunar-candidate-scroll')
  scroll.append(table)
  const log = el('ol', 'tw2-log lunar-log')
  log.setAttribute('role', 'log')
  bindLocale(log, ['最近制导决策', 'Recent guidance decisions'], 'aria-label')
  const logButton = broadcastButton(['展开完整决策日志', 'Open full decision log'], () => openLog(logButton))
  logButton.setAttribute('aria-keyshortcuts', 'L')
  logButton.setAttribute('aria-haspopup', 'dialog')
  const ascent = createAscentReadings('guidance')
  const docking = createRendezvousReadings('guidance')
  panes[1]!.append(ascent.element, docking.element, radar.element, scroll, compare, log, logButton)

  const charts = createLunarCharts()
  const exportCard = el('section', 'tw2-card tw2-export')
  const count = el('output')
  exportCard.append(el('h3', undefined, ['飞行遥测导出', 'Flight telemetry export']), count, createLunarExportButtons(getFlight))
  panes[2]!.append(charts.element, exportCard)
  const alarmsPanel = createAlarmPanel(callbacks.alarms, callbacks.autoWarp)
  let original: LunarSimConfig | undefined
  let draft: LunarSimConfig
  const editor = createLunarParamEditor(patch => {
    draft = { ...draft, ...patch }
    if (patch.manualSitePick !== undefined && !editor.manual.disabled) callbacks.onToggleManualMode?.(patch.manualSitePick)
    apply.disabled = false
  })
  const apply = broadcastButton(['应用并重跑', 'Apply and rerun'], () => requestRestart(apply, draft))
  const reset = broadcastButton(['复位重跑', 'Reset and rerun'], () => requestRestart(reset, defaultLunarSimConfig(draft.profile), true))
  const obstacle = broadcastButton(['布放月面障碍', 'Place lunar obstacles'], () => callbacks.onObstacleEditor(obstacle))
  for (const item of [apply, reset, obstacle]) item.setAttribute('aria-haspopup', 'dialog')
  const actions = el('div', 'tw2-actions')
  actions.append(apply, reset, obstacle)
  panes[3].append(alarmsPanel.element, el('h3', undefined, ['关键参数', 'Mission parameters']), editor.element, actions,
    el('h3', undefined, ['视图与音效', 'View and sound']), view, sound)
  let lastEvent: LunarDecision | undefined
  let lastSelection: LunarSimulation['selection']
  let latestAlarms: readonly TimelineAlarm[] = []
  let latestAutoWarp: AutoWarpSnapshot | undefined

  function paintCandidates(selection: LunarSimulation['selection']) {
    tableBody.replaceChildren()
    for (const candidate of selection?.candidates.slice(0, 3) ?? []) {
      const row = tableBody.insertRow()
      for (const value of [
        `${candidate.x.toFixed(1)} / ${candidate.y.toFixed(1)}`, (candidate.slopeRad * 180 / Math.PI).toFixed(1) + '°',
        candidate.roughnessM.toFixed(2), candidate.marginM.toFixed(1), candidate.fuelKg.toFixed(1),
        (candidate.yawRad * 180 / Math.PI).toFixed(0) + '°', candidate.cost.toFixed(2),
      ]) row.insertCell().textContent = value
    }
  }

  function update(force = false, alarms?: readonly TimelineAlarm[], autoWarp?: AutoWarpSnapshot, frame?: LunarRenderFrame) {
    if (alarms) {
      latestAlarms = alarms
      latestAutoWarp = autoWarp
    }
    const flight = getFlight()
    if (!flight || element.hidden) return
    const { state, config, selection, events, telemetry } = flight
    const current = frame ?? flight.frame
    const ascending = !!current.ascent
    const orbiting = !!current.rendezvous
    const detached = ascending || orbiting
    if (force || element.dataset.ascent !== String(ascending) || element.dataset.docking !== String(orbiting)) {
      element.dataset.ascent = String(ascending)
      element.dataset.docking = String(orbiting)
      docking.element.hidden = !orbiting
      throttle.cell.hidden = thrust.cell.hidden = relay.cell.hidden = orbiting
      bindLocale(tabs[1], orbiting ? ['交会制导', 'Rendezvous'] : ascending ? ['起飞制导', 'Ascent guidance'] : TABS[1])
      radar.element.hidden = scroll.hidden = compare.hidden = obstacle.hidden = clearance.cell.hidden = detached
      for (const leg of legs) leg.cell.hidden = detached
      ascent.element.hidden = !ascending
      thrust.bar.max = ascending ? CHANGE5_SPEC.ascender.engine.thrustN : LUNAR_MAIN_ENGINE.maxN
      setText(thrust.unit, '/ ' + thrust.bar.max + ' N')
    }
    if (tab === 0) {
      const spec = lunarVehicleSpec(current.vehicle ?? 'CHANGE4')
      const link = computeLunarCommLink(spec.id, current, state)
      updatePad(current)
      setText(relay.cell.querySelector('.tw2-caption span')!, link.mode === 'DIRECT_DSN'
        ? bi('深空网直连', 'Direct DSN') + ' · ' + bi(...link.station) : bi('鹊桥中继', 'Queqiao relay'))
      setText(relay.value, link.status + ' · ' + link.rttS.toFixed(2) + ' s · ' + link.signalDbm.toFixed(0) + ' dBm')
      const percent = state.thrustN * 100 / thrust.bar.max
      fuel.bar.max = detached && config.profile === 'CE5_FULL_MISSION' ? CHANGE5_SPEC.ascender.initialPropellantKg : config.initialPropellantKg
      for (const [gauge, value, digits] of [[thrust, state.thrustN, 0], [throttle, percent, 1], [fuel, state.propellantKg, 2]] as const) {
        setText(gauge.value, numberText(value, digits))
        gauge.bar.value = value
      }
      if (!detached) legs.forEach((leg, i) => {
        leg.bar.max = spec.legStrokeM * 100
        setText(leg.unit, '/ ' + Math.round(leg.bar.max) + ' cm')
        leg.bar.value = state.legs[i].compressionM * 100
        setText(leg.value, numberText(leg.bar.value, 1))
      })
      setText(clearance.value, numberText(state.nozzleClearanceM, 2))
      clearance.cell.dataset.severity = nozzleSeverity(state.nozzleClearanceM)
      for (const { arrow, value, axis } of vectors) {
        const { x, [axis]: y } = state.rcsTorqueNm
        const length = Math.hypot(x, y) / (detached ? CHANGE5_SPEC.ascender.rcs.maxTorqueNm : spec.rcs.maxTorqueNm) * 46
        arrow.setAttribute('transform', `translate(152 67) rotate(${Math.atan2(-y, x) * RAD})`)
        arrow.setAttribute('d', length < .1 ? '' : `M0 0H${length}l-5 -3m5 3l-5 3`)
        setText(value, `X ${numberText(x, 1)} · ${axis.toUpperCase()} ${numberText(y, 1)} N·m`)
      }
    } else if (tab === 1) {
      if (current.rendezvous) docking.update(state, current.rendezvous)
      else if (current.ascent) ascent.update(state, current.ascent)
      else radar.update(flight, current, force)
      scroll.hidden = detached || !!current.manualSite?.awaiting && !current.manualSite.showAiHint
      if (force || lastSelection !== selection) {
        lastSelection = selection
        paintCandidates(selection)
      }
      if (force || lastEvent !== events.at(-1)) {
        lastEvent = events.at(-1)
        log.replaceChildren(...events.slice(-8).reverse().map(e => el('li', undefined, clockText(e.t) + ' ' + bi(...e.reason))))
      }
    } else if (tab === 2) {
      charts.update(telemetry, force || !!flight.outcome)
      setText(count, bi(`采样 ${telemetry.length} · 决策 ${events.length}`, `Samples ${telemetry.length} · Decisions ${events.length}`))
    } else {
      alarmsPanel.update(latestAlarms, state.t, latestAutoWarp)
      if (original !== config) {
        original = draft = config
        editor.update(config)
        apply.disabled = true
      }
      editor.manualRow.hidden = detached
      editor.manual.disabled = !!current.hazardMap && !current.manualSite?.awaiting
      if (editor.manual.checked !== flight.manualSite.enabled) {
        editor.manual.checked = flight.manualSite.enabled
        draft = { ...draft, manualSitePick: editor.manual.checked }
      }
    }
  }
  return { element, update, refreshLocale: alarmsPanel.refreshLocale,
    openAnalysis() { tabs[1].click(); tabs[1].focus({ preventScroll: true }) } }
}
