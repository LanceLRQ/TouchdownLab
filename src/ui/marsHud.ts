import { createKeybindings, type KeyboardAction, type KeybindingStore } from '@/app/keybindings'
import { defaultMarsConfig } from '@/core/mars/tianwen1Spec'
import { MARS_IGNITION_DELAY_S, MARS_LEG_DELAY_S, MARS_LEG_DURATION_S, type MarsEdlPhase,
  type MarsEstimatedSchedule, type MarsFlightEvent, type MarsManualAvoidanceDir, type MarsRenderFrame, type MarsSimConfig } from '@/core/mars/types'
import { bi, onLocaleChange, type BilingualText } from '@/i18n'
import type { MarsCameraMode, MarsInsetMode } from '@/render/mars/marsCameras'
import type { TimelineAlarm } from '@/sim/alarmClock'
import type { AutoWarpSnapshot } from '@/sim/autoWarp'
import type { MarsSimulation } from '@/sim/marsSimulation'
import { toyStore } from '@/toy/session'
import { createBroadcastCameraInset } from './broadcastCameraInset'
import { createAlarmPanel, type AlarmCallbacks } from './alarmPanel'
import { createAlarmToast, type AutoWarpCallbacks } from './autoWarpControls'
import { createBroadcastEventArc, type BroadcastEvent } from './broadcastEventArc'
import { createBroadcastHeader } from './broadcastHeader'
import { createBroadcastPlayback } from './broadcastPlayback'
import { broadcastButton as button, createBroadcastSounds, createBroadcastTabs, createResultViewportFit, clockText, numberText, reading } from './broadcastUi'
import { createHudVisibility } from './hudVisibility'
import {
  ChevronDown, ChevronUp, createIcon, Crosshair, Eye, FileText, PanelLeft,
  SlidersHorizontal, Sparkles, X,
} from './icons'
import { createInfoModal } from './infoModal'
import { bindLocale, el, refreshLocalized, setText } from './localizedDom'
import { createLunarControlHud } from './lunarControlHud'
import { createMarsCharts, createMarsExportButtons } from './marsCharts'
import { createMarsGameplay } from './marsGameplay'
import { createMarsHazardDock } from './marsHazardDock'
import { createMarsInstruments } from './marsInstruments'
import { MARS_RESULTS } from './marsMonteCarloPanel'
import { createMarsParamEditor } from './marsParamEditor'
import { createMarsProfileInset } from './marsProfileInset'
import { createMarsSpecModal } from './marsSpecModal'
import { attachTooltip } from './tooltip'
import './asteroidHud.css'
import './lunarHud.css'
import './skipReentryHud.css'
import './marsHud.css'

export const MARS_SPEEDS: readonly number[] = [.25, .5, 1, 2, 4, 8, 16, 32, 64]
export const MARS_MILESTONES = [
  ['ORBITER_SEPARATION', ['器舱分离', 'Separation']],
  ['AVOIDANCE_BURN', ['抬轨规避', 'Avoidance']],
  ['ENTRY_INTERFACE', ['125 km EI', '125 km EI']],
  ['TRIM_WING_DEPLOY', ['配平翼', 'Trim wing']],
  ['PARACHUTE_DESCENT', ['开伞', 'Chute']],
  ['HEATSHIELD_JETTISON', ['抛大底', 'Shield off']],
  ['LEGS_DEPLOY', ['展腿', 'Leg deploy']],
  ['LEGS_LOCKED', ['着陆腿锁定', 'Leg lock']],
  ['POWERED_DESCENT', ['抛背罩', 'Backshell off']],
  ['ENGINE_IGNITION', ['主机点火', 'Ignition']],
  ['COARSE_AVOIDANCE', ['光学避障', 'Optical']],
  ['HOVER_HDA', ['悬停避障', 'Hover HDA']],
  ['SAFE_TOUCHDOWN', ['着陆', 'Touchdown']],
  ['ROVER_EGRESS', ['祝融号驶离', 'Egress']],
] as const

