import { createKeybindings, type KeybindingStore, type KeyboardAction } from '@/app/keybindings'
import { computeLunarCommLink } from '@/core/lunar/lunarRelay'
import { LUNAR_FULL_DESCENT } from '@/core/lunar/lunarConstants'
import { isOrbitalLunarProfile, type LunarProfileId, type LunarRenderFrame, type LunarSimConfig } from '@/core/lunar/types'
import { RAD } from '@/core/math'
import { lunarCameraStage, type LunarCameraMode } from '@/render/lunar/lunarCameras'
import { type BilingualText, bi, onLocaleChange } from '@/i18n'
import type { TimelineAlarm } from '@/sim/alarmClock'
import type { AutoWarpSnapshot } from '@/sim/autoWarp'
import { LUNAR_OUTCOME_LABELS, lunarPhaseLabel, lunarMotion, type LunarSimulation } from '@/sim/lunarSimulation'
import { LUNAR_RATES } from '@/sim/lunarWarp'
import { broadcastButton as button, clockText, reading, numberText } from './broadcastUi'
import { bindLocale, createLanguageToggle, el, refreshLocalized, setText } from './localizedDom'
import { createIcon, ArrowLeft, ChevronDown, ChevronUp, Crosshair, FileText, Info, PanelLeft, PanelRight,
  Pause, Play, SlidersHorizontal, Sparkles, Square, Wrench, X } from './icons'
import { createHudVisibility } from './hudVisibility'
import { createInfoModal } from './infoModal'
import { createAlarmToast, createAutoWarpToggle } from './autoWarpControls'
import { createLunarCameraInset } from './lunarCameraInset'
import { createLunarSparklines } from './lunarCharts'
import { createLunarControlHud } from './lunarControlHud'
import { createLunarDecisionLogModal, createLunarExportButtons } from './lunarDecisionLogModal'
import { createLunarEngineering } from './lunarEngineering'
import { createLunarEventArc, lunarTimeline } from './lunarEventArc'
import { createLunarHazardDock } from './lunarHazardDock'
import { createAscentReadings, createRendezvousReadings, createLunarInstruments, createLunarReadings, createPadReadings } from './lunarInstruments'
import { createLunarOrbitInset } from './lunarOrbitInset'
import { LUNAR_ASCENT_LABELS, LUNAR_CLAW_LABELS, LUNAR_SENSOR_LABELS, LUNAR_STRATEGY_LABELS } from './lunarLabels'
import { createLunarStrategyCompareModal } from './lunarStrategyCompareModal'
import { createLunarSpecModal } from './lunarSpecModal'
import type { LunarHudCallbacks } from './lunarUi'
import { attachTooltip } from './tooltip'
import './asteroidHud.css'
import './lunarHud.css'

export type { LunarHudCallbacks } from './lunarUi'

const CAMERAS = [
  ['FOLLOW', ['追踪', 'Follow']], ['LCAM', ['降落相机 LCAM', 'LCAM']], ['HEATMAP', ['热力俯瞰', 'Hazards']],
  ['SURFACE', ['月面仰拍', 'Surface']], ['ORBIT', ['环绕', 'Orbit']], ['SPLIT', ['分屏', 'Split']],
] as const
const ASCENT_CAMERAS = [CAMERAS[0], ['PAD_LOOKBACK', ['着陆器回望', 'Pad lookback']], CAMERAS[3], CAMERAS[4]] as const
const DOCKING_CAMERAS = [CAMERAS[0], ['DOCKING_OPTICAL', ['光学靶标', 'Optical target']], CAMERAS[4]] as const
const PINNED_SPEEDS = [1, 2, 4, 16, 64]
const CAM_ACTIONS: readonly KeyboardAction[] = ['cameraChase', 'cameraOnboard', 'cameraPad', 'cameraOrbit', 'cameraSplit', 'cameraTower']
let nextId = 0

function createGuidanceOverlay(onClose: () => void) {
  const element = el('aside', 'ui-overlay-left lunar-guidance')
  const header = el('header', 'ui-overlay-left__header')
  const close = button(['关闭制导遥测', 'Close guidance telemetry'], onClose, X, true)
  close.classList.add('ui-overlay-left__close')
  header.append(el('h2', undefined, ['制导遥测', 'Guidance']), close)
  const body = el('div', 'ui-readouts-left')
  const rows = el('div', 'tw2-guidance__metrics')
  const strategy = reading(rows, ['避障算法', 'Strategy'], '')
  const position = reading(rows, ['水平目标误差', 'Target error'], 'm')
  const speed = reading(rows, ['水平速度误差', 'Horizontal speed error'], 'm/s')
  const slope = reading(rows, ['下方坡度', 'Slope below'], '°')
  const roughness = reading(rows, ['粗糙度', 'Roughness'], 'm')
  const radius = reading(rows, ['可达半径', 'Reach'], 'm')
  const fuel = reading(rows, ['剩余推进剂', 'Propellant'], 'kg')
  const sparks = createLunarSparklines()
  const ascent = createAscentReadings('guidance')
  const docking = createRendezvousReadings('guidance')
  body.append(rows, ascent.element, docking.element, sparks.element)
  element.append(header, body)
  return { element, update(flight: LunarSimulation, frame: LunarRenderFrame, horizontalSpeed: number, force: boolean) {
    const { config, state, selection, telemetry, surfaceBelow } = flight
    rows.hidden = !!frame.ascent || !!frame.rendezvous
    docking.element.hidden = !frame.rendezvous
    ascent.element.hidden = !frame.ascent
    if (frame.rendezvous) {
      docking.update(state, frame.rendezvous)
      sparks.update(telemetry, force)
      return
    }
    if (frame.ascent) {
      ascent.update(state, frame.ascent)
      sparks.update(telemetry, force)
      return
    }
    const { x, y } = state.position
    const target = frame.target ?? frame.coarseTarget ?? (frame.profile ? LUNAR_FULL_DESCENT.coarseAim : { x: 0, y: 0 })
    setText(strategy.value, bi(...LUNAR_STRATEGY_LABELS[config.strategy]))
    setText(position.value, numberText(Math.hypot(target.x - x, target.y - y), 2))
    setText(speed.value, numberText(horizontalSpeed, 2))
    setText(slope.value, surfaceBelow ? numberText(surfaceBelow.slopeRad * RAD, 1) : '—')
    setText(roughness.value, surfaceBelow ? numberText(surfaceBelow.roughnessM, 3) : '—')
    setText(radius.value, selection?.reachableRadiusM === undefined ? '—' : numberText(selection.reachableRadiusM, 1))
    setText(fuel.value, numberText(state.propellantKg, 1))
    sparks.update(telemetry, force)
  } }
}

