import type { KeyboardAction, KeybindingStore } from '@/app/keybindings'
import { CHANGE5_RETURNER_SPEC as spec } from '@/core/reentry/change5Returner'
import type { SkipReentryConfig, SkipReentryPhase, SkipReentryRenderFrame } from '@/core/reentry/types'
import { bi, onLocaleChange, type BilingualText } from '@/i18n'
import type { SkipReentryCameraMode } from '@/render/reentry/skipReentryCameras'
import type { TimelineAlarm } from '@/sim/alarmClock'
import type { AutoWarpSnapshot } from '@/sim/autoWarp'
import type { createSkipReentrySimulation } from '@/sim/skipReentrySimulation'
import { createAlarmPanel, type AlarmCallbacks } from './alarmPanel'
import { createAlarmToast, type AutoWarpCallbacks } from './autoWarpControls'
import { createBroadcastEventArc, type BroadcastEvent } from './broadcastEventArc'
import { createBroadcastHeader } from './broadcastHeader'
import { createBroadcastPlayback } from './broadcastPlayback'
import { broadcastButton as button, clockText, numberText, reading } from './broadcastUi'
import { createHudVisibility } from './hudVisibility'
import {
  ChevronDown, ChevronUp, createIcon, Crosshair, Eye, FileText, Moon, PanelLeft,
  SlidersHorizontal, Sparkles, Volume2, VolumeX, X,
} from './icons'
import { createInfoModal } from './infoModal'
import { bindLocale, el, refreshLocalized, setText } from './localizedDom'
import { createSkipProfileInset, createSkipTabs } from './skipProfileInset'
import { createLunarControlHud } from './lunarControlHud'
import { createSkipInstruments } from './skipReentryInstruments'
import { attachTooltip } from './tooltip'
import { createSkipExportButtons, createSkipReentryCharts } from './skipReentryCharts'
import { REENTRY_RESULTS } from './skipReentryMonteCarloPanel'
import { createSkipReentryParamEditor } from './skipReentryParamEditor'
import './asteroidHud.css'
import './lunarHud.css'
import './skipReentryHud.css'

export const REENTRY_SPEEDS: readonly number[] = [.25, .5, 1, 2, 4, 8, 16, 32, 64]
export const REENTRY_MILESTONES = [
  ['SEPARATION', ['分离', 'Separation'], 'separationS'],
  ['AVOIDANCE_BURN', ['规避', 'Avoidance'], 'avoidanceBurnS'],
  ['ENTRY_INTERFACE', ['120 km EI', '120 km EI'], 'entryInterfaceS'],
  ['FIRST_DIP', ['首谷底', 'First dip'], 'firstDipS'],
  ['SKIP_APOGEE', ['跃出', 'Apogee'], 'skipApogeeS'],
  ['SECOND_ENTRY', ['二次再入', 'Second entry'], 'secondEntryS'],
  ['DROGUE_DEPLOY', ['减速伞', 'Drogue'], 'drogueS'],
  ['MAIN_DEPLOY', ['主伞', 'Main chute'], 'mainChuteS'],
  ['SAFE_TOUCHDOWN', ['着陆', 'Landing'], 'touchdownS'],
] as const
const PHASES: Record<SkipReentryPhase, BilingualText> = {
  ORBITER_SEPARATION: ['轨返分离', 'Separation'], APPROACH_COAST: ['地球接近', 'Approach'],
  INITIAL_CAPTURE: ['首次再入', 'First entry'], SKIP_EXIT: ['跃出大气', 'Skip exit'],
  KEPLER_ARC: ['开普勒滑行', 'Kepler arc'], SECOND_ENTRY: ['二次再入', 'Second entry'],
  DROGUE_DESCENT: ['减速伞下降', 'Drogue'], MAIN_CHUTE_DESCENT: ['主伞下降', 'Main chute'],
  TOUCHDOWN: ['触地', 'Touchdown'], FAILED: ['任务失败', 'Failed'],
}
const CAMERAS = [
  ['FOLLOW', ['跟随', 'Follow'], 'cameraChase'], ['PLASMA', ['迎风激波', 'Plasma'], 'cameraOnboard'],
  ['ORBIT', ['环绕地球', 'Earth orbit'], 'cameraPad'], ['CHUTE_CAM', ['伞载俯视', 'Chute cam'], 'cameraOrbit'],
  ['SURFACE', ['地面望远', 'Surface'], 'cameraSplit'],
] as const