const LOG_EVENT_LABELS = new Map<MarsFlightEvent['code'], BilingualText>([
  ...MARS_MILESTONES,
  ['HEATSHIELD_IMPACT', ['大底落地', 'Heat shield impact']],
  ['BACKSHELL_IMPACT', ['背罩落地', 'Backshell impact']],
])
const PHASES: Record<MarsEdlPhase, BilingualText> = {
  ORBIT_APPROACH: ['停泊轨道接近', 'Orbital approach'], ORBITER_SEPARATION: ['器舱分离', 'Separation'],
  ENTRY_COAST: ['进入前滑行', 'Entry coast'], HYPERSONIC_ENTRY: ['高超声速进入', 'Hypersonic entry'],
  TRIM_WING_DEPLOY: ['配平翼展开', 'Trim wing'], PARACHUTE_DESCENT: ['超声速开伞', 'Chute descent'],
  HEATSHIELD_JETTISON: ['抛大底', 'Shield jettison'], POWERED_DESCENT: ['动力下降', 'Powered descent'],
  BACKSHELL_AVOIDANCE: ['背罩规避', 'Shell avoidance'], COARSE_AVOIDANCE: ['光学粗避障', 'Optical HDA'],
  HOVER_HDA: ['悬停精避障', 'Hover HDA'], FINAL_DESCENT: ['末段缓降', 'Final descent'],
  TOUCHDOWN: ['触地', 'Touchdown'], ROVER_EGRESS: ['祝融号驶离', 'Zhurong egress'], FAILED: ['任务失败', 'Failed'],
}
const ROVER: Record<MarsRenderFrame['rover']['phase'], BilingualText> = {
  STOWED: PHASES.TOUCHDOWN, RAMP_DEPLOY: ['双轨展开', 'Ramp deployment'],
  ROVER_UNFOLD: ['祝融号展开', 'Rover unfolding'], RAMP_ROLLOFF: ['沿轨驶离', 'Rolling off'],
  SURFACE_ROAM: ['火面巡视', 'Surface roam'], SELFIE_CAMERA: ['着巡合影', 'Selfie camera'],
}
const CAMERAS = [
  ['FOLLOW', ['跟随', 'Follow'], 'cameraChase'], ['AERO_CHUTE', ['气动与伞降', 'Aero / chute'], 'cameraOnboard'],
  ['ONBOARD', ['机载', 'Onboard'], 'cameraPad'], ['SURFACE', ['火面', 'Surface'], 'cameraOrbit'],
  ['HAZARDS', ['避障', 'Hazards'], 'cameraSplit'], ['ORBIT', ['环火', 'Orbit'], 'cameraTower'],
] as const
const LENSES: Partial<Record<MarsHudState['insetMode'], BilingualText>> = {
  ORBITER: ['环绕器跟拍', 'Orbiter tracking'],
  TRIM: ['迎风配平相机', 'Aero / Trim Cam'], CHUTE: ['降落伞监视相机', 'Chute Monitor Cam'],
  LCAM: ['光学 / 激光下视 LCAM', 'Optical / LiDAR LCAM'], MAST: ['祝融号桅杆相机', 'Zhurong Mast Cam'],
}

export interface MarsHudCallbacks {
  onHome(): void
  onTogglePause(): void
  onStep(): void
  onSpeed(rate: number): void
  onDisclaimer(trigger: HTMLElement): void
  autoWarp: AutoWarpCallbacks
  onRestart(config: MarsSimConfig): void
  onRewind(time: number): void
  onCameraChange(mode: MarsCameraMode): void
  onSwapCamera(): void
  onResetView(): void
  onTrajectoryVisible(visible: boolean): void
  onHdaOverlayVisible(visible: boolean): void
  onToggleQuality(): void
  onMuted(muted: boolean): void
  onVolume(volume: number): void
  onMonteCarlo(trigger: HTMLElement): void
  alarms: AlarmCallbacks
  onStartRoverEgress(): void
  onManualGate(gate: 'left' | 'right' | 'reverse' | 'trim' | 'chute' | 'backshell' | 'auto'): void
  onAvoidance(dir: MarsManualAvoidanceDir): void
  onManualMode(mode: 'manualEdlGates' | 'manualSitePick', enabled: boolean): void
  onPickSite(x: number, y: number, pin?: boolean): void
  onToggleAiHint(show: boolean): void
  onConfirmManualSite(): void
  onDeferManualSite(): void
  onRetryManualSite(): void
  onWatchAiSite(): void
  onObstacleEditor(trigger: HTMLElement): void
  onDrive(throttle: number, steer: number): void
  onSelfie(active: boolean): void
  onSavePhoto(): void
}
export interface MarsHudState {
  flight: MarsSimulation
  frame: MarsRenderFrame
  fps: number
  paused: boolean
  rate: number
  warp: AutoWarpSnapshot
  alarms: readonly TimelineAlarm[]
  alarmCode?: keyof MarsEstimatedSchedule
  alert?: BilingualText
  quality: 'high' | 'balanced'
  camera: MarsCameraMode
  insetMode: MarsInsetMode | Exclude<MarsCameraMode, 'ONBOARD'>
  schedule: MarsEstimatedSchedule
}

const stages = Object.keys(PHASES).filter(phase => phase !== 'FAILED')
const logLabel = ['制导与决策日志', 'Guidance & decision log'] as const
const NAVIGATION: Record<MarsRenderFrame['navigationMode'], BilingualText> = {
  INS: ['惯导', 'INS'], RADAR_INS: ['雷达辅助惯导', 'Radar + INS'], TERMINAL_INS: ['末段纯惯导', 'Terminal INS'],
}

function marsTimeline({ flight, frame, schedule }: MarsHudState) {
  const nodes: BroadcastEvent[] = []
  let pending: BilingualText | undefined
  const shield = frame.heatshieldDebris?.releasedAtS, shell = frame.backshellDebris?.releasedAtS
  for (const [code, label] of MARS_MILESTONES) {
    const phase = code === 'ORBITER_SEPARATION' ? 'SEPARATION' : code
    const event = flight.events.find(e => e.code === code)
    if (event) nodes.push({ phase, label, t: event.t, actual: true })
    else if (frame.phase !== 'FAILED') {
      let estimate = schedule[code]
      if (code === 'ROVER_EGRESS' && frame.phase === 'TOUCHDOWN') estimate = frame.phaseStartedAtS + 2
      if (code === 'LEGS_DEPLOY' || code === 'LEGS_LOCKED') {
        if (shield !== undefined) estimate = shield + MARS_LEG_DELAY_S + (code === 'LEGS_LOCKED' ? MARS_LEG_DURATION_S : 0)
        else if (schedule.HEATSHIELD_JETTISON !== undefined && schedule.HEATSHIELD_JETTISON <= frame.t) continue
      }
      if (code === 'ENGINE_IGNITION') {
        if (shell !== undefined) estimate = shell + MARS_IGNITION_DELAY_S
        else if (schedule.POWERED_DESCENT !== undefined && schedule.POWERED_DESCENT <= frame.t) continue
      }
      if (estimate === undefined) continue
      pending ??= label
      // 手动等待时，已过期的预估不能挤在当前时刻。实际事件发生或回拨后再恢复。
      if (estimate > frame.t) nodes.push({ phase, label, t: estimate, actual: false })
    }
  }
  if (frame.phase === 'FAILED') nodes.push({ phase: 'FAILED', label: MARS_RESULTS[frame.outcome!], t: frame.t, actual: true })
  return { nodes: nodes.sort((a, b) => a.t - b.t), pending }
}

