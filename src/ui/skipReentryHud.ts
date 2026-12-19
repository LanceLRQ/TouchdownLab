import type { KeyboardAction, KeybindingStore } from '@/app/keybindings'
import { CHANGE5_RETURNER_SPEC as spec } from '@/core/reentry/change5Returner'
import type { SkipReentryConfig, SkipReentryPhase, SkipReentryRenderFrame } from '@/core/reentry/types'
import { bi, onLocaleChange, type BilingualText } from '@/i18n'
import type { SkipReentryCameraMode } from '@/render/reentry/skipReentryCameras'
import type { TimelineAlarm } from '@/sim/alarmClock'
import type { AutoWarpSnapshot } from '@/sim/autoWarp'
import type { createSkipReentrySimulation } from '@/sim/skipReentrySimulation'
import { createAlarmPanel, type AlarmCallbacks } from './alarmPanel'
import { createAutoWarpToggle } from './autoWarpControls'
import { broadcastButton as button, clockText, numberText, reading, svg } from './broadcastUi'
import { createHudVisibility } from './hudVisibility'
import {
  ArrowLeft, createIcon, Crosshair, Eye, FileText, Moon, PanelRight, Pause, Play, RotateCcw,
  SlidersHorizontal, Sparkles, Square, StepForward, Volume2, VolumeX, Wrench, X,
} from './icons'
import { createInfoModal } from './infoModal'
import { bindLocale, createLanguageToggle, el, refreshLocalized, setText } from './localizedDom'
import { createSkipProfileInset, createSkipTabs } from './skipProfileInset'
import { createSkipReentryCharts } from './skipReentryCharts'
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
  onAutoWarp(): void
  onRestart(config: SkipReentryConfig): void
  onRewind(): void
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
  paused: boolean
  rate: number
  warp: AutoWarpSnapshot
  alarms: readonly TimelineAlarm[]
  alert?: BilingualText
  night: boolean
  quality: 'high' | 'balanced'
}

function createBankDial() {
  const element = el('section', 'skip-bank')
  const dial = svg('svg', { viewBox: '-76 -76 152 152', role: 'img' })
  bindLocale(dial, ['倾侧角罗盘', 'Bank angle dial'], 'aria-label')
  dial.append(svg('circle', { r: 53, stroke: '#57718b', fill: '#0c1a29' }))
  for (let angle = -180; angle < 180; angle += 10) {
    const major = angle % 30 === 0
    dial.append(svg('path', { d: major ? 'M0 -52v8' : 'M0 -52v4', stroke: major ? '#c3ddf5' : '#516880', transform: 'rotate(' + angle + ')' }))
    if (angle % 90 === 0) {
      const theta = angle * Math.PI / 180
      const mark = svg('text', { x: 64 * Math.sin(theta), y: 4 - 63 * Math.cos(theta), 'text-anchor': 'middle' })
      mark.textContent = String(angle === -180 ? 180 : angle)
      dial.append(mark)
    }
  }
  const command = svg('path', { d: 'M-6 -59H6L0 -47Z', fill: '#ffb367', 'data-bank': 'command' })
  const actual = svg('path', { d: 'M-3 -43L0 -54L3 -43V2H-3Z', fill: '#62e4ff', 'data-bank': 'actual' })
  const components = svg('path', { fill: 'none', stroke: '#98e6ff', 'stroke-dasharray': '3 3' })
  dial.append(svg('path', { d: 'M-42 0H42M0 -42V42', stroke: '#6885a5' }),
    components, command, actual, svg('circle', { r: 4, fill: '#fff' }))
  const values = el('div')
  const bank = el('strong'), cmd = el('strong'), reversal = el('span')
  values.append(el('small', '', ['倾侧角 · 升力', 'Bank · lift']), bank, cmd, reversal)
  element.append(dial, values)
  return { element, update(frame: SkipReentryRenderFrame, reversing: boolean) {
    const theta = frame.bankDeg * Math.PI / 180
    actual.setAttribute('transform', 'rotate(' + frame.bankDeg + ')')
    command.setAttribute('transform', 'rotate(' + frame.bankCmdDeg + ')')
    components.setAttribute('d', 'M0 ' + -43 * Math.cos(theta) + 'H' + 43 * Math.sin(theta) + 'V0')
    setText(bank, 'σ  ' + numberText(frame.bankDeg, 1) + '°')
    setText(cmd, 'σ* ' + numberText(frame.bankCmdDeg, 1) + '°')
    setText(reversal, reversing ? bi('S 反转', 'S reversal') : bi('跟踪', 'Tracking'))
    reversal.dataset.reversal = String(reversing)
  } }
}