export interface SkipReentryHudCallbacks {
  onHome(): void
  onTogglePause(): void
  onStep(): void
  onSpeed(rate: number): void
  onDisclaimer(trigger: HTMLElement): void
  autoWarp: AutoWarpCallbacks
  onRestart(config: SkipReentryConfig): void
  onRewind(time: number): void
  onCameraChange(mode: SkipReentryCameraMode): void
  onResetView(): void
  onTrajectoryVisible(visible: boolean): void
  onToggleNight(): void
  onToggleQuality(): void
  onMuted(muted: boolean): void
  onVolume(volume: number): void
  onMonteCarlo(trigger: HTMLElement): void
  alarms: AlarmCallbacks
}

export interface SkipReentryHudState {
  flight: ReturnType<typeof createSkipReentrySimulation>
  frame: SkipReentryRenderFrame
  fps: number
  paused: boolean
  rate: number
  warp: AutoWarpSnapshot
  alarms: readonly TimelineAlarm[]
  alert?: BilingualText
  night: boolean
  quality: 'high' | 'balanced'
}

const stages = Object.keys(PHASES).filter(phase => phase !== 'FAILED')
const logLabel = ['全量 NPC 决策日志', 'NPC decision log'] as const

function reentryTimeline({ flight, frame }: SkipReentryHudState) {
  const schedule = flight.estimatedSchedule
  const nodes: BroadcastEvent[] = []
  for (const [phase, label, key] of REENTRY_MILESTONES) {
    const event = flight.events.find(e => e.code === phase || phase === 'SAFE_TOUCHDOWN' && e.code === 'HARD_LANDING')
    if (event) {
      nodes.push({ phase, label, t: event.t, actual: true })
      continue
    }
    const estimate = schedule[key]
    if (estimate === undefined || frame.outcome) continue
    if (flight.config.guidanceMode === 'DIRECT_BALLISTIC' && ['FIRST_DIP', 'SKIP_APOGEE', 'SECOND_ENTRY'].includes(phase)) continue
    nodes.push({ phase, label, t: Math.max(frame.t, estimate), actual: false })
  }
  return nodes
}

function createGuidance(parent: HTMLElement, openLog: (trigger: HTMLElement) => void) {
  const rows = el('div', 'tw2-guidance__metrics')
  const mode = reading(rows, ['NPC 制导模式', 'NPC guidance'], '')
  const error = reading(rows, ['预报航程误差', 'Range error'], 'km')
  const iterations = reading(rows, ['迭代次数', 'Iterations'], '')
  const apex = reading(rows, ['预报跃出顶点', 'Predicted apex'], 'km')
  const reversal = reading(rows, ['倾侧反转', 'Bank reversal'], '')
  const cmd = reading(rows, ['指令 σ*', 'Command σ*'], '°')
  const bank = reading(rows, ['实际倾侧角 σ', 'Bank σ'], '°')
  const reason = el('p', 'tw2-card')
  const records = button(logLabel, () => openLog(records), FileText)
  records.setAttribute('aria-haspopup', 'dialog')
  attachTooltip(records, logLabel, { shortcut: 'L' })
  parent.append(rows, reason, records)
  return ({ flight, frame }: SkipReentryHudState, reversing: boolean) => {
    const debug = flight.decisions.at(-1)
    setText(mode.value, flight.config.guidanceMode === 'SKIP_REENTRY' ? bi('跳跃再入', 'Skip entry') : bi('直接再入', 'Direct entry'))
    setText(error.value, debug ? numberText(debug.predictedRangeErrorKm, 2) : '—')
    setText(iterations.value, debug ? String(debug.iterations) : '—')
    setText(apex.value, debug ? numberText(debug.predictedApogeeKm, 1) : '—')
    setText(reversal.value, reversing ? bi('S 反转', 'S reversal') : bi('保持', 'Hold'))
    setText(cmd.value, numberText(frame.bankCmdDeg, 1))
    setText(bank.value, numberText(frame.bankDeg, 1))
    setText(reason, debug ? bi(debug.reason, debug.reasonEn) : bi('等待再入界面', 'Awaiting entry interface'))
  }
}