function createGuidance(parent: HTMLElement, openLog: (trigger: HTMLElement) => void) {
  const rows = el('div', 'tw2-guidance__metrics')
  const mode = reading(rows, ['制导', 'Guidance'], '')
  const error = reading(rows, ['预报航程误差', 'Range error'], 'km')
  const iterations = reading(rows, ['迭代次数', 'Iterations'], '')
  const cmd = reading(rows, ['指令 σ*', 'Command σ*'], '°')
  const bank = reading(rows, ['实际倾侧角 σ', 'Bank σ'], '°')
  const target = reading(rows, ['距目标点', 'Range to target'], 'm')
  const vertical = reading(rows, ['垂速', 'Vertical'], 'm/s')
  const records = button(logLabel, () => openLog(records), FileText)
  records.setAttribute('aria-haspopup', 'dialog')
  attachTooltip(records, logLabel, { shortcut: 'L' })
  parent.append(rows, records)
  return ({ flight, frame: f }: MarsHudState) => {
    const debug = flight.decisions.at(-1)
    setText(mode.value, f.manualGates.enabled && f.backshellAttached ? bi('手动闸门', 'Manual gates') :
      !f.backshellAttached ? bi(...PHASES[f.phase]) : debug?.reversalActive ? bi('NPC · S 反转', 'NPC · S reversal') : 'NPC')
    setText(error.value, debug ? numberText(debug.predictedRangeErrorM / 1000, 2) : '—')
    setText(iterations.value, debug ? String(debug.iterations) : '—')
    setText(cmd.value, numberText(f.bankCmdDeg, 1))
    setText(bank.value, numberText(f.bankDeg, 1))
    setText(target.value, numberText(f.remainingM, 1))
    setText(vertical.value, numberText(f.verticalSpeedMps, 2))
  }
}