export function createLunarHud(callbacks: LunarHudCallbacks, bindings: KeybindingStore = createKeybindings(), viewport?: HTMLElement) {
  const id = 'lunar-hud-' + ++nextId
  const element = el('section', 'lunar-hud')
  bindLocale(element, ['嫦娥四号飞行直播', 'Chang’e-4 flight display'], 'aria-label')
  const listeners = new AbortController()
  const { signal } = listeners
  let flight: LunarSimulation | undefined
  let frame: LunarRenderFrame
  let latestAlarms: readonly TimelineAlarm[] = []
  let latestAlarmToast: BilingualText | undefined
  let latestAutoWarp: AutoWarpSnapshot | undefined
  let fps = 0, camera = 0, previousTime = -1
  let lastProfile: LunarProfileId | undefined
  let cameraStage: ReturnType<typeof lunarCameraStage> | undefined
  let availableSpeeds: readonly number[] = []
  let collapsed = false
  const visibility = createHudVisibility(false, renderVisibility, bindings)
  visibility.menu.querySelector('[name="countdown"]')?.parentElement?.remove()
  visibility.menu.querySelector('[name="backdrop"]')?.parentElement?.remove()
  const hudOptions = visibility.menu.querySelector('.ui-top__hud-options')!
  function option(name: string, label: BilingualText) {
    const check = el('input')
    check.type = 'checkbox'
    check.name = name
    check.checked = true
    check.onchange = renderVisibility
    const row = el('label')
    row.append(check, el('span', undefined, label))
    hudOptions.append(row)
    return check
  }
  const dockLabel = ['避障监视小窗', 'Hazard monitor'] as const
  const hdaLabel = ['避障 3D 辅助层', '3D hazard overlay'] as const
  const relayCheck = option('relay', ['鹊桥中继链路', 'Queqiao relay'])
  const orbitCheck = option('orbitInset', ['轨道态势小窗', 'Orbit inset'])
  const cameraCheck = option('cameraInset', ['画中画相机', 'PiP camera'])
  const dockCheck = option('hazardDock', dockLabel)
  const hdaCheck = option('hdaOverlay', hdaLabel)
  const compact = window.matchMedia?.('(max-width: 720px)')
  const singlePanel = window.matchMedia?.('(max-width: 980px)')
  const narrow = window.matchMedia?.('(max-width: 720px), (max-height: 540px)')
  const orbitInset = createLunarOrbitInset()
  const cameraInset = createLunarCameraInset(onSwapCamera)
  const dock = createLunarHazardDock(id + '-dock', false, () => {
    visibility.setVisible('drawer', true)
    drawer.openAnalysis()
  })
  const sidePanels = el('div', 'tw2-side-panels lunar-side-panels')
  const userTouched = new Set<HTMLDetailsElement>()
  for (const { element: panel } of [orbitInset, cameraInset, dock]) {
    sidePanels.append(panel)
    panel.querySelector('summary')!.addEventListener('click', () => userTouched.add(panel), { signal })
    panel.addEventListener('toggle', () => refresh(true), { signal })
  }
  const log = createLunarDecisionLogModal(() => flight)
  const spec = createLunarSpecModal()
  const restart = createInfoModal('ui-reset-confirm', ['重跑本次飞行？', 'Restart this flight?'], ['重跑选项', 'Restart options'])
  let restartConfig: LunarSimConfig | undefined
  const restartCopy = el('p')
  restartCopy.id = restart.element.id + '-description'
  restart.element.setAttribute('aria-describedby', restartCopy.id)
  const restartActions = el('div', 'ui-reset-confirm__actions')
  const accept = button(['确认重跑', 'Confirm restart'], () => {
    restart.close()
    callbacks.onRestart(restartConfig)
  })
  accept.classList.add('ui-reset-confirm__accept')
  restartActions.append(button(['取消', 'Cancel'], restart.close), accept)
  restart.body.append(restartCopy, restartActions)
  function requestRestart(trigger?: HTMLElement, config?: LunarSimConfig, defaults = false) {
    restartConfig = config
    bindLocale(restartCopy, defaults ? ['恢复当前剖面的默认参数并重跑。', 'Restore the current profile defaults and restart.']
      : config ? ['应用修改后的参数并重跑。', 'Apply the edited parameters and restart.']
      : ['当前飞行进度将丢失。', 'Your current flight progress will be lost.'])
    restart.open(trigger)
  }
  const compare = createLunarStrategyCompareModal(callbacks.onRestart, ghosts => {
    if (ghosts.length && !hdaCheck.checked) hdaCheck.click()
    callbacks.onStrategyGhosts(ghosts)
  })
  const descentTools: HTMLElement[] = []
  function compareButton(label: BilingualText = ['算法对比', 'Compare HDA']) {
    const trigger = button(label, () => {
      const fromTools = tools.open
      tools.open = false
      compare.open(fromTools ? toolsTrigger : trigger)
    })
    descentTools.push(trigger)
    trigger.setAttribute('aria-haspopup', 'dialog')
    return trigger
  }
  const dialogs = [log, spec, restart, compare]

  const header = el('header', 'ui-top ui-topbar lunar-top tw2-top')
  const left = el('div', 'ui-top__left tw2-top__mission')
  const back = button(['返回大厅', 'Lobby'], callbacks.onHome, ArrowLeft)
  bindLocale(back, ['返回大厅', 'Lobby'], 'aria-label')
  back.classList.add('ui-top__return')
  const live = el('span', 'ui-top__live tw2-live', 'LIVE')
  const missionName = el('strong', 'tw2-title lunar-title', "CHANG'E-4 · VON KÁRMÁN")
  const phase = el('span', 'tw2-phase lunar-phase')
  phase.dataset.phase = ''
  const count = el('span', 'tw2-phase-count')
  const fpsLabel = el('small', 'tw2-fps')
  const status = el('div', 'tw2-top__status lunar-status')
  const relay = el('small', 'lunar-relay-chip')
  status.append(phase, count, fpsLabel, relay)
  left.append(back, live, missionName, status)
  const topActions = el('div', 'ui-top__actions')
  const drawerToggle = button(['工程数据面板', 'Engineering panel'], () => toggle('drawer'), PanelRight, true)
  drawerToggle.classList.add('ui-top__drawer')
  drawerToggle.setAttribute('aria-controls', id + '-drawer')
  drawerToggle.setAttribute('aria-keyshortcuts', 'E')
  attachTooltip(drawerToggle, ['工程数据面板', 'Engineering panel'], { shortcut: 'E' })
  const tools = el('details', 'ui-top__tools')
  const toolsTrigger = el('summary', 'ui-button ui-button--icon-only')
  toolsTrigger.append(createIcon(Wrench, { size: 16 }))
  bindLocale(toolsTrigger, ['任务工具', 'Mission tools'], 'aria-label')
  bindLocale(toolsTrigger, ['任务工具', 'Mission tools'], 'title')
  const toolsOptions = el('div', 'ui-top__tools-options')
  const place = button(['布放月面障碍', 'Place lunar obstacles'], () => {
    tools.open = false
    callbacks.onObstacleEditor(toolsTrigger)
  })
  place.setAttribute('aria-haspopup', 'dialog')
  const batch = button(['蒙特卡洛打靶', 'Monte Carlo'], () => { tools.open = false; callbacks.onMonteCarlo(toolsTrigger) }, Crosshair)
  batch.setAttribute('aria-haspopup', 'dialog')
  const logTool = button(['完整决策日志', 'Full decision log'], () => { tools.open = false; log.open(toolsTrigger) }, FileText)
  logTool.setAttribute('aria-keyshortcuts', 'L')
  logTool.setAttribute('aria-haspopup', 'dialog')
  const toolsExports = createLunarExportButtons(() => flight)
  toolsExports.classList.add('ui-top__export-options')
  const sound = [0, 1].map(() => {
    const group = el('div', 'lunar-sound')
    const mute = button(['静音', 'Mute'], () => {
      const muted = mute.getAttribute('aria-pressed') !== 'true'
      for (const item of sound) item.mute.setAttribute('aria-pressed', String(muted))
      callbacks.onMuted(muted)
    })
    bindLocale(mute, ['静音', 'Mute'], 'aria-label')
    mute.setAttribute('aria-pressed', 'false')
    const volume = el('input')
    Object.assign(volume, { type: 'range', min: '0', max: '1', step: '0.01', value: '0.7' })
    bindLocale(volume, ['着陆器音量', 'Lander volume'], 'aria-label')
    volume.oninput = () => {
      for (const item of sound) item.volume.value = volume.value
      callbacks.onVolume(volume.valueAsNumber)
    }
    group.append(mute, volume)
    return { group, mute, volume }
  })
  toolsOptions.append(place, batch, compareButton(), compare.tools, sound[0].group, logTool, button(['切换画质', 'Toggle quality'], callbacks.onToggleQuality, Sparkles), toolsExports)
  tools.append(toolsTrigger, toolsOptions)
  const specTrigger = button(['参数说明书', 'Technical dossier'], () => spec.open(specTrigger), FileText, true)
  const disclaimerTrigger = button(['免责声明', 'Disclaimer'], () => callbacks.onDisclaimer(disclaimerTrigger), Info, true)
  specTrigger.setAttribute('aria-haspopup', 'dialog')
  specTrigger.setAttribute('aria-controls', spec.element.id)
  disclaimerTrigger.setAttribute('aria-haspopup', 'dialog')
  topActions.append(drawerToggle, visibility.menu, tools, createLanguageToggle(), specTrigger, disclaimerTrigger)
  const alarmToast = createAlarmToast(callbacks.autoWarp.onSkipObservation, viewport)
  header.append(left, topActions)

  const parking = el('aside', 'lunar-parking-notice')
  parking.setAttribute('role', 'status')
  parking.hidden = true
  let parkingTimer: number | undefined
  function closeParking() {
    window.clearTimeout(parkingTimer)
    parkingTimer = undefined
    parking.hidden = true
  }
  const parkingTitle = el('strong')
  const parkingDetail = el('span')
  const skipParking = button(['跳过滑行', 'Skip coast'], () => { closeParking(); callbacks.onSkipParking() })
  skipParking.classList.add('lunar-skip')
  parking.append(parkingTitle, parkingDetail, button(['关闭停泊提示', 'Dismiss parking notice'], closeParking, X, true), skipParking)
  const sampling = el('aside', 'lunar-parking-notice lunar-sampling-notice')
  sampling.hidden = true
  const samplingStatus = el('span')
  const skipSampling = button(['跳过采样', 'Skip sampling'], callbacks.onSkipSampling)
  skipSampling.classList.add('lunar-skip')
  sampling.append(el('strong', undefined, ['月面表钻双采样与展旗 · 真实任务耗时约 48 小时',
    'Surface sampling and flag deployment · ~48 hours in flight']), samplingStatus, skipSampling)

  const phasing = el('aside', 'lunar-parking-notice lunar-phasing-notice')
  const skipFar = button(['跳过远程导引', 'Skip phasing'], callbacks.onSkipFarPhasing)
  skipFar.classList.add('lunar-skip')
  phasing.hidden = true
  phasing.append(el('strong', undefined, ['4 次远程导引变轨追赶 · 真实耗时约 54 小时',
    'Four phasing burns · ~54 hours in flight']), skipFar)

  function updateVehicle(stack: boolean) {
    spec.update(stack ? 'CHANGE5' : 'CHANGE4')
    setText(missionName, stack ? "CHANG'E-5 · MONS RÜMKER" : "CHANG'E-4 · VON KÁRMÁN")
    bindLocale(element, stack ? ['嫦娥五号飞行直播', 'Chang’e-5 flight display'] : ['嫦娥四号飞行直播', 'Chang’e-4 flight display'], 'aria-label')
    bindLocale(relayCheck.nextElementSibling!, stack ? ['深空网直连', 'Direct DSN'] : ['鹊桥中继链路', 'Queqiao relay'])
    skipParking.hidden = !stack
    bindLocale(parkingTitle, stack ? ['已切入 15×200 km 停泊准备轨道', 'Entered 15×200 km parking orbit']
      : ['已切入 100×15 km 停泊准备轨道', 'Entered 100×15 km parking orbit'])
    bindLocale(parkingDetail, stack ? ['已略去停泊等待，落月圈滑行约 59 分钟。',
      'Parking wait omitted · about 59 minutes to perilune.'] : [
      '真实嫦娥四号在此停泊约 4 天（约 48 圈）完成定轨与鹊桥中继校核；本仿真转为对月定向巡航，直接衔接落月圈近月点。',
      'Chang’e-4 parked here for ~4 days (~48 orbits) for orbit determination & Queqiao checks. Sim enters nadir-pointing cruise straight to the landing perilune.',
    ])
  }

  const guidance = createGuidanceOverlay(() => visibility.setVisible('leftTelemetry', false))

  const footer = el('footer', 'ui-broadcast-footer lunar-bottom')
  const rail = el('div', 'ui-overlay-bottom tw2-control-rail lunar-control-rail')
  const playback = el('div', 'tw2-playback tw2-actions lunar-playback')
  const play = button(['暂停', 'Pause'], callbacks.onTogglePause, Pause, true)
  play.setAttribute('aria-keyshortcuts', 'Space')
  let playState: string | undefined
  const speedSelect = el('select', 'tw2-speed tw2-select')
  speedSelect.dataset.speed = ''
  bindLocale(speedSelect, ['播放倍速', 'Playback speed'], 'aria-label')
  speedSelect.onchange = () => setSpeed(Number(speedSelect.value))
  const speedMenu = el('details', 'tw2-rates')
  const speedSummary = el('summary', 'ui-button')
  const speedReadout = el('span')
  bindLocale(speedSummary, ['展开播放倍速', 'Expand playback speeds'], 'aria-label')
  speedSummary.append(speedReadout, createIcon(ChevronDown, { size: 12 }))
  const moreRates = el('div', 'tw2-rates__more')
  speedMenu.append(speedSummary, moreRates)
  function setSpeed(rate: number) {
    speedMenu.open = false
    callbacks.onSpeed(rate)
  }
  const speedButtons = new Map<number, HTMLButtonElement>()
  const quickRates = el('div', 'tw2-rates__quick')
  playback.append(play, quickRates, speedMenu, speedSelect)
  const autoWarp = createAutoWarpToggle(callbacks.autoWarp.onToggle)
  playback.append(autoWarp.element)

  const cameras = el('div', 'tw2-cameras tw2-actions lunar-cameras')
  const cameraGrid = el('div', 'ui-controlhud__cameras')
  let modes: typeof CAMERAS | typeof ASCENT_CAMERAS | typeof DOCKING_CAMERAS = CAMERAS
  const cameraButtons = [cameras, cameraGrid].map(group => CAMERAS.map((_, index) => {
    const b = el('button', 'ui-button')
    b.type = 'button'
    b.append(el('kbd', undefined, String(index + 1)), el('span'))
    b.setAttribute('aria-keyshortcuts', String(index + 1))
    b.setAttribute('aria-pressed', String(index === 0))
    b.onclick = () => selectCamera(index)
    group.append(b)
    return b
  }))
  function selectCamera(index: number) {
    if (!modes[index]) return
    camera = index
    for (const group of cameraButtons) group.forEach((b, i) => b.setAttribute('aria-pressed', String(i === index)))
    callbacks.onCameraChange(modes[index][0])
  }
  let swappedCamera = 0
  function onSwapCamera(next: LunarCameraMode) {
    const previous = modes[camera][0]
    const index = previous === next ? swappedCamera : modes.findIndex(([mode]) => mode === next)
    swappedCamera = camera
    selectCamera(index === camera ? 0 : index)
    return previous
  }
  const viewButtons: { trail: HTMLButtonElement; hda: HTMLButtonElement }[] = []
  function createViewOptions(engineering: boolean) {
    const view = el('div', 'tw2-actions')
    const trail = button(['飞行轨道线', 'Flight trajectory'], () => toggle('trajectory'))
    const hda = button(hdaLabel, () => hdaCheck.click())
    viewButtons.push({ trail, hda })
    view.append(trail, hda)
    if (engineering) view.append(button(['切换画质', 'Toggle quality'], callbacks.onToggleQuality))
    else {
      const obstacle = button(['布放月面障碍', 'Place lunar obstacles'], () => callbacks.onObstacleEditor(obstacle))
      obstacle.setAttribute('aria-haspopup', 'dialog')
      descentTools.push(obstacle)
      view.append(obstacle)
    }
    return view
  }
  const railRight = el('div', 'tw2-rail-right tw2-actions')
  const dockToggle = button(dockLabel, () => {
    userTouched.add(dock.element)
    const open = Boolean(dock.element.hidden) || !dock.element.open
    dockCheck.checked = dock.element.open = open
    if (open) {
      visibility.setVisible('controlHud', false)
      visibility.setVisible('leftTelemetry', false)
    }
    renderVisibility()
  }, PanelLeft, true)
  dockToggle.setAttribute('aria-controls', dock.element.id)
  const controlToggle = button(['飞行控制', 'Flight controls'], () => toggle('controlHud'), SlidersHorizontal)
  controlToggle.classList.add('tw2-control-toggle')
  bindLocale(controlToggle, ['飞行控制', 'Flight controls'], 'aria-label')
  controlToggle.setAttribute('aria-keyshortcuts', 'F')
  controlToggle.setAttribute('aria-controls', id + '-flight-control')
  const collapse = button(['折叠底部仪表', 'Collapse instruments'], () => {
    collapsed = !collapsed
    renderVisibility()
  }, ChevronDown, true)
  collapse.setAttribute('aria-controls', id + '-instruments')
  railRight.append(cameras, dockToggle, controlToggle, collapse)
  rail.append(playback, railRight)

  const strip = el('div', 'ui-arcbar lunar-broadcast-strip')
  const instrumentBlock = el('div', 'lunar-instrument-block')
  instrumentBlock.id = id + '-instruments'
  const instruments = createLunarInstruments()
  const readouts = createLunarReadings()
  instrumentBlock.append(instruments.element, readouts.element)
  const arc = createLunarEventArc(callbacks.onRewind)
  strip.append(arc.element, instrumentBlock)
  const corner = el('div', 'ui-corner-hud tw2-corner lunar-corner')
  bindLocale(corner, ['极简角标', 'Minimal corner HUD'], 'aria-label')
  const cornerTelemetry = el('div', 'ui-corner-hud__telemetry')
  const cornerMission = el('div', 'ui-corner-hud__mission')
  const cornerTime = el('time', 'ui-corner-hud__clock')
  const cornerPhase = el('span', 'ui-corner-hud__phase')
  const cornerReadouts = createLunarReadings()
  const mini = createLunarInstruments()
  cornerMission.append(cornerTime, cornerPhase)
  cornerTelemetry.append(cornerMission, cornerReadouts.element)
  corner.append(cornerTelemetry, mini.element)
  footer.append(rail, strip, corner, alarmToast.element)

  const control = createLunarControlHud(id + '-flight-control', callbacks, requestRestart,
    () => visibility.setVisible('controlHud', false), cameraGrid, createViewOptions(false))
  const drawer = createLunarEngineering(id + '-drawer', callbacks, () => flight,
    () => { visibility.setVisible('drawer', false); drawerToggle.focus() }, log.open, requestRestart, createViewOptions(true),
    sound[1].group, compareButton(['对比 4 种避障算法', 'Compare HDA strategies']))

  const result = el('section', 'lunar-result')
  result.dataset.result = ''
  const verdict = el('h2')
  verdict.setAttribute('role', 'status')
  const results = el('div', 'lunar-result-values tw2-result-values')
  const vertical = reading(results, ['触地垂速', 'Touchdown vertical'], 'm/s')
  const side = reading(results, ['触地横速', 'Touchdown lateral'], 'm/s')
  const tilt = reading(results, ['静止倾角', 'Final tilt'], '°')
  const updatePad = createPadReadings(results)
  const clearance = reading(results, ['最小喷管净空', 'Min clearance'], 'm')
  const stroke = reading(results, ['最大腿压缩', 'Peak stroke'], 'cm')
  const fuel = reading(results, ['剩余推进剂', 'Propellant'], 'kg')
  const divert = reading(results, ['避障平移量', 'Divert'], 'm')
  const duration = reading(results, ['总历时', 'Duration'], 's')
  const dockingResult = createRendezvousReadings('result')
  dockingResult.element.classList.add('lunar-result-values', 'tw2-result-values')
  const ascentResult = createAscentReadings('result')
  ascentResult.element.classList.add('lunar-result-values', 'tw2-result-values')
  const alternate = button(['切换制导对比重跑', 'Rerun with alternate guidance'], () => {
    if (!flight || !frame.ascent) return
    callbacks.onRestart({ ...flight.config,
      ascentGuidance: frame.ascent.guidanceMode === 'EXPLICIT_ADAPTIVE' ? 'OPEN_LOOP_PITCH' : 'EXPLICIT_ADAPTIVE' })
  })
  const resultActions = el('div', 'tw2-actions')
  const resultLog = button(['展开决策日志', 'Open decision log'], () => log.open(resultLog))
  const retry = button(['重新模拟', 'Run again'], () => requestRestart(retry))
  const obstacles = button(['布放障碍再测', 'Test with obstacles'], () => callbacks.onObstacleEditor(obstacles))
  for (const item of [resultLog, retry, obstacles]) item.setAttribute('aria-haspopup', 'dialog')
  const returnButton = button(['月地返回与再入', 'Return to Earth'], () => callbacks.onReturnToEarth?.())
  returnButton.classList.add('ui-button--primary', 'lunar-return')
  returnButton.append(' →')
  returnButton.hidden = true
  resultActions.append(returnButton, alternate, retry, button(['回退复盘', 'Review approach'], () => {
    if (!flight?.outcome) return
    if (frame.rendezvous) return callbacks.onRewind(Math.max(0, (flight.events.find(e => e.code === 'CLAW_CAPTURE')?.t ?? frame.t) - 15))
    if (frame.ascent) return callbacks.onRewind(Math.max(0, (flight.estimatedSchedule.ascentCutoffS ?? frame.t) - 15))
    const contact = flight.state.touchdown?.t
    callbacks.onRewind(Math.max(0, contact === undefined ? frame.scanStartedAt ?? frame.opticalScanStartedAt ?? frame.t - 15 : contact - 15))
  }), obstacles, compareButton(), button(['返回大厅', 'Lobby'], callbacks.onHome), resultLog)
  result.append(verdict, resultActions, results)
  descentTools.push(place, batch, obstacles, compare.tools, dockToggle, dockCheck.parentElement!, hdaCheck.parentElement!,
    ...viewButtons.map(item => item.hda))

  const cleanControls = el('div', 'ui-clean-controls')
  bindLocale(cleanControls, ['纯净画面', 'Clean view'], 'aria-label')
  cleanControls.setAttribute('role', 'group')
  const cornerToggle = button(['角标', 'Corner HUD'], () => toggle('cornerOverlay'))
  const restore = button(['恢复 HUD', 'Restore HUD'], () => {
    visibility.setClean(false)
    if (!header.hidden) visibility.trigger.focus({ preventScroll: true })
  })
  cleanControls.append(cornerToggle, restore)
  const menus = [visibility.menu, tools, speedMenu]
  let hideTimer: number | undefined
  let pointerInHotspot = false
  function revealControls(reveal: boolean) {
    window.clearTimeout(hideTimer)
    cleanControls.dataset.revealed = String(reveal)
    cleanControls.toggleAttribute('inert', !reveal)
  }
  function scheduleHide() {
    window.clearTimeout(hideTimer)
    if (!visibility.clean || cleanControls.dataset.revealed !== 'true' || pointerInHotspot ||
        cleanControls.contains(document.activeElement) || cleanControls.matches(':hover')) return
    hideTimer = window.setTimeout(() => revealControls(false), 3000)
  }
  window.addEventListener('pointermove', event => {
    if (!visibility.clean || element.hidden || event.pointerType !== 'mouse') return
    const inside = event.clientX >= window.innerWidth - 220 && event.clientY <= 88
    if (inside === pointerInHotspot) return
    pointerInHotspot = inside
    if (inside) revealControls(true)
    else scheduleHide()
  }, { signal })
  window.addEventListener('pointerout', event => {
    if (event.pointerType !== 'mouse' || event.relatedTarget !== null) return
    pointerInHotspot = false
    scheduleHide()
  }, { signal })
  cleanControls.addEventListener('pointerleave', scheduleHide, { signal })
  cleanControls.addEventListener('focusout', () => queueMicrotask(scheduleHide), { signal })
  let tap: PointerEvent | undefined
  viewport?.addEventListener('pointerdown', event => {
    tap = visibility.clean && event.pointerType === 'touch' && event.isPrimary ? event : undefined
  }, { signal })
  viewport?.addEventListener('pointercancel', () => { tap = undefined }, { signal })
  viewport?.addEventListener('pointerup', event => {
    if (tap?.pointerId !== event.pointerId) return
    if (event.timeStamp - tap.timeStamp <= 350 && Math.hypot(event.clientX - tap.clientX, event.clientY - tap.clientY) < 10) {
      revealControls(cleanControls.dataset.revealed !== 'true')
      scheduleHide()
    }
    tap = undefined
  }, { signal })
  for (const menu of menus) menu.addEventListener('toggle', () => {
    if (menu.open) for (const other of menus) if (other !== menu) other.open = false
  }, { signal })
  document.addEventListener('pointerdown', event => {
    if (!(event.target instanceof Node)) return
    for (const menu of menus) if (!menu.contains(event.target)) menu.open = false
  }, { signal })

  element.append(header, parking, sampling, phasing, sidePanels, footer, guidance.element, control.element, drawer.element, result, cleanControls,
    visibility.hint, ...dialogs.map(dialog => dialog.element))
  // 结算时让主画面和分屏都落在卡片与底栏之间，沿用主程序的视口尺寸监听。
  function fitResultViewport() {
    if (!viewport) return
    const visible = !element.hidden && !result.hidden && result.offsetHeight && !(compact?.matches && !drawer.element.hidden)
    viewport.style.inset = visible
      ? `${result.offsetTop + result.offsetHeight}px ${drawer.element.offsetWidth}px ${footer.offsetHeight}px 0px` : ''
  }
  let lastFooterHeight = 0
  function syncFooterHeight(triggerRefresh = false) {
    if (element.hidden) return
    const height = Math.ceil(footer.getBoundingClientRect().height)
    if (height <= 0 || height === lastFooterHeight) return
    lastFooterHeight = height
    element.style.setProperty('--footer-h', height + 'px')
    if (triggerRefresh && !element.hidden) refresh(true)
  }
  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => {
    if (!result.hidden) fitResultViewport()
    requestAnimationFrame(() => syncFooterHeight(true))
  })
  resize?.observe(footer)
  resize?.observe(result)
  resize?.observe(drawer.element)
  singlePanel?.addEventListener?.('change', renderVisibility, { signal })
  compact?.addEventListener?.('change', renderVisibility, { signal })
  narrow?.addEventListener?.('change', () => refresh(true), { signal })
  let trailVisible = true, hdaVisible = true
  let wasClean = false
  let hadOutcome = false
  function toggle(module: Parameters<typeof visibility.setVisible>[0]) {
    visibility.setVisible(module, !visibility.isVisible(module))
  }
  function syncPanels() {
    const hidden = element.hidden || visibility.clean || !result.hidden ||
      !guidance.element.hidden || !control.element.hidden || !!compact?.matches && !drawer.element.hidden
    const orbital = isOrbitalLunarProfile(flight?.config.profile)
    orbitCheck.disabled = !orbital
    orbitInset.element.hidden = hidden || !orbital || !orbitCheck.checked
    cameraInset.element.hidden = hidden || !cameraCheck.checked
    dock.element.hidden = hidden || !!frame?.ascent || !!frame?.rendezvous || !dockCheck.checked
    sidePanels.hidden = orbitInset.element.hidden && cameraInset.element.hidden && dock.element.hidden
    if (flight) {
      const high = !!frame.rendezvous || !!frame.ascent || orbital && ['ORBIT_COAST', 'DEORBIT_BURN', 'TRANSFER_COAST', 'MAIN_BRAKING', 'PITCH_UP'].includes(frame.phase)
      for (const [panel, open] of [[orbitInset.element, high], [cameraInset.element, true], [dock.element, !high]] as const) {
        const expand = !narrow?.matches && open
        if (!userTouched.has(panel) && panel.open !== expand) panel.open = expand
      }
      cameraInset.update(orbital, frame.sphericalAltitudeM ?? frame.altitudeM, frame.ascent ? frame.phase : undefined, frame.rendezvous)
    }
    const expanded = String(!dock.element.hidden && dock.element.open)
    dockToggle.setAttribute('aria-pressed', expanded)
    dockToggle.setAttribute('aria-expanded', expanded)
  }

  function renderVisibility() {
    const clean = visibility.clean
    if (singlePanel?.matches && visibility.isVisible('leftTelemetry') && visibility.isVisible('controlHud')) {
      visibility.setVisible(control.element.hidden ? 'leftTelemetry' : 'controlHud', false)
      return
    }
    relay.hidden = !relayCheck.checked
    header.hidden = !visibility.isVisible('topBar')
    guidance.element.hidden = !visibility.isVisible('leftTelemetry')
    control.setOpen(visibility.isVisible('controlHud'))
    rail.hidden = !visibility.isVisible('bottomControls')
    strip.hidden = !visibility.isVisible('eventArc')
    instrumentBlock.hidden = collapsed
    drawer.element.hidden = !visibility.isVisible('drawer')
    element.dataset.drawer = drawer.element.hidden ? 'closed' : 'open'
    element.dataset.topbar = header.hidden ? 'hidden' : 'visible'
    element.dataset.clean = String(clean)
    corner.hidden = !visibility.isVisible('cornerOverlay')
    alarmToast.element.hidden = !visibility.isVisible('notifications')
    parking.hidden = parkingTimer === undefined || alarmToast.element.hidden
    cleanControls.hidden = !clean
    if (!clean) {
      pointerInHotspot = false
      revealControls(false)
    } else {
      for (const menu of menus) menu.open = false
      if (!wasClean) {
        revealControls(true)
        scheduleHide()
      }
    }
    wasClean = clean
    if (strip.hidden) arc.closePopover()
    if (rail.hidden) speedMenu.open = false
    if (header.hidden) visibility.menu.open = tools.open = false
    cornerToggle.setAttribute('aria-pressed', String(!corner.hidden))
    for (const attr of ['aria-pressed', 'aria-expanded']) {
      drawerToggle.setAttribute(attr, String(!drawer.element.hidden))
      controlToggle.setAttribute(attr, String(!control.element.hidden))
    }
    collapse.setAttribute('aria-expanded', String(!collapsed))
    const collapseCopy: BilingualText = collapsed ? ['展开底部仪表', 'Expand instruments'] : ['折叠底部仪表', 'Collapse instruments']
    bindLocale(collapse, collapseCopy, 'aria-label')
    bindLocale(collapse, collapseCopy, 'title')
    collapse.replaceChildren(createIcon(collapsed ? ChevronUp : ChevronDown, { size: 16 }))
    const trajectory = visibility.isVisible('trajectory')
    if (trajectory !== trailVisible) callbacks.onTrajectoryVisible(trajectory)
    if (hdaCheck.checked !== hdaVisible) callbacks.onHdaOverlayVisible(hdaCheck.checked)
    trailVisible = trajectory
    hdaVisible = hdaCheck.checked
    for (const { trail, hda } of viewButtons) {
      trail.setAttribute('aria-pressed', String(trajectory))
      hda.setAttribute('aria-pressed', String(hdaVisible))
    }
    refresh(true)
    requestAnimationFrame(() => syncFooterHeight(false))
  }

  function refresh(force = false) {
    if (!flight) { syncPanels(); return }
    const { state, config, paused, outcome, timeScale } = flight
    const { t } = state
    const timeline = lunarTimeline(flight)
    const stack = frame.vehicle === 'CHANGE5'
    const rv = frame.rendezvous
    const phaseCopy = rv && !outcome ? bi(...LUNAR_CLAW_LABELS[rv.stage]) +
      (rv.stage === 'FAR_PHASING' && rv.burnIndex ? ' · B' + rv.burnIndex + '/4' : rv.holdPointM ? ' · ' + rv.holdPointM + ' m' : '')
      : bi(...lunarPhaseLabel(state.phase, config.profile))
    phasing.hidden = state.phase !== 'LOR_FAR_PHASING' || visibility.clean || !visibility.isVisible('notifications')
    sampling.hidden = state.phase !== 'SURFACE_SAMPLING' || visibility.clean || !visibility.isVisible('notifications')
    if (!sampling.hidden && frame.sampling) {
      const { stage, drillDepthM, sampleGrams, flagProgress } = frame.sampling
      setText(samplingStatus, stage === 'DRILL' ? bi('钻取', 'Drilling') + ' · ' + drillDepthM.toFixed(2) + ' m'
        : stage === 'SCOOP' ? bi('机械臂表取送样', 'Scoop and transfer') + ' · ' + sampleGrams.toLocaleString('en-US') + ' g'
          : stage === 'FLAG' ? bi('国旗展开', 'Deploying flag') + ' · ' + Math.round(flagProgress * 100) + '%'
            : bi('封装自检与起飞姿态确认', 'Seal and pad checks') + ' · 1,731 g')
    }
    setText(phase, phaseCopy)
    phase.dataset.phase = state.phase
    setText(count, `PHASE ${timeline.findIndex(node => node.phase === state.phase) + 1}/${timeline.length}`)
    const link = computeLunarCommLink(frame.vehicle ?? 'CHANGE4', frame, state)
    const network = stack ? bi('深空网直连 · 喀什/佳木斯', 'Direct DSN · Kashgar/Jiamusi') : bi('鹊桥', 'QUEQIAO')
    setText(relay, rv ? bi(...LUNAR_SENSOR_LABELS[rv.sensor]) : network + ' · RTT ' + link.rttS.toFixed(2) + 's')
    relay.dataset.status = link.status
    relay.title = rv ? bi(...LUNAR_SENSOR_LABELS[rv.sensor]) : bi(link.station[0], link.station[1]) + ' · ' + link.band + ' · ' + bi('单向', 'One way') + ' ' + link.oneWayS.toFixed(3) + ' s · ' + link.signalDbm.toFixed(1) + ' dBm'
    setText(fpsLabel, Math.round(fps) + ' FPS')
    live.dataset.paused = String(paused || !!outcome)
    const nextPlay = outcome ? 'stop' : paused ? 'play' : 'pause'
    if (nextPlay !== playState) {
      playState = nextPlay
      play.replaceChildren(createIcon(outcome ? Square : paused ? Play : Pause, { size: 16 }))
      const copy: BilingualText = outcome ? ['已结束', 'Stopped'] : paused ? ['开始', 'Play'] : ['暂停', 'Pause']
      bindLocale(play, copy, 'aria-label')
      bindLocale(play, copy, 'title')
    }
    play.disabled = Boolean(outcome)
    const nextModes = rv ? DOCKING_CAMERAS : frame.ascent ? ASCENT_CAMERAS : CAMERAS
    const nextStage = lunarCameraStage(frame)
    if (config.profile !== lastProfile || cameraStage !== nextStage) {
      cameraStage = nextStage
      lastProfile = config.profile
      updateVehicle(stack)
      const ascending = !!frame.ascent
      if (rv) {
        setText(missionName, "CHANG'E-5 · LOR")
        bindLocale(relayCheck.nextElementSibling!, ['交会测量链路', 'Rendezvous link'])
      }
      for (const tool of descentTools) tool.hidden = ascending || !!rv
      alternate.hidden = config.profile !== 'CE5_SURFACE_ASCENT'
      const readings = rv ? dockingResult.element : ascending ? ascentResult.element : results
      result.lastElementChild!.replaceWith(readings)
      refreshLocalized(readings)
      modes = nextModes
      swappedCamera = 0
      if (camera !== 0) selectCamera(0)
      cameraButtons.forEach((buttons, group) => buttons.forEach((b, index) => {
        const entry = modes[index]
        b.hidden = !entry
        if (!entry) { delete b.dataset.camera; return }
        const [mode, name] = entry
        if (group === 0) b.dataset.camera = mode
        bindLocale(b.lastElementChild!, name)
        bindLocale(b, [`${name[0]}机位`, `${name[1]} camera`], 'aria-label')
        bindLocale(b, [`${name[0]}（${index + 1}）`, `${name[1]} (${index + 1})`], 'title')
      }))
      availableSpeeds = LUNAR_RATES[config.profile]
      speedSelect.replaceChildren(...availableSpeeds.map(rate => new Option(rate + '×', String(rate))))
      speedButtons.clear()
      quickRates.replaceChildren()
      moreRates.replaceChildren()
      for (const rate of availableSpeeds) {
        const b = button([rate + '×', rate + '×'], () => setSpeed(rate))
        speedButtons.set(rate, b)
        const group = PINNED_SPEEDS.includes(rate) ? quickRates : moreRates
        group.append(b)
      }
      speedMenu.hidden = !moreRates.childElementCount
    }
    if (speedSelect.value !== String(timeScale)) speedSelect.value = String(timeScale)
    const inMore = !PINNED_SPEEDS.includes(timeScale)
    setText(speedReadout, inMore ? timeScale + '×' : bi('更多', 'More'))
    speedSummary.dataset.active = String(inMore)
    for (const [rate, b] of speedButtons) {
      const pressed = String(rate === timeScale)
      if (b.getAttribute('aria-pressed') !== pressed) b.setAttribute('aria-pressed', pressed)
    }
    if (!control.element.hidden || force) control.update(flight)
    const motion = lunarMotion(state, !!frame.profile)
    if (!guidance.element.hidden) guidance.update(flight, frame, motion.horizontalSpeed, force)
    if (!strip.hidden) {
      arc.update(flight, timeline)
      if (!collapsed) { instruments.update(state, frame, motion); readouts.update(state, frame, motion) }
    }
    if (!corner.hidden) {
      setText(cornerTime, clockText(t))
      setText(cornerPhase, phaseCopy)
      mini.update(state, frame, motion)
      cornerReadouts.update(state, frame, motion)
    }
    const changed = !!outcome !== hadOutcome
    hadOutcome = !!outcome
    if (changed && outcome) {
      visibility.setVisible('controlHud', false)
      visibility.setVisible('leftTelemetry', false)
    }
    returnButton.hidden = config.profile !== 'CE5_FULL_MISSION' || outcome !== 'DOCKING_COMPLETE'
    result.hidden = !outcome || visibility.clean
    if (outcome) {
      result.dataset.verdict = outcome
      const label = bi(...LUNAR_OUTCOME_LABELS[outcome])
      setText(verdict, rv ? label + ' · ' + outcome : frame.ascent ? label + ' · ' + bi(...LUNAR_ASCENT_LABELS[frame.ascent.guidanceMode]) : label)
      if (rv) dockingResult.update(state, rv)
      else if (frame.ascent) ascentResult.update(state, frame.ascent)
      else {
        tilt.cell.hidden = stack
        updatePad(frame)
        const td = state.touchdown
        setText(vertical.value, td ? numberText(td.verticalSpeed, 2) : '—')
        setText(side.value, td ? numberText(td.horizontalSpeed, 2) : '—')
        setText(tilt.value, numberText(motion.tiltRad * RAD, 2))
        setText(clearance.value, numberText(state.minNozzleClearanceM, 2))
        setText(stroke.value, numberText(Math.max(...state.legs.map(l => l.maxCompressionM)) * 100, 1))
        setText(fuel.value, numberText(state.propellantKg, 1))
        setText(divert.value, numberText(Math.hypot(state.position.x, state.position.y), 2))
        setText(duration.value, numberText(t, 1))
      }
    } else delete result.dataset.verdict
    if (changed || outcome && force) fitResultViewport()
    syncPanels()
    if (!orbitInset.element.hidden && orbitInset.element.open) orbitInset.update(flight, frame)
    if (!frame.ascent && !rv && (force || !dock.element.hidden && dock.element.open)) dock.update(flight, frame, force)
    autoWarp.update(latestAutoWarp)
    autoWarp.element.disabled = !!outcome
    alarmToast.update(latestAlarmToast, outcome ? undefined : latestAutoWarp)
    drawer.update(force || t < previousTime, latestAlarms, latestAutoWarp, frame)
    log.update(force)
    previousTime = t
  }

  function closeTransient() {
    const opened = dialogs.find(dialog => dialog.element.open)
    if (opened) { opened.close(); return true }
    const menu = menus.find(menu => menu.open)
    if (menu) { menu.open = false; menu.querySelector('summary')?.focus(); return true }
    if (arc.popoverOpen) { arc.closePopover(true); return true }
    return false
  }

  const unbind = onLocaleChange(() => { refreshLocalized(element); visibility.refreshLocale(); drawer.refreshLocale(); refresh(true) })
  result.hidden = true
  renderVisibility()
  return {
    element, selectCamera, closeTransient, cameraInset,
    get cameraStage() { return cameraStage },
    confirmReset() { if (restart.element.open) accept.click() },
    get ghosts() { return compare.ghosts },
    handleShortcut(action: KeyboardAction): boolean {
      if (action === 'toggleCleanView') { visibility.setClean(!visibility.clean); return true }
      if (visibility.handleShortcut(action, false)) return true
      const cameraIndex = CAM_ACTIONS.indexOf(action)
      if (cameraIndex >= 0) selectCamera(cameraIndex)
      else switch (action) {
        case 'togglePause': if (!flight?.outcome) callbacks.onTogglePause(); break
        case 'step': if (!flight?.outcome) callbacks.onStep(); break
        case 'rewind15s': if (flight) callbacks.onRewind(Math.max(0, flight.state.t - 15)); break
        case 'toggleMute': sound[0].mute.click(); break
        case 'resetFlight': requestRestart(); break
        case 'resetView':
        case 'resetViewAlt': callbacks.onResetView(); break
        case 'nextCamera': selectCamera((camera + 1) % modes.length); break
        case 'prevCamera': selectCamera((camera + modes.length - 1) % modes.length); break
        case 'toggleDecisionLog': if (log.element.open) log.close(); else log.open(); break
        case 'speedDown':
        case 'speedUp': {
          if (!flight) break
          const rate = flight.timeScale
          const available = availableSpeeds
          const target = action === 'speedUp' ? available.find(n => n > rate) : available.filter(n => n < rate).at(-1)
          if (target !== undefined || latestAutoWarp?.config.enabled) setSpeed(target ?? rate)
          break
        }
        default: return false
      }
      return true
    },
    setFlightVisible(visible: boolean) {
      element.hidden = !visible
      if (!visible) {
        closeParking()
        fitResultViewport()
        compare.hideGhosts()
        flight = undefined
        lastProfile = undefined
        if (visibility.clean) visibility.setClean(false)
      } else requestAnimationFrame(() => syncFooterHeight(false))
      syncPanels()
    },
    update(snapshot: LunarSimulation, current: LunarRenderFrame, frameRate: number, warp?: AutoWarpSnapshot,
      alarms: readonly TimelineAlarm[] = [], toast?: BilingualText) {
      const force = snapshot !== flight
      if (force) { userTouched.clear(); compare.setFlight(snapshot) }
      if (parkingTimer !== undefined && (force || current.phase !== 'TRANSFER_COAST')) closeParking()
      if ((snapshot.config.profile === 'CE4_ORBITAL_DESCENT' || current.vehicle === 'CHANGE5') && current.phase === 'TRANSFER_COAST' &&
          (force || frame.phase === 'ORBIT_COAST' || frame.phase === 'DEORBIT_BURN')) {
        parking.hidden = !visibility.isVisible('notifications')
        parkingTimer = window.setTimeout(closeParking, 9000)
      }
      flight = snapshot
      frame = current
      fps = frameRate
      latestAlarms = alarms
      latestAlarmToast = toast
      latestAutoWarp = warp
      refresh(force)
    },
    clearTransient() {
      swappedCamera = 0
      for (const dialog of dialogs) dialog.close()
      for (const menu of menus) menu.open = false
      arc.closePopover()
      revealControls(false)
      latestAlarmToast = undefined
      latestAutoWarp = undefined
      alarmToast.update()
      previousTime = -1
    },
    dispose() {
      closeParking()
      cameraInset.dispose()
      resize?.disconnect()
      viewport?.style.removeProperty('inset')
      listeners.abort()
      window.clearTimeout(hideTimer)
      unbind()
      visibility.dispose()
      arc.dispose()
      for (const dialog of dialogs) dialog.dispose()
      flight = undefined
      element.remove()
    },
  }
}