export function createSkipReentryHud(callbacks: SkipReentryHudCallbacks, bindings: KeybindingStore, viewport?: HTMLElement) {
  const element = el('section', 'lunar-hud skip-hud')
  const name: BilingualText = ['嫦娥五号 · 跳跃再入', 'Chang’e-5 · Skip Reentry']
  bindLocale(element, name, 'aria-label')
  let state: SkipReentryHudState | undefined
  let camera = 0, muted = false, tab = 0
  const listeners = new AbortController()
  const { signal } = listeners
  const singlePanel = window.matchMedia?.('(max-width: 980px)')
  const compact = window.matchMedia?.('(max-width: 720px)')
  const visibility = createHudVisibility(false, renderVisibility, bindings)
  for (const key of ['countdown', 'backdrop']) {
    visibility.menu.querySelector('[name="' + key + '"]')?.parentElement?.remove()
  }
  const inset = createSkipProfileInset()
  const sidePanels = el('div', 'tw2-side-panels lunar-side-panels')
  sidePanels.append(inset.element)
  const insetCheck = el('input')
  Object.assign(insetCheck, { type: 'checkbox', checked: true, name: 'profileInset' })
  insetCheck.onchange = toggleInset
  function toggleInset() {
    if (insetCheck.checked) {
      inset.element.open = true
      visibility.setVisible('controlHud', false)
      visibility.setVisible('leftTelemetry', false)
    }
    renderVisibility()
  }
  const insetLabel = ['高度-时间画中画', 'Profile inset'] as const
  const insetRow = el('label')
  insetRow.append(insetCheck, el('span', '', insetLabel))
  visibility.menu.querySelector('.ui-top__hud-options')!.append(insetRow)
  const restoreHud = button(['恢复界面', 'Restore HUD'], () => {
    visibility.setClean(false)
    visibility.setVisible('topBar', true)
  }, Eye, true)
  restoreHud.classList.add('skip-restore')

  attachTooltip(restoreHud, ['恢复界面', 'Restore HUD'], { shortcut: 'H' })
  const specs = createInfoModal('skip-spec', ['返回器规格', 'Return capsule'], name)
  const { header, live, phase, count, fpsLabel, relay, drawerToggle, tools, toolsTrigger, toolsOptions } =
    createBroadcastHeader("CHANG'E-5 · SIZIWANG", 'skip-drawer', visibility, specs, callbacks)
  relay.setAttribute('role', 'status')
  const guidanceCheck = visibility.menu.querySelector<HTMLInputElement>('[name=leftTelemetry]')!
  attachTooltip(guidanceCheck.parentElement!, ['制导遥测', 'Guidance telemetry'], { shortcut: 'G' })
  bindLocale(visibility.menu.querySelector('[name=trajectory]')!.nextElementSibling!, ['三维轨迹', '3D trajectory'])

  const sounds = [0, 1].map(() => {
    const group = el('div', 'lunar-sound')
    const mute = button(['静音', 'Mute'], () => {
      muted = !muted
      for (const sound of sounds) {
        sound.mute.setAttribute('aria-pressed', String(muted))
        sound.mute.replaceChildren(createIcon(muted ? VolumeX : Volume2))
      }
      callbacks.onMuted(muted)
    }, Volume2, true)
    mute.setAttribute('aria-pressed', 'false')
    attachTooltip(mute, ['静音', 'Mute'], { shortcut: 'M' })
    const volume = el('input')
    Object.assign(volume, { type: 'range', min: 0, max: 1, step: .01, value: .7 })
    bindLocale(volume, ['音量', 'Volume'], 'aria-label')
    volume.oninput = () => {
      for (const sound of sounds) sound.volume.value = volume.value
      callbacks.onVolume(volume.valueAsNumber)
    }
    group.append(mute, volume)
    return { group, mute, volume }
  })
  const params = createInfoModal('skip-settings', ['参数配置', 'Parameters'], ['再入参数', 'Entry parameters'])
  let draft: SkipReentryConfig
  const editor = createSkipReentryParamEditor(patch => { draft = { ...draft, ...patch }; editor.update(draft) })
  const apply = button(['应用并重跑', 'Apply and rerun'], () => { params.close(); callbacks.onRestart(draft) })
  apply.classList.add('ui-button--primary')
  params.body.append(editor.element, apply)
  const log = createInfoModal('skip-log', logLabel, ['制导周期', 'Guidance cycles'])
  function refreshLog() {
    if (!log.element.open || !state) return
    const data = state.flight.decisions
    for (let i = log.body.childElementCount; i < data.length; i++) {
      const d = data[i]
      const row = el('div', 'skip-decision')
      row.append(el('strong', '', clockText(d.t) + ' · ' + bi(...PHASES[d.phase])),
        el('span', '', 'σ* ' + numberText(d.bankCmdDeg, 1) + '° · ΔR ' + numberText(d.predictedRangeErrorKm, 2) +
          ' km · ' + d.iterations + bi(' 次迭代', ' iterations') + (d.reversalActive ? ' · S' : '')),
        el('span', '', bi(d.reason, d.reasonEn)))
      log.body.prepend(row)
    }
  }
  const table = el('dl', 'skip-statistics')
  for (const [key, value] of [
    [['质量 / 直径', 'Mass / diameter'], spec.massKg + ' kg / ' + spec.diameterM + ' m'],
    [['配平攻角 / 升阻比', 'Trim / L/D'], spec.trimAoaDeg + '° / ' + spec.hypersonicLD],
    [['滚转速率上限', 'Roll limit'], spec.maxRollRateDegS + '°/s'],
    [['减速伞 / 主伞', 'Drogue / main'], '10 km / 5 km AGL'],
    [['四子王旗', 'Siziwang'], '42.30°N · 111.30°E'],
    [['触地限速', 'Landing limit'], spec.maxTouchdownSpeedMps + ' m/s'],
  ] as const) table.append(el('dt', '', key), el('dd', '', value))
  specs.body.append(table)
  const restart = createInfoModal('ui-reset-confirm', ['重跑本次飞行？', 'Restart flight?'], ['重跑确认', 'Confirm restart'])
  const confirmReset = () => {
    if (!restart.element.open || !state) return
    restart.close()
    callbacks.onRestart(state.flight.config)
  }
  const resetActions = el('div', 'ui-reset-confirm__actions')
  resetActions.append(button(['取消', 'Cancel'], restart.close), button(['确认重跑', 'Confirm restart'], confirmReset))
  restart.body.append(resetActions)
  const dialogs = [params, log, specs, restart]
  function openLog(trigger?: HTMLElement) { tools.open = false; log.open(trigger); refreshLog() }
  const quick = [0, 1, 2].map(() => ({
    night: button(['夜间光照', 'Night lighting'], callbacks.onToggleNight, Moon),
    high: button(['高画质', 'High quality'], callbacks.onToggleQuality, Sparkles),
  }))
  const edit = button(['参数配置', 'Parameters'], () => {
    tools.open = false
    if (!state) return
    draft = { ...state.flight.config }
    editor.update(draft)
    params.open(toolsTrigger)
  }, SlidersHorizontal)
  const batch = button(['蒙特卡洛打靶', 'Monte Carlo'], () => { tools.open = false; callbacks.onMonteCarlo(toolsTrigger) }, Crosshair)
  const records = button(logLabel, () => openLog(toolsTrigger), FileText)
  records.setAttribute('aria-keyshortcuts', 'L')
  attachTooltip(records, logLabel, { shortcut: 'L' })
  for (const item of [edit, batch, records]) item.setAttribute('aria-haspopup', 'dialog')
  const getFlight = () => state!.flight
  const exports = createSkipExportButtons(getFlight)
  exports.classList.add('ui-top__export-options')
  toolsOptions.append(edit, batch, records, sounds[0].group, quick[0].night, quick[0].high, exports)

  const guidance = el('aside', 'ui-overlay-left lunar-guidance')
  const guidanceHeader = el('header', 'ui-overlay-left__header')
  const closeGuidance = button(['关闭制导遥测', 'Close guidance telemetry'], () => visibility.setVisible('leftTelemetry', false), X, true)
  closeGuidance.classList.add('ui-overlay-left__close')
  attachTooltip(closeGuidance, ['关闭制导遥测', 'Close guidance telemetry'], { shortcut: 'G' })
  guidanceHeader.append(el('h2', '', ['制导遥测', 'Guidance']), closeGuidance)
  const guidanceBody = el('div', 'ui-readouts-left')
  guidance.append(guidanceHeader, guidanceBody)
  const updateGuidance = createGuidance(guidanceBody, openLog)

  const footer = el('footer', 'ui-broadcast-footer lunar-bottom')
  const rail = el('div', 'ui-overlay-bottom tw2-control-rail lunar-control-rail')
  const playback = createBroadcastPlayback(callbacks)
  const right = el('div', 'tw2-rail-right tw2-actions')
  const views = el('div', 'tw2-cameras tw2-actions lunar-cameras')
  const cameraGrid = el('div', 'ui-controlhud__cameras')
  const cameras = [views, cameraGrid].map(group => CAMERAS.map(([mode, copy, action], i) => {
    const item = button(copy, () => selectCamera(i))
    const shortcut = bindings.current.keyboard[action] ?? undefined
    if (group === views) item.dataset.camera = mode
    if (shortcut) item.setAttribute('aria-keyshortcuts', shortcut)
    bindLocale(item, [copy[0] + '机位', copy[1] + ' camera'], 'aria-label')
    attachTooltip(item, copy, { shortcut })
    item.prepend(el('kbd', '', String(i + 1)))
    group.append(item)
    return item
  }))
  function selectCamera(index: number) {
    camera = index
    for (const group of cameras) group.forEach((item, i) => item.setAttribute('aria-pressed', String(i === index)))
    callbacks.onCameraChange(CAMERAS[index][0])
  }
  const insetToggle = button(insetLabel, () => {
    insetCheck.checked = !!inset.element.hidden || !inset.element.open
    toggleInset()
  }, PanelLeft, true)
  insetToggle.setAttribute('aria-controls', inset.element.id)
  attachTooltip(insetToggle, insetLabel)
  function syncInsetToggle() {
    const expanded = String(!inset.element.hidden && inset.element.open)
    insetToggle.setAttribute('aria-expanded', expanded)
    insetToggle.setAttribute('aria-pressed', expanded)
  }
  inset.element.addEventListener('toggle', syncInsetToggle, { signal })
  const controlToggle = button(['飞行控制', 'Flight controls'], () => visibility.handleShortcut('toggleControlHud', false), SlidersHorizontal)
  controlToggle.classList.add('tw2-control-toggle')
  bindLocale(controlToggle, ['飞行控制', 'Flight controls'], 'aria-label')
  controlToggle.setAttribute('aria-keyshortcuts', 'F')
  controlToggle.setAttribute('aria-controls', 'skip-flight-control')
  attachTooltip(controlToggle, ['飞行控制', 'Flight controls'], { shortcut: 'F' })
  const collapse = button(['折叠底部仪表', 'Collapse instruments'], () => visibility.handleShortcut('toggleInstruments', false), ChevronDown, true)
  collapse.setAttribute('aria-controls', 'skip-instruments')
  collapse.setAttribute('aria-keyshortcuts', 'S')
  right.append(views, insetToggle, controlToggle, collapse)
  rail.append(playback.element, right)

  const strip = el('div', 'ui-arcbar lunar-broadcast-strip')
  strip.id = 'skip-instruments'
  const arc = createBroadcastEventArc(callbacks.onRewind, true)
  const instruments = createSkipInstruments()
  strip.append(arc.element, instruments.element)
  const toast = createAlarmToast(callbacks.autoWarp.onSkipObservation, viewport)
  footer.append(rail, strip, instruments.corner, toast.element)

  const trajectories = [0, 1].map(() => button(['三维轨迹', '3D trajectory'], () =>
    visibility.setVisible('trajectory', !visibility.isVisible('trajectory'))))
  const view = el('div', 'tw2-actions')
  const alarm = button(['闹钟', 'Alarms'], () => {
    visibility.setVisible('drawer', true)
    drawerTabs.querySelectorAll('button')[3].click()
  })
  view.append(alarm, trajectories[0], quick[1].night, quick[1].high)
  const control = createLunarControlHud('skip-flight-control', callbacks, trigger => restart.open(trigger),
    () => visibility.setVisible('controlHud', false), cameraGrid, view)

  const drawer = el('aside', 'ui-drawer lunar-drawer')
  drawer.id = 'skip-drawer'
  bindLocale(drawer, ['工程数据面板', 'Engineering panel'], 'aria-label')
  const close = button(['关闭工程数据面板', 'Close engineering panel'], () => visibility.setVisible('drawer', false), X, true)
  close.classList.add('ui-drawer__close', 'lunar-drawer__close')
  attachTooltip(close, ['关闭工程数据面板', 'Close engineering panel'], { shortcut: 'E' })
  const panes = ['attitude', 'guidance', 'charts', 'settings'].map(key => {
    const panel = el('section', 'tw2-pane')
    panel.id = 'skip-pane-' + key
    panel.tabIndex = 0
    return panel
  })
  const drawerTabs = createSkipTabs([['再入姿控', 'Attitude'], ['NPC 制导', 'NPC'], ['飞行图表', 'Charts'], ['运行设置', 'Settings']],
    panes, i => { tab = i; refresh() })
  drawerTabs.classList.add('ui-drawer__tabs', 'lunar-tabs')
  bindLocale(drawerTabs, ['工程数据', 'Engineering data'], 'aria-label')
  const pose = el('div', 'tw2-engineering-values')
  const bank = reading(pose, ['实际倾侧角 σ', 'Bank σ'], '°')
  const cmd = reading(pose, ['指令 σ*', 'Command σ*'], '°')
  const roll = reading(pose, ['滚转速率', 'Roll rate'], '°/s')
  const air = reading(pose, ['空速', 'Airspeed'], 'm/s')
  const pressure = reading(pose, ['动压', 'Dynamic pressure'], 'kPa')
  const heatLoad = reading(pose, ['累计热载荷', 'Heat load'], 'MJ/m²')
  const drogue = reading(pose, ['减速伞充气', 'Drogue'], '%')
  const main = reading(pose, ['主伞充气', 'Main chute'], '%')
  panes[0].append(pose)
  const updateNpc = createGuidance(panes[1], openLog)
  const charts = createSkipReentryCharts(getFlight)
  panes[2].append(charts.element)
  const alarmPanel = createAlarmPanel(callbacks.alarms, callbacks.autoWarp)
  const settings = el('div', 'tw2-actions')
  settings.append(quick[2].night, quick[2].high, trajectories[1], sounds[1].group)
  panes[3].append(settings, alarmPanel.element)
  drawer.append(close, drawerTabs, ...panes)

  const result = el('section', 'lunar-result skip-result')
  result.dataset.result = ''
  result.hidden = true
  const verdict = el('h2')
  verdict.setAttribute('role', 'status')
  const values = el('div', 'lunar-result-values tw2-result-values')
  const miss = reading(values, ['四子王旗落点误差', 'Siziwang miss'], 'km')
  const peak = reading(values, ['跃出顶点', 'Skip apex'], 'km')
  const peakG = reading(values, ['峰值过载', 'Peak load'], 'g')
  const touchdown = reading(values, ['触地垂速', 'Touchdown vertical'], 'm/s')
  const compare = button(['对比直接再入', 'Compare direct entry'], () => {
    const config = state!.flight.config
    callbacks.onRestart({ ...config, guidanceMode: config.guidanceMode === 'SKIP_REENTRY' ? 'DIRECT_BALLISTIC' : 'SKIP_REENTRY' })
  })
  compare.classList.add('ui-button--primary')
  const resultActions = el('div', 'tw2-actions')
  resultActions.append(button(['重跑', 'Restart'], () => callbacks.onRestart(state!.flight.config)), compare,
    button(['返回大厅', 'Lobby'], callbacks.onHome))
  result.append(verdict, resultActions, values)
  const menus = [visibility.menu, tools, playback.speedMenu]
  element.append(header, sidePanels, result, footer, guidance, control.element, drawer, restoreHud, visibility.hint,
    ...dialogs.map(dialog => dialog.element))

  function renderVisibility() {
    if (singlePanel?.matches && visibility.isVisible('leftTelemetry') && visibility.isVisible('controlHud')) {
      visibility.setVisible(control.element.hidden ? 'leftTelemetry' : 'controlHud', false)
      return
    }
    element.dataset.clean = String(visibility.clean)
    header.hidden = !visibility.isVisible('topBar')
    element.dataset.topbar = header.hidden ? 'hidden' : 'visible'
    restoreHud.hidden = !header.hidden
    guidance.hidden = !visibility.isVisible('leftTelemetry')
    control.setOpen(visibility.isVisible('controlHud'))
    rail.hidden = !visibility.isVisible('bottomControls')
    strip.hidden = instruments.element.hidden = !visibility.isVisible('eventArc')
    instruments.corner.hidden = !visibility.isVisible('cornerOverlay') && (!strip.hidden || visibility.clean)
    toast.element.hidden = !visibility.isVisible('notifications')
    drawer.hidden = !visibility.isVisible('drawer')
    element.dataset.drawer = drawer.hidden ? 'closed' : 'open'
    for (const attr of ['aria-pressed', 'aria-expanded']) {
      drawerToggle.setAttribute(attr, String(!drawer.hidden))
      controlToggle.setAttribute(attr, String(!control.element.hidden))
    }
    sidePanels.hidden = inset.element.hidden = visibility.clean || !insetCheck.checked || !guidance.hidden ||
      !control.element.hidden || !!compact?.matches && !drawer.hidden
    syncInsetToggle()
    if (header.hidden) visibility.menu.open = tools.open = false
    if (rail.hidden) playback.speedMenu.open = false
    if (strip.hidden) arc.closePopover()
    const copy: BilingualText = strip.hidden ? ['展开底部仪表', 'Expand instruments'] : ['折叠底部仪表', 'Collapse instruments']
    collapse.setAttribute('aria-expanded', String(!strip.hidden))
    bindLocale(collapse, copy, 'aria-label')
    attachTooltip(collapse, copy, { shortcut: 'S' })
    collapse.replaceChildren(createIcon(strip.hidden ? ChevronUp : ChevronDown, { size: 16 }))
    const trail = visibility.isVisible('trajectory')
    if (trajectories[0].getAttribute('aria-pressed') !== String(trail)) callbacks.onTrajectoryVisible(trail)
    for (const item of trajectories) item.setAttribute('aria-pressed', String(trail))
    refresh()
  }

  function refresh() {
    if (!state) return
    const { frame: f, flight, paused, rate, alarms, alert, warp } = state
    const debug = flight.decisions.at(-1)
    const done = !!f.outcome
    const reversing = !f.coverSeparated && (!!debug?.reversalActive || f.bankCmdDeg * f.bankDeg < 0)
    const phaseText = bi(...PHASES[f.phase])
    setText(phase, phaseText)
    phase.dataset.phase = f.phase
    const stage = f.phase === 'FAILED' ? flight.telemetry.at(-2)?.phase ?? 'INITIAL_CAPTURE' : f.phase
    setText(count, `PHASE ${stages.indexOf(stage) + 1}/${stages.length}`)
    setText(fpsLabel, Math.round(state.fps) + ' FPS')
    live.dataset.paused = String(done || paused)
    relay.dataset.blackout = String(f.blackout)
    setText(relay, f.blackout ? bi('黑障静默 · 惯导自主', 'Blackout · autonomous INS') : bi('深空网直连 · 测控在线', 'Direct DSN · Link online'))
    playback.update(REENTRY_SPEEDS, rate, paused, done, warp)
    toast.update(done ? '' : alert, done ? undefined : warp)
    if (!strip.hidden) arc.update(f.t, phaseText, reentryTimeline(state))
    instruments.update(f, phaseText, reversing)
    if (!control.element.hidden) control.update(f.t, PHASES[f.phase], paused, done)
    if (!guidance.hidden) updateGuidance(state, reversing)
    for (const { night, high } of quick) {
      night.setAttribute('aria-pressed', String(state.night))
      high.setAttribute('aria-pressed', String(state.quality === 'high'))
      setText(night.lastElementChild!, state.night ? bi('切换白昼', 'Daylight') : bi('切换雪夜', 'Snowy night'))
      setText(high.lastElementChild!, state.quality === 'high' ? bi('流畅优先', 'Performance') : bi('切换高画质', 'High quality'))
    }
    result.hidden = visibility.clean || !done
    if (f.outcome) {
      const landed = f.outcome === 'SAFE_TOUCHDOWN' || f.outcome === 'HARD_LANDING'
      result.dataset.verdict = f.outcome
      setText(verdict, bi(...REENTRY_RESULTS[f.outcome]))
      setText(miss.value, landed ? numberText(f.distanceToTargetKm, 2) : '—')
      setText(touchdown.value, landed ? numberText(f.verticalSpeedMps, 2) : '—')
      setText(peak.value, f.extrema.skipApogeeAltM ? numberText(f.extrema.skipApogeeAltM / 1000, 1) : '—')
      setText(peakG.value, numberText(f.extrema.peakGLoad, 2))
      setText(compare.firstElementChild!, flight.config.guidanceMode === 'SKIP_REENTRY'
        ? bi('对比直接再入', 'Compare direct entry') : bi('切回跳跃再入', 'Return to skip entry'))
    }
    inset.update(f, flight.telemetry, flight.events, flight.config.startMode)
    refreshLog()
    if (drawer.hidden) return
    if (tab === 0) {
      for (const [reading, value] of [[bank, f.bankDeg], [cmd, f.bankCmdDeg], [roll, f.bankRateDegS], [air, f.airSpeedMps],
        [pressure, f.dynamicPressurePa / 1000], [heatLoad, f.heatLoadJpm2 / 1e6], [drogue, f.drogueInflation * 100], [main, f.mainInflation * 100]] as const) {
        setText(reading.value, numberText(value, 2))
      }
    } else if (tab === 1) updateNpc(state, reversing)
    else if (tab === 2) charts.update(flight, f)
    else alarmPanel.update(alarms, f.t, warp)
  }

  function closeTransient() {
    const modal = dialogs.find(d => d.element.open)
    const menu = menus.find(m => m.open)
    if (modal) modal.dismiss()
    else if (menu) menu.open = false
    else if (arc.popoverOpen) arc.closePopover(true)
    else if (!drawer.hidden) visibility.setVisible('drawer', false)
    else if (!control.element.hidden) visibility.setVisible('controlHud', false)
    else if (!guidance.hidden) visibility.setVisible('leftTelemetry', false)
    else if (visibility.clean) visibility.setClean(false)
    else return false
    return true
  }
  for (const menu of menus) menu.addEventListener('toggle', () => {
    if (menu.open) for (const other of menus) if (other !== menu) other.open = false
  }, { signal })
  document.addEventListener('pointerdown', event => {
    for (const menu of menus) if (!menu.contains(event.target as Node)) menu.open = false
  }, { signal })
  singlePanel?.addEventListener?.('change', renderVisibility, { signal })
  compact?.addEventListener?.('change', renderVisibility, { signal })
  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(entries => {
    for (const { target } of entries) {
      if (target === footer) element.style.setProperty('--footer-h', footer.offsetHeight + 'px')
      else element.style.setProperty('--skip-result-h', result.offsetHeight + 'px')
    }
  })
  resize?.observe(footer)
  resize?.observe(result)
  const unsubscribe = onLocaleChange(() => {
    refreshLocalized(element)
    visibility.refreshLocale()
    alarmPanel.refreshLocale()
    log.body.replaceChildren()
    refresh()
  })
  selectCamera(0)
  renderVisibility()
  return { element, closeTransient, confirmReset,
    update(next: SkipReentryHudState) {
      if (next.flight !== state?.flight) log.body.replaceChildren()
      const finished = next.frame.outcome && !state?.frame.outcome
      state = next
      if (finished) {
        visibility.setVisible('controlHud', false)
        visibility.setVisible('leftTelemetry', false)
      }
      refresh()
    },
    reset() {
      state = undefined
      for (const menu of menus) menu.open = false
      arc.closePopover()
      toast.update()
      result.hidden = true
      for (const dialog of dialogs) dialog.close()
      log.body.replaceChildren()
      inset.reset()
      visibility.setClean(false)
      visibility.setVisible('drawer', false)
      visibility.setVisible('controlHud', false)
      visibility.setVisible('leftTelemetry', false)
      selectCamera(0)
    },
    handleShortcut(action: KeyboardAction) {
      if (visibility.handleShortcut(action, false)) return true
      if (!state) return false
      const i = CAMERAS.findIndex(c => c[2] === action)
      if (i >= 0) selectCamera(i)
      else switch (action) {
        case 'nextCamera': selectCamera((camera + 1) % CAMERAS.length); break
        case 'prevCamera': selectCamera((camera + CAMERAS.length - 1) % CAMERAS.length); break
        case 'togglePause': if (!state.frame.outcome) callbacks.onTogglePause(); break
        case 'step': if (!state.frame.outcome) callbacks.onStep(); break
        case 'resetFlight': restart.open(); break
        case 'rewind15s': callbacks.onRewind(Math.max(0, state.frame.t - 15)); break
        case 'toggleMute': sounds[0].mute.click(); break
        case 'toggleNightMode': callbacks.onToggleNight(); break
        case 'toggleQuality': callbacks.onToggleQuality(); break
        case 'toggleDecisionLog': if (log.element.open) log.close(); else openLog(); break
        case 'speedUp':
        case 'speedDown': {
          const index = REENTRY_SPEEDS.indexOf(state.rate) + (action === 'speedUp' ? 1 : -1)
          if (!state.frame.outcome && (REENTRY_SPEEDS[index] !== undefined || state.warp.config.enabled)) {
            playback.setSpeed(REENTRY_SPEEDS[index] ?? state.rate)
          }
          break
        }
        default: return false
      }
      return true
    },
    dispose() {
      resize?.disconnect()
      listeners.abort()
      unsubscribe()
      visibility.dispose()
      arc.dispose()
      for (const dialog of dialogs) dialog.dispose()
      element.remove()
    },
  }
}