export function createMarsHud(callbacks: MarsHudCallbacks, bindings: KeybindingStore = createKeybindings(), viewport?: HTMLElement) {
  const element = el('section', 'lunar-hud skip-hud mars-hud')
  bindLocale(element, ['天问一号 · 乌托邦平原', 'Tianwen-1 · Utopia Planitia'], 'aria-label')
  let state: MarsHudState | undefined
  let tab = 0
  const listeners = new AbortController()
  const { signal } = listeners
  const singlePanel = window.matchMedia?.('(max-width: 980px)')
  const compact = window.matchMedia?.('(max-width: 720px)')
  const visibility = createHudVisibility(false, renderVisibility, bindings)
  for (const key of ['countdown', 'backdrop']) {
    visibility.menu.querySelector('[name="' + key + '"]')?.parentElement?.remove()
  }

  const profile = createMarsProfileInset()
  const cameraInset = createBroadcastCameraInset(callbacks.onSwapCamera)
  cameraInset.element.id = 'mars-camera-inset'
  const hazard = createMarsHazardDock((x, y) => callbacks.onPickSite(x, y, true), callbacks.onPickSite)
  const sidePanels = el('div', 'tw2-side-panels lunar-side-panels')
  const touched = new Set<HTMLDetailsElement>()
  function option(name: string, title: BilingualText, panel?: HTMLDetailsElement) {
    const check = el('input')
    Object.assign(check, { type: 'checkbox', name, checked: true })
    const row = el('label')
    row.append(check, el('span', '', title))
    visibility.menu.querySelector('.ui-top__hud-options')!.append(row)
    if (panel) {
      sidePanels.append(panel)
      panel.querySelector('summary')!.addEventListener('click', () => touched.add(panel), { signal })
      panel.addEventListener('toggle', refresh, { signal })
    }
    check.onchange = () => {
      if (panel && check.checked) { panel.open = true; touched.add(panel) }
      renderVisibility()
    }
    return check
  }
  const profileCheck = option('profileInset', ['EDL 剖面', 'EDL profile'], profile.element)
  const cameraCheck = option('cameraInset', ['画中画相机', 'PiP camera'], cameraInset.element)
  const hazardLabel = ['避障雷达', 'Hazard radar'] as const
  const hazardCheck = option('hazardDock', hazardLabel, hazard.element)
  const hdaCheck = option('hdaOverlay', ['三维避障图层', '3D HDA overlay'])
  const restoreHud = button(['恢复界面', 'Restore HUD'], () => {
    visibility.setClean(false)
    visibility.setVisible('topBar', true)
  }, Eye, true)
  restoreHud.classList.add('skip-restore')
  attachTooltip(restoreHud, ['恢复界面', 'Restore HUD'], { shortcut: 'H' })

  const specs = createMarsSpecModal()
  const { header, live, phase, count, fpsLabel, relay, drawerToggle, tools, toolsTrigger, toolsOptions } =
    createBroadcastHeader('TIANWEN-1 · UTOPIA', 'mars-drawer', visibility, specs, callbacks)
  relay.setAttribute('role', 'status')
  const sounds = createBroadcastSounds(callbacks)

  const params = createInfoModal('mars-settings', ['参数配置', 'Parameters'], ['火星 EDL 参数', 'Mars EDL parameters'])
  params.element.classList.add('skip-settings')
  let draft: MarsSimConfig
  const editor = createMarsParamEditor(patch => {
    const profile = patch.profile
    draft = import.meta.env.MODE === 'toy' && toyStore && profile && profile !== draft.profile
      ? toyStore.getDraft(profile, defaultMarsConfig({ profile }))
      : { ...draft, ...patch }
    editor.update(draft)
  })
  const apply = button(['应用并重跑', 'Apply and restart'], () => { params.close(); callbacks.onRestart(draft) })
  apply.classList.add('ui-button--primary')
  const defaults = button(['恢复默认', 'Restore defaults'], () => {
    draft = defaultMarsConfig({ profile: draft.profile })
    editor.update(draft)
  })
  const editorActions = el('div', 'tw2-actions')
  editorActions.append(apply, defaults)
  params.body.append(editor.element, editorActions)
  const log = createInfoModal('mars-log', logLabel, ['制导周期与飞行事件', 'Guidance cycles and events'])
  log.element.classList.add('skip-log')
  let eventCount = 0, decisionCount = 0
  function refreshLog() {
    if (!log.element.open || !state) return
    const { events, decisions } = state.flight
    if (log.body.childElementCount === events.length + decisions.length) return
    if (!log.body.childElementCount) eventCount = decisionCount = 0
    const entries = [...events.slice(eventCount), ...decisions.slice(decisionCount)].sort((a, b) => b.t - a.t)
    eventCount = events.length
    decisionCount = decisions.length
    log.body.prepend(...entries.map(d => {
      const row = el('div', 'skip-decision')
      const name = 'code' in d ? LOG_EVENT_LABELS.get(d.code) : undefined
      row.append(el('strong', '', clockText(d.t) + ' · ' + bi(...(name ?? PHASES[d.phase]))))
      if ('code' in d) row.append(el('span', '', d.code + ' · ' + numberText(d.altitudeAglM, 1) + ' m · Ma ' + numberText(d.mach, 2)))
      else row.append(el('span', '', 'σ* ' + numberText(d.bankCmdDeg, 1) + '° · ΔR ' + numberText(d.predictedRangeErrorM, 1) +
        ' m · ' + d.iterations + bi(' 次迭代', ' iterations') + (d.reversalActive ? bi(' · S 反转', ' · S reversal') : '')))
      return row
    }))
  }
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
  const quality = [0, 1, 2].map(() => button(['高画质', 'High quality'], callbacks.onToggleQuality, Sparkles))
  function editParameters(trigger: HTMLElement) {
    tools.open = false
    if (!state) return
    draft = { ...state.flight.config }
    editor.update(draft)
    params.open(trigger)
  }
  const edit = button(['参数配置', 'Parameters'], () => editParameters(toolsTrigger), SlidersHorizontal)
  const place = button(['布放火面障碍', 'Place Mars obstacles'], () => { tools.open = false; callbacks.onObstacleEditor(toolsTrigger) })
  const gatesToggle = button(['手动 EDL 闸门', 'Manual EDL gates'], () => {
    tools.open = false
    callbacks.onManualMode('manualEdlGates', !state!.frame.manualGates.enabled)
  })
  const siteToggle = button(['100 m 人工选址', 'Manual site pick at 100 m'], () => {
    tools.open = false
    callbacks.onManualMode('manualSitePick', !state!.frame.manualSite.enabled)
  })
  const batch = button(['蒙特卡洛打靶', 'Monte Carlo'], () => { tools.open = false; callbacks.onMonteCarlo(toolsTrigger) }, Crosshair)
  const records = button(logLabel, () => openLog(toolsTrigger), FileText)
  records.setAttribute('aria-keyshortcuts', 'L')
  attachTooltip(records, logLabel, { shortcut: 'L' })
  for (const item of [edit, place, batch, records]) item.setAttribute('aria-haspopup', 'dialog')
  const getFlight = () => state!.flight
  const exports = createMarsExportButtons(getFlight)
  exports.classList.add('ui-top__export-options')
  toolsOptions.append(edit, gatesToggle, siteToggle, place, batch, records, sounds[0].group, quality[0], exports)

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

  const selfie = el('span', 'lunar-relay-chip', 'SELFIE')
  views.append(selfie)
  function selectCamera(index: number) {
    callbacks.onCameraChange(CAMERAS[index][0])
  }
  const dockToggle = button(hazardLabel, () => {
    hazardCheck.checked = !!hazard.element.hidden || !hazard.element.open
    touched.add(hazard.element)
    hazard.element.open = hazardCheck.checked
    renderVisibility()
    if (hazardCheck.checked) sidePanels.scrollTop = sidePanels.scrollHeight
  }, PanelLeft, true)
  dockToggle.setAttribute('aria-controls', hazard.element.id)
  attachTooltip(dockToggle, hazardLabel)
  const controlToggle = button(['飞行控制', 'Flight controls'], () => visibility.handleShortcut('toggleControlHud', false), SlidersHorizontal)
  controlToggle.classList.add('tw2-control-toggle')
  bindLocale(controlToggle, ['飞行控制', 'Flight controls'], 'aria-label')
  controlToggle.setAttribute('aria-keyshortcuts', 'F')
  controlToggle.setAttribute('aria-controls', 'mars-flight-control')
  attachTooltip(controlToggle, ['飞行控制', 'Flight controls'], { shortcut: 'F' })
  const collapse = button(['折叠底部仪表', 'Collapse instruments'], () => visibility.handleShortcut('toggleInstruments', false), ChevronDown, true)
  collapse.setAttribute('aria-controls', 'mars-instruments')
  collapse.setAttribute('aria-keyshortcuts', 'S')
  right.append(views, dockToggle, controlToggle, collapse)
  rail.append(playback.element, right)

  const strip = el('div', 'ui-arcbar lunar-broadcast-strip')
  strip.id = 'mars-instruments'
  const arc = createBroadcastEventArc(callbacks.onRewind, true)
  const instruments = createMarsInstruments()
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
  const overlays = [0, 1].map(() => button(['三维避障', '3D HDA'], () => hdaCheck.click()))
  view.append(alarm, overlays[0], trajectories[0], quality[1])
  const control = createLunarControlHud('mars-flight-control', callbacks, trigger => restart.open(trigger),
    () => visibility.setVisible('controlHud', false), cameraGrid, view)

  const drawer = el('aside', 'ui-drawer lunar-drawer')
  drawer.id = 'mars-drawer'
  bindLocale(drawer, ['工程数据面板', 'Engineering panel'], 'aria-label')
  const close = button(['关闭工程数据面板', 'Close engineering panel'], () => visibility.setVisible('drawer', false), X, true)
  close.classList.add('ui-drawer__close', 'lunar-drawer__close')
  attachTooltip(close, ['关闭工程数据面板', 'Close engineering panel'], { shortcut: 'E' })
  const panes = ['attitude', 'guidance', 'charts', 'settings'].map(key => {
    const panel = el('section', 'tw2-pane')
    panel.id = 'mars-pane-' + key
    panel.tabIndex = 0
    return panel
  })
  const drawerTabs = createBroadcastTabs([['飞行状态', 'Flight'], ['NPC 制导', 'NPC'], ['飞行图表', 'Charts'], ['运行设置', 'Settings']],
    panes, i => { tab = i; refresh() })
  drawerTabs.classList.add('ui-drawer__tabs', 'lunar-tabs')
  bindLocale(drawerTabs, ['工程数据', 'Engineering data'], 'aria-label')

  const pose = el('div', 'tw2-engineering-values')
  const readings = [
    [reading(pose, ['舱体质量', 'Mass'], 'kg'), 'massKg'],
    [reading(pose, ['主发推力', 'Thrust'], 'N'), 'thrustN'],
    [reading(pose, ['滚转速率', 'Roll rate'], '°/s'), 'bankRateDegS'],
    [reading(pose, ['倾斜角', 'Tilt'], '°'), 'tiltDeg'],
    [reading(pose, ['水平速度', 'Horizontal'], 'm/s'), 'horizontalSpeedMps'],
    [reading(pose, ['壁面温度', 'Wall temp'], 'K'), 'wallTempK'],
    [reading(pose, ['开伞载荷', 'Chute load'], 'N'), 'openingLoadN'],
    [reading(pose, ['喷管净空', 'Clearance'], 'm'), 'nozzleClearanceM'],
    [reading(pose, ['进入段姿控耗剂', 'Entry RCS fuel'], 'kg'), 'entryRcsUsedKg'],
  ] as const
  const navigation = reading(pose, ['导航方式', 'Navigation'], '')
  panes[0].append(pose)
  const updateNpc = createGuidance(panes[1], openLog)
  const charts = createMarsCharts()
  panes[2].append(charts.element, createMarsExportButtons(getFlight))
  const alarmPanel = createAlarmPanel(callbacks.alarms, callbacks.autoWarp)
  const settings = el('div', 'tw2-actions')
  const editInDrawer = button(['参数配置', 'Parameters'], () => editParameters(editInDrawer), SlidersHorizontal)
  const batchInDrawer = button(['蒙特卡洛打靶', 'Monte Carlo'], () => callbacks.onMonteCarlo(batchInDrawer), Crosshair)
  settings.append(editInDrawer, batchInDrawer, quality[2], overlays[1], trajectories[1], sounds[1].group)
  panes[3].append(settings, alarmPanel.element)
  drawer.append(close, drawerTabs, ...panes)

  const gameplay = createMarsGameplay(callbacks)
  let flightTrail: boolean | undefined
  function restoreTrail() {
    if (flightTrail !== undefined) visibility.setVisible('trajectory', flightTrail)
    flightTrail = undefined
  }

  const result = el('section', 'lunar-result mars-result')
  result.dataset.result = ''
  result.hidden = true
  const verdict = el('h2')
  verdict.setAttribute('role', 'status')
  const values = el('div', 'lunar-result-values tw2-result-values lunar-ascent-readings')
  const touchdown = reading(values, ['触地垂速', 'Touchdown Vz'], 'm/s')
  const tilt = reading(values, ['倾角', 'Tilt'], '°')
  const fuel = reading(values, ['剩余推进剂', 'Fuel left'], 'kg')
  const miss = reading(values, ['靶心偏差', 'Utopia miss'], 'm')
  const peakG = reading(values, ['峰值过载', 'Peak load'], 'g')
  const peakHeat = reading(values, ['峰值热流', 'Peak heat'], 'kW/m²')
  const diagnostic = el('div', 'mars-diagnostic')
  const duel = el('section', 'lunar-site-duel mars-duel')
  const duelHeading = el('div')
  const winner = el('span', 'lunar-verdict')
  const peeked = el('span', '', ['已参考 AI 提示', 'AI hint used'])
  duelHeading.append(el('strong', '', ['选址对决', 'Landing site duel']), winner, peeked)
  const duelRows = [el('div'), el('div')]
  duel.append(duelHeading, ...duelRows)
  const retry = button(['重选着陆点', 'Choose Again'], callbacks.onRetryManualSite)
  const watch = button(['观摩 AI 着陆', 'Watch AI'], callbacks.onWatchAiSite)
  const egress = button(['展开双轨并释放祝融号', 'Deploy Ramps & Zhurong'], callbacks.onStartRoverEgress)
  egress.classList.add('ui-button--primary')
  const resultActions = el('div', 'tw2-actions')
  resultActions.append(egress, retry, watch, button(['重跑', 'Restart'], () => callbacks.onRestart(state!.flight.config)),
    button(['工程数据面板', 'Engineering panel'], () => visibility.setVisible('drawer', true)))
  result.append(verdict, resultActions, diagnostic, duel, values)
  const menus = [visibility.menu, tools, playback.speedMenu]
  element.append(header, sidePanels, gameplay.gates, gameplay.site, gameplay.drive, result, footer, guidance, control.element, drawer, restoreHud, visibility.hint,
    ...dialogs.map(dialog => dialog.element))

  const fitResultViewport = createResultViewportFit(viewport, element, result, drawer, footer, compact)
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
    const overlay = hdaCheck.checked && !visibility.clean
    if (overlays[0].getAttribute('aria-pressed') !== String(overlay)) callbacks.onHdaOverlayVisible(overlay)
    for (const item of overlays) item.setAttribute('aria-pressed', String(overlay))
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
    if (!result.hidden) fitResultViewport()
  }

  function syncInsets(f: MarsRenderFrame) {
    const powered = !f.backshellAttached && !f.outcome
    const hidden = visibility.clean || !drawer.hidden || f.rover.phase === 'SELFIE_CAMERA' || (!!singlePanel?.matches && (!guidance.hidden || !control.element.hidden))
    sidePanels.hidden = hidden
    for (const [panel, check, expand] of [
      [profile.element, profileCheck, !powered && !f.outcome],
      [cameraInset.element, cameraCheck, true],
      [hazard.element, hazardCheck, powered],
    ] as const) {
      panel.hidden = hidden || !check.checked
      const open = panel === hazard.element && f.manualSite.status === 'AWAITING' || expand && !compact?.matches
      if (!touched.has(panel) && panel.open !== open) panel.open = open
    }
    const expanded = String(!hazard.element.hidden && hazard.element.open)
    dockToggle.setAttribute('aria-expanded', expanded)
    dockToggle.setAttribute('aria-pressed', expanded)
    if (!profile.element.hidden && profile.element.open) profile.update(f, state!.flight.telemetry, state!.flight.events)
    if (!hazard.element.hidden && hazard.element.open) hazard.update(f)
    const mode = state!.insetMode
    const title = LENSES[mode] ?? CAMERAS.find(c => c[0] === mode)?.[1] ?? ROVER.SELFIE_CAMERA
    setText(cameraInset.summary.firstElementChild!, bi(...title))
    setText(cameraInset.caption, 'CAM · ' + mode + ' · ' + clockText(f.t))
  }

  function refresh() {
    if (!state) return
    const { frame: f, flight, paused, rate, alarms, alert, alarmCode, warp, camera } = state
    const failed = f.phase === 'FAILED', waiting = f.manualSite.status === 'AWAITING'
    let phaseLabel = f.phase === 'ROVER_EGRESS' ? ROVER[f.rover.phase] : PHASES[f.phase]
    if (f.phase === 'HEATSHIELD_JETTISON') {
      if (f.legDeployRatio === 1) phaseLabel = ['伞降 · 着陆腿锁定', 'Chute · legs locked']
      else if (flight.events.some(e => e.code === 'LEGS_DEPLOY')) phaseLabel = ['着陆腿展开中', 'Deploying legs']
      else phaseLabel = ['抛大底 · 等待展腿', 'Shield off · legs stowed']
    } else if (f.phase === 'POWERED_DESCENT' && f.backshellDebris && f.engineIgnitionS === undefined) {
      phaseLabel = ['抛背罩 · 等待点火', 'Backshell off · coasting']
    }
    const phaseText = bi(...phaseLabel)
    setText(phase, phaseText)
    phase.dataset.phase = f.phase
    const stage = failed ? flight.telemetry.at(-2)?.phase ?? 'HYPERSONIC_ENTRY' : f.phase
    setText(count, `PHASE ${stages.indexOf(stage) + 1}/${stages.length}`)
    setText(fpsLabel, Math.round(state.fps) + ' FPS')
    live.dataset.paused = String(failed || paused)
    relay.dataset.blackout = String(f.blackout)
    relay.dataset.plasma = String(f.plasmaActive)
    setText(relay, f.blackout ? bi('中继中断 · 自主导航', 'Relay lost · Auto navigation') :
      f.plasmaActive ? bi('等离子体 · 中继正常', 'Plasma · Relay online') :
      bi('环绕器中继 · 17.8 分钟', 'Orbiter relay · 17.8 min') + (f.outcome ? '' :
        f.manualGates.enabled && f.backshellAttached ? bi(' · 手动闸门', ' · Manual gates') : bi(' · 自主 EDL', ' · Auto EDL')))
    playback.element.inert = waiting
    playback.update(MARS_SPEEDS, rate, paused, failed, warp)
    const { nodes, pending } = marsTimeline(state)
    // 预演闹钟只负责提前减速。手动倍速也要等实际事件，且不能跳过尚未执行的闸门。
    const reached = alarmCode && flight.events.find(event => event.code === alarmCode)
    if (alarmCode && !reached && pending && !waiting && !f.outcome) toast.update(['等待' + pending[0], 'Awaiting ' + pending[1]])
    else if (reached && (nodes.some(n => n.actual && n.t > reached.t) || warp.observedAlarm && !warp.holdRemainingS)) toast.update()
    else if (f.t < 15 && !failed) toast.update(alert ?? ['入场观察 · 15 s · 1×', 'Observation · 15 s · 1×'])
    else toast.update(f.outcome ? '' : alert, f.outcome || waiting ? undefined : warp)
    if (!strip.hidden) arc.update(f.t, phaseText, nodes)
    instruments.update(f, phaseText)
    if (!control.element.hidden) control.update(f.t, phaseLabel, paused, failed || waiting)
    if (!guidance.hidden) updateGuidance(state)
    for (const group of cameras) group.forEach((item, i) => item.setAttribute('aria-pressed', String(CAMERAS[i][0] === camera)))
    selfie.hidden = camera !== 'SELFIE'
    for (const high of quality) {
      high.setAttribute('aria-pressed', String(state.quality === 'high'))
      setText(high.lastElementChild!, state.quality === 'high' ? bi('流畅优先', 'Performance') : bi('切换高画质', 'High quality'))
    }
    gatesToggle.disabled = !f.backshellAttached || failed
    gatesToggle.setAttribute('aria-pressed', String(f.manualGates.enabled))
    siteToggle.disabled = f.manualSite.status !== 'IDLE' && !waiting || failed
    siteToggle.setAttribute('aria-pressed', String(f.manualSite.enabled))
    gameplay.update(f, flight.decisions.at(-1)?.predictedRangeErrorM, visibility.clean)
    const wasHidden = result.hidden
    result.hidden = visibility.clean || !f.outcome
    if (f.outcome) {
      result.dataset.verdict = f.outcome
      setText(verdict, bi(...MARS_RESULTS[f.outcome]))
      const diagnosticText = f.outcome === 'CHUTE_SHRED'
        ? 'CHUTE_SHRED · Ma ' + numberText(f.mach, 2) + ' · q ' + numberText(f.dynamicPressurePa, 1) + ' Pa · ' +
          bi('超出开伞包络，等到 Ma ≤ 1.98 且 q ≤ 480 Pa。', 'Wait for Ma ≤ 1.98 and q ≤ 480 Pa.')
        : f.outcome === 'LINE_TANGLE'
          ? 'LINE_TANGLE · |α| ' + numberText(Math.abs(f.aoaDeg), 1) + '° · ' +
            bi('攻角过大，先展开配平翼，等到 |α| ≤ 3.5°。', 'Deploy the trim wing and wait for |α| ≤ 3.5°.') : ''
      diagnostic.hidden = !diagnosticText
      setText(diagnostic, diagnosticText)
      const comparison = f.manualSite.comparison
      duel.hidden = retry.hidden = watch.hidden = !comparison
      if (comparison) {
        const { player, ai, verdict } = comparison
        peeked.hidden = !f.manualSite.peekedAi
        winner.dataset.safe = String(verdict !== 'AI_WIN')
        setText(winner, verdict === 'TIE' ? bi('平局', 'Tie') : verdict === 'PLAYER_WIN' ? bi('玩家胜', 'Player wins') : bi('AI 胜', 'AI wins'))
        for (const [i, run] of [player, ai].entries()) {
          setText(duelRows[i], [(i ? 'AI' : bi('玩家', 'Player')) + ' · ' + bi(...MARS_RESULTS[run.outcome]),
            bi('坡度 ', 'Slope ') + numberText(run.slopeDeg, 2) + '°', bi('粗糙度 ', 'Roughness ') + numberText(run.roughnessM, 3) + ' m',
            bi('剩余推进剂 ', 'Fuel left ') + numberText(run.propellantRemainingKg, 2) + ' kg',
            bi('综合得分 ', 'Score ') + numberText(run.score, 2)].join(' · '))
        }
      }
      egress.hidden = f.phase !== 'TOUCHDOWN'
      setText(touchdown.value, f.touchdown ? numberText(f.touchdown.verticalSpeedMps, 2) : '—')
      setText(tilt.value, numberText(f.touchdown?.tiltDeg ?? f.tiltDeg, 1))
      setText(fuel.value, numberText(f.propellantKg, 1))
      setText(miss.value, f.touchdown ? numberText(Math.hypot(f.positionEnu.x, f.positionEnu.y), 1) : '—')
      setText(peakG.value, numberText(f.extrema.peakGLoad, 2))
      setText(peakHeat.value, numberText(f.extrema.peakHeatFluxWpm2 / 1000, 1))
    }
    if (wasHidden !== result.hidden) fitResultViewport()
    syncInsets(f)
    refreshLog()
    if (drawer.hidden) return
    if (tab === 0) {
      for (const [cell, key] of readings) setText(cell.value, numberText(f[key], 2))
      setText(navigation.value, bi(...NAVIGATION[f.navigationMode]))
    } else if (tab === 1) updateNpc(state)
    else if (tab === 2) charts.update(flight.telemetry)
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
  const insets = { top: 0, bottom: 0, right: 0 }
  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(entries => {
    for (const { target } of entries) {
      if (target === footer) element.style.setProperty('--footer-h', footer.offsetHeight + 'px')
      else if (target === result) element.style.setProperty('--skip-result-h', result.offsetHeight + 'px')
    }
    // 给节点提示预留固定空间，避免提示出现或消失时镜头跳动。
    insets.bottom = footer.offsetHeight + (toast.element.hidden ? 0 : 56)
    insets.top = header.offsetHeight + gameplay.gates.offsetHeight
    insets.right = 0
    // 窄屏面板折叠后在机体上方。展开时在面板下方与左侧选择空间更大的一边。
    if (sidePanels.offsetHeight) {
      const edge = sidePanels.offsetTop + sidePanels.offsetHeight
      if (compact?.matches && element.clientHeight - insets.bottom - edge >= sidePanels.offsetLeft) {
        insets.top = Math.max(insets.top, edge)
      } else insets.right = element.clientWidth - sidePanels.offsetLeft
    }
    if (!result.hidden) fitResultViewport()
  })
  resize?.observe(element)
  resize?.observe(header)
  resize?.observe(sidePanels)
  resize?.observe(gameplay.gates)
  resize?.observe(footer)
  resize?.observe(result)
  resize?.observe(drawer)
  const unsubscribe = onLocaleChange(() => {
    refreshLocalized(element)
    visibility.refreshLocale()
    alarmPanel.refreshLocale()
    log.body.replaceChildren()
    refresh()
  })
  selectCamera(0)
  renderVisibility()
  return { element, closeTransient, confirmReset, cameraInset, gameplay,
    get insets() { return visibility.clean ? undefined : insets },
    update(next: MarsHudState) {
      if (next.flight !== state?.flight || next.frame.t < state.frame.t) log.body.replaceChildren()
      const finished = next.frame.outcome && !state?.frame.outcome
      const selecting = next.frame.manualSite.status === 'AWAITING' && state?.frame.manualSite.status !== 'AWAITING'
      state = next
      if (next.frame.outcome !== 'SAFE_TOUCHDOWN') restoreTrail()
      else if (flightTrail === undefined) {
        flightTrail = visibility.isVisible('trajectory')
        visibility.setVisible('trajectory', false)
      }
      if (selecting) {
        visibility.setClean(false)
        visibility.setVisible('drawer', false)
        if (!hdaCheck.checked) hdaCheck.click()
        hazardCheck.checked = hazard.element.open = true
        sidePanels.scrollTop = 0
      }
      if (finished || selecting) {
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
      fitResultViewport()
      for (const dialog of dialogs) dialog.close()
      log.body.replaceChildren()
      gameplay.gates.hidden = gameplay.site.hidden = gameplay.drive.hidden = true
      gameplay.releaseDrive()
      restoreTrail()
      profile.reset()
      hazard.reset()
      touched.clear()
      visibility.setClean(false)
      visibility.setVisible('drawer', false)
      visibility.setVisible('controlHud', false)
      visibility.setVisible('leftTelemetry', false)
      selectCamera(0)
    },
    handleShortcut(action: KeyboardAction) {
      if (visibility.handleShortcut(action, false)) return true
      if (!state) return false
      const camera = Math.max(0, CAMERAS.findIndex(c => c[0] === state!.camera))
      const i = CAMERAS.findIndex(c => c[2] === action)
      if (i >= 0) selectCamera(i)
      else switch (action) {
        case 'nextCamera': selectCamera((camera + 1) % CAMERAS.length); break
        case 'prevCamera': selectCamera((camera + CAMERAS.length - 1) % CAMERAS.length); break
        case 'togglePause': if (state.frame.phase !== 'FAILED') callbacks.onTogglePause(); break
        case 'step': if (state.frame.phase !== 'FAILED') callbacks.onStep(); break
        case 'resetFlight': restart.open(); break
        case 'rewind15s': callbacks.onRewind(Math.max(0, state.frame.t - 15)); break
        case 'toggleMute': sounds[0].mute.click(); break
        case 'toggleQuality': callbacks.onToggleQuality(); break
        case 'toggleDecisionLog': if (log.element.open) log.close(); else openLog(); break
        case 'speedUp':
        case 'speedDown': {
          const index = MARS_SPEEDS.indexOf(state.rate) + (action === 'speedUp' ? 1 : -1)
          if (state.frame.phase !== 'FAILED' && (MARS_SPEEDS[index] !== undefined || state.warp.config.enabled)) {
            playback.setSpeed(MARS_SPEEDS[index] ?? state.rate)
          }
          break
        }
        default: return false
      }
      return true
    },
    dispose() {
      resize?.disconnect()
      viewport?.style.removeProperty('inset')
      listeners.abort()
      unsubscribe()
      cameraInset.dispose()
      visibility.dispose()
      arc.dispose()
      for (const dialog of dialogs) dialog.dispose()
      element.remove()
    },
  }
}