export function createSkipReentryHud(callbacks: SkipReentryHudCallbacks, bindings: KeybindingStore) {
  const element = el('section', 'lunar-hud skip-hud')
  const name: BilingualText = ['嫦娥五号 · 跳跃再入', 'Chang’e-5 · Skip Reentry']
  bindLocale(element, name, 'aria-label')
  let state: SkipReentryHudState | undefined
  let camera = 0, muted = false, tab = 0
  const visibility = createHudVisibility(false, renderVisibility, bindings)
  for (const key of ['countdown', 'backdrop', 'cornerOverlay', 'leftTelemetry', 'bottomControls']) {
    visibility.menu.querySelector('[name="' + key + '"]')?.parentElement?.remove()
  }
  const inset = createSkipProfileInset()
  const insetCheck = el('input')
  Object.assign(insetCheck, { type: 'checkbox', checked: true, name: 'profileInset' })
  insetCheck.onchange = renderVisibility
  const insetRow = el('label')
  insetRow.append(insetCheck, el('span', '', ['高度-时间画中画', 'Profile inset']))
  visibility.menu.querySelector('.ui-top__hud-options')!.append(insetRow)
  const restoreHud = button(['恢复界面', 'Restore HUD'], () => {
    visibility.setClean(false)
    visibility.setVisible('topBar', true)
  }, Eye, true)
  restoreHud.classList.add('skip-restore')

  const header = el('header', 'ui-top ui-topbar tw2-top lunar-top')
  const identity = el('div', 'ui-top__left tw2-top__mission')
  const back = button(['返回机库', 'Hangar'], callbacks.onHome, ArrowLeft)
  back.classList.add('ui-top__return')
  bindLocale(back, ['返回机库', 'Hangar'], 'aria-label')
  const phase = el('span', 'tw2-phase')
  const link = el('span', 'skip-link')
  link.setAttribute('role', 'status')
  identity.append(back, el('strong', 'tw2-title lunar-title', name), phase, link)
  const actions = el('div', 'ui-top__actions')
  const drawerToggle = button(['工程数据面板', 'Engineering panel'],
    () => visibility.setVisible('drawer', !visibility.isVisible('drawer')), PanelRight, true)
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
  const tools = el('details', 'ui-top__tools')
  const trigger = el('summary', 'ui-button ui-button--icon-only')
  trigger.append(createIcon(Wrench))
  bindLocale(trigger, ['任务工具', 'Mission tools'], 'aria-label')
  bindLocale(trigger, ['任务工具', 'Mission tools'], 'title')
  const menu = el('div', 'ui-top__tools-options')
  const params = createInfoModal('skip-settings', ['参数配置', 'Parameters'], ['再入参数', 'Entry parameters'])
  let draft: SkipReentryConfig
  const editor = createSkipReentryParamEditor(patch => { draft = { ...draft, ...patch }; editor.update(draft) })
  const apply = button(['应用并重跑', 'Apply and rerun'], () => { params.close(); callbacks.onRestart(draft) })
  apply.classList.add('ui-button--primary')
  params.body.append(editor.element, apply)
  const log = createInfoModal('skip-log', ['全量 NPC 决策日志', 'NPC decision log'], ['制导周期', 'Guidance cycles'])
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
  const specs = createInfoModal('skip-spec', ['返回器规格', 'Return capsule'], name)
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
  function openLog() { tools.open = false; log.open(trigger); refreshLog() }
  const quick = [0, 1].map(() => ({
    night: button(['夜间光照', 'Night lighting'], callbacks.onToggleNight, Moon),
    high: button(['高画质', 'High quality'], callbacks.onToggleQuality, Sparkles),
  }))
  const edit = button(['参数配置', 'Parameters'], () => {
    tools.open = false
    if (!state) return
    draft = { ...state.flight.config }
    editor.update(draft)
    params.open(trigger)
  }, SlidersHorizontal)
  const batch = button(['蒙特卡洛打靶', 'Monte Carlo'], () => { tools.open = false; callbacks.onMonteCarlo(trigger) }, Crosshair)
  const records = button(['全量 NPC 决策日志', 'NPC decision log'], openLog, FileText)
  const dossier = button(['任务规格摘要', 'Mission specs'], () => { tools.open = false; specs.open(trigger) }, FileText)
  for (const item of [edit, batch, records, dossier]) item.setAttribute('aria-haspopup', 'dialog')
  menu.append(edit, batch, records, dossier, quick[0].night, quick[0].high)
  tools.append(trigger, menu)
  actions.append(drawerToggle, visibility.menu, tools, sounds[0].group, createLanguageToggle())
  header.append(identity, actions)

  const instruments = el('aside', 'skip-instruments')
  const dial = createBankDial()
  const gauges = el('div', 'skip-gauges')
  const speed = reading(gauges, ['惯性速度', 'Speed'], 'km/s')
  const altitude = reading(gauges, ['高度', 'Altitude'], 'km')
  const load = reading(gauges, ['过载', 'Load'], 'g')
  const heat = reading(gauges, ['驻点热流', 'Heat flux'], 'MW/m²')
  const wall = reading(gauges, ['大底温度', 'Shield'], 'K')
  const range = reading(gauges, ['剩余航程', 'Range'], 'km')
  instruments.append(dial.element, gauges)

  const footer = el('footer', 'ui-broadcast-footer lunar-bottom')
  const rail = el('div', 'ui-overlay-bottom lunar-control-rail')
  const playback = el('div', 'tw2-actions')
  const play = button(['播放', 'Play'], callbacks.onTogglePause, Play, true)
  play.setAttribute('aria-keyshortcuts', 'Space')
  const step = button(['单步 +0.5 s', 'Step +0.5 s'], callbacks.onStep, StepForward, true)
  const retry = button(['重跑', 'Restart'], () => restart.open(retry), RotateCcw, true)
  retry.setAttribute('aria-haspopup', 'dialog')
  const rate = el('select', 'tw2-select skip-rate')
  rate.dataset.speed = ''
  bindLocale(rate, ['播放倍速', 'Playback speed'], 'aria-label')
  for (const speed of REENTRY_SPEEDS) rate.add(new Option(speed + '×', String(speed)))
  rate.onchange = () => { callbacks.onSpeed(Number(rate.value)); rate.blur() }
  const warp = createAutoWarpToggle(callbacks.onAutoWarp)
  const alarm = button(['闹钟', 'Alarms'], () => {
    visibility.setVisible('drawer', true)
    drawerTabs.querySelectorAll('button')[3].click()
  })
  const time = el('time'), countdown = el('span', 'skip-countdown')
  playback.append(play, step, retry, time, rate, warp.element, alarm, countdown)
  const views = el('div', 'tw2-actions lunar-cameras')
  const cameras = CAMERAS.map(([mode, copy, action], i) => {
    const item = button(copy, () => selectCamera(i))
    item.dataset.camera = mode
    item.setAttribute('aria-keyshortcuts', bindings.current.keyboard[action] ?? '')
    item.prepend(el('kbd', '', String(i + 1)))
    views.append(item)
    return item
  })
  views.append(button(['复位视角', 'Reset view'], callbacks.onResetView, RotateCcw, true))
  function selectCamera(index: number) {
    camera = index
    cameras.forEach((item, i) => item.setAttribute('aria-pressed', String(i === index)))
    callbacks.onCameraChange(CAMERAS[index][0])
  }
  rail.append(playback, views)
  const timeline = el('ol', 'skip-timeline')
  bindLocale(timeline, ['任务里程碑', 'Mission milestones'], 'aria-label')
  const milestones = REENTRY_MILESTONES.map(([code, copy]) => {
    const item = el('li')
    item.dataset.event = code
    item.append(el('span', '', copy), el('time'))
    timeline.append(item)
    return item
  })
  footer.append(timeline, rail)

  const drawer = el('aside', 'ui-drawer lunar-drawer')
  drawer.id = 'skip-drawer'
  drawerToggle.setAttribute('aria-controls', drawer.id)
  bindLocale(drawer, ['工程数据面板', 'Engineering panel'], 'aria-label')
  const close = button(['关闭工程数据面板', 'Close engineering panel'], () => visibility.setVisible('drawer', false), X, true)
  close.classList.add('ui-drawer__close', 'lunar-drawer__close')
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
  const guidance = el('div', 'tw2-engineering-values')
  const error = reading(guidance, ['预报航程误差', 'Range error'], 'km')
  const iterations = reading(guidance, ['迭代次数', 'Iterations'], '')
  const apex = reading(guidance, ['预报顶点', 'Predicted apex'], 'km')
  const reversal = reading(guidance, ['倾侧反转', 'Bank reversal'], '')
  const reason = el('p', 'tw2-card')
  panes[1].append(guidance, reason, button(['全量 NPC 决策日志', 'NPC decision log'], openLog, FileText))
  const charts = createSkipReentryCharts()
  panes[2].append(charts.element)
  const alarmPanel = createAlarmPanel(callbacks.alarms)
  const trajectory = button(['三维轨迹', '3D trajectory'], () => visibility.setVisible('trajectory', !visibility.isVisible('trajectory')))
  const settings = el('div', 'tw2-actions')
  settings.append(quick[1].night, quick[1].high, trajectory, sounds[1].group)
  panes[3].append(settings, alarmPanel.element)
  drawer.append(close, drawerTabs, ...panes)

  const result = el('section', 'lunar-result skip-result')
  result.dataset.result = ''
  const verdict = el('h2')
  verdict.setAttribute('role', 'status')
  const values = el('div', 'tw2-result-values')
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
    button(['返回机库', 'Hangar'], callbacks.onHome))
  result.append(verdict, resultActions, values)
  element.append(header, instruments, inset.element, result, footer, drawer, restoreHud, visibility.hint,
    ...dialogs.map(dialog => dialog.element))

  function renderVisibility() {
    element.dataset.clean = String(visibility.clean)
    header.hidden = !visibility.isVisible('topBar')
    restoreHud.hidden = !header.hidden
    rail.hidden = !visibility.isVisible('controlHud')
    timeline.hidden = instruments.hidden = !visibility.isVisible('eventArc')
    drawer.hidden = !visibility.isVisible('drawer')
    drawerToggle.setAttribute('aria-expanded', String(!drawer.hidden))
    element.dataset.drawer = drawer.hidden ? 'closed' : 'open'
    inset.element.hidden = visibility.clean || !insetCheck.checked || !drawer.hidden
    trajectory.setAttribute('aria-pressed', String(visibility.isVisible('trajectory')))
    callbacks.onTrajectoryVisible(visibility.isVisible('trajectory'))
    refresh()
  }

  function refresh() {
    if (!state) return
    const { frame: f, flight, paused, rate: speedRate, alarms, alert } = state
    const debug = flight.decisions.at(-1)
    const done = !!f.outcome
    const reversing = !!debug && !f.coverSeparated && (debug.reversalActive || f.bankCmdDeg * f.bankDeg < 0)
    setText(phase, bi(...PHASES[f.phase]))
    link.dataset.blackout = String(f.blackout)
    setText(link, f.blackout ? bi('黑障静默 · 惯导自主', 'Blackout · autonomous INS') : bi('测控在线', 'Link online'))
    const action = done ? 'stop' : paused ? 'play' : 'pause'
    if (play.dataset.action !== action) {
      play.dataset.action = action
      play.replaceChildren(createIcon(done ? Square : paused ? Play : Pause))
      const copy: BilingualText = done ? ['已结束', 'Stopped'] : paused ? ['播放', 'Play'] : ['暂停', 'Pause']
      bindLocale(play, copy, 'aria-label')
      bindLocale(play, copy, 'title')
    }
    step.disabled = !paused || done
    play.disabled = rate.disabled = warp.element.disabled = done
    if (rate.value !== String(speedRate)) rate.value = String(speedRate)
    warp.update(state.warp)
    setText(time, clockText(f.t))
    const next = alarms.find(a => a.enabled && !a.triggered && a.timeS >= f.t)
    countdown.hidden = !visibility.isVisible('notifications')
    setText(countdown, done ? '' : alert ? bi(...alert) : next ? bi(next.label, next.labelEn ?? next.label) + ' −' + Math.ceil(next.timeS - f.t) + ' s' : '')
    for (const { night, high } of quick) {
      night.setAttribute('aria-pressed', String(state.night))
      high.setAttribute('aria-pressed', String(state.quality === 'high'))
      setText(night.lastElementChild!, state.night ? bi('切换白昼', 'Daylight') : bi('切换雪夜', 'Snowy night'))
      setText(high.lastElementChild!, state.quality === 'high' ? bi('切换流畅', 'Performance') : bi('切换高画质', 'High quality'))
    }
    dial.update(f, reversing)
    setText(speed.value, numberText(f.speedMps / 1000, 3))
    setText(altitude.value, numberText(f.altitudeM / 1000, 2))
    setText(load.value, numberText(f.gLoad, 2))
    setText(heat.value, numberText(f.heatFluxWpm2 / 1e6, 2))
    setText(wall.value, numberText(f.wallTemperatureK, 0))
    setText(range.value, numberText(f.distanceToTargetKm, 2))
    const schedule = flight.estimatedSchedule
    REENTRY_MILESTONES.forEach(([code, , key], i) => {
      const item = milestones[i], estimate = schedule[key]
      const event = flight.events.find(e => e.code === code || code === 'SAFE_TOUCHDOWN' && e.code === 'HARD_LANDING')
      const omitted = estimate === undefined || flight.config.guidanceMode === 'DIRECT_BALLISTIC' && i >= 3 && i <= 5
      item.dataset.status = event ? 'reached' : omitted || done ? 'skipped' : 'pending'
      setText(item.lastElementChild!, event ? clockText(event.t) : omitted || done ? '—' : '~' + clockText(estimate).slice(2))
    })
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
    } else if (tab === 1) {
      setText(error.value, debug ? numberText(debug.predictedRangeErrorKm, 2) : '—')
      setText(iterations.value, debug ? String(debug.iterations) : '—')
      setText(apex.value, debug ? numberText(debug.predictedApogeeKm, 1) : '—')
      setText(reversal.value, reversing ? bi('反转中', 'Active') : bi('保持', 'Hold'))
      setText(reason, debug ? bi(debug.reason, debug.reasonEn) : bi('等待再入界面', 'Awaiting entry interface'))
    } else if (tab === 2) charts.update(flight, f)
    else alarmPanel.update(alarms, f.t, state.warp)
  }

  function closeTransient() {
    const modal = dialogs.find(d => d.element.open)
    if (modal) modal.dismiss()
    else if (tools.open || visibility.menu.open) tools.open = visibility.menu.open = false
    else if (!drawer.hidden) visibility.setVisible('drawer', false)
    else if (visibility.clean) visibility.setClean(false)
    else return false
    return true
  }
  const listeners = new AbortController()
  document.addEventListener('pointerdown', event => {
    for (const menu of [tools, visibility.menu]) if (!menu.contains(event.target as Node)) menu.open = false
  }, { signal: listeners.signal })
  const unsubscribe = onLocaleChange(() => {
    refreshLocalized(element)
    visibility.refreshLocale()
    alarmPanel.refreshLocale()
    log.body.replaceChildren()
    refresh()
  })
  selectCamera(0)
  visibility.setVisible('controlHud', true)
  return { element, closeTransient, confirmReset,
    update(next: SkipReentryHudState) { state = next; refresh() },
    reset() {
      state = undefined
      tools.open = visibility.menu.open = false
      for (const dialog of dialogs) dialog.close()
      log.body.replaceChildren()
      inset.reset()
      visibility.setClean(false)
      visibility.setVisible('drawer', false)
      selectCamera(0)
    },
    handleShortcut(action: KeyboardAction) {
      if (action === 'toggleControls') action = 'toggleControlHud'
      if (visibility.handleShortcut(action, false)) return true
      const i = CAMERAS.findIndex(c => c[2] === action)
      if (i >= 0) selectCamera(i)
      else switch (action) {
        case 'nextCamera': selectCamera((camera + 1) % cameras.length); break
        case 'prevCamera': selectCamera((camera + cameras.length - 1) % cameras.length); break
        case 'togglePause': if (!play.disabled) callbacks.onTogglePause(); break
        case 'step': step.click(); break
        case 'resetFlight': retry.click(); break
        case 'rewind15s': log.body.replaceChildren(); callbacks.onRewind(); break
        case 'toggleMute': sounds[0].mute.click(); break
        case 'toggleNightMode': callbacks.onToggleNight(); break
        case 'toggleQuality': callbacks.onToggleQuality(); break
        case 'toggleDecisionLog': if (log.element.open) log.close(); else openLog(); break
        case 'speedUp':
        case 'speedDown': {
          const index = REENTRY_SPEEDS.indexOf(Number(rate.value)) + (action === 'speedUp' ? 1 : -1)
          if (REENTRY_SPEEDS[index] !== undefined && !rate.disabled) callbacks.onSpeed(REENTRY_SPEEDS[index])
          break
        }
        default: return false
      }
      return true
    },
    dispose() {
      listeners.abort()
      unsubscribe()
      visibility.dispose()
      for (const dialog of dialogs) dialog.dispose()
      element.remove()
    },
  }
}
