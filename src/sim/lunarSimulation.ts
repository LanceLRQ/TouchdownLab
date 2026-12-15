import { LUNAR_ASCENT, LUNAR_COARSE_CAMERA, LUNAR_FULL_DESCENT, LUNAR_HOVER, LUNAR_LIMITS } from '@/core/lunar/lunarConstants'
import { CHANGE5_SPEC, lunarVehicleOfProfile, lunarVehicleSpec } from '@/core/lunar/lunarVehicles'
import { LunarTerrainField } from '@/core/lunar/lunarTerrain'
import { moonRadialUp, moonSphericalAltitudeM } from '@/core/lunar/moonGeometry'
import { isOrbitalLunarProfile } from '@/core/lunar/types'
import type {
  CoarseHazardMap, LidarScanObservation, LunarCommand, LunarDecision, LunarNavigation, LunarOutcome, LunarPhase, LunarRenderFrame,
  LunarSimConfig, LunarState, LunarTelemetrySample, OpticalCoarseObservation,
} from '@/core/lunar/types'
import { clamp, DEG, RAD, V } from '@/core/math'
import { MAX_DIVERT_M, selectCoarseTarget } from '@/guidance/lunar/coarseAvoidance'
import { createFullDescentPlan, guideFullDescent, type CoarseDivert } from '@/guidance/lunar/fullDescentGuidance'
import { createLunarGuidanceState, updateLunarGuidance } from '@/guidance/lunar/hdaGuidance'
import { hazardCellAt } from '@/guidance/lunar/siteSelector'
import { ascentCutoff, ascentPlan, guideLunarAscent, NOMINAL_MECO_S } from '@/guidance/lunar/lunarAscentGuidance'
import { createOrbitalPlan, osculatingOrbit } from '@/guidance/lunar/orbitalGuidance'
import { createAscentPad, integrateAscentDynamics } from '@/physics/lunar/ascentDynamics'
import { createInitialFullDescentState, createInitialLunarState, fullDescentAltitudeM, integrateLunarDynamics, lunarTiltRad } from '@/physics/lunar/lunarDynamics'
import { lunarNadirRange, readLunarNavigation, simulateLidarScan, simulateOpticalCoarseCamera } from '@/physics/lunar/sensorSimulation'
import { ascentPhase, insertionOutcome, lunarTerminalOutcome, nextLunarPhase, nextOrbitalPhase } from '@/vehicle/lunarStateMachine'
import type { Vec3 } from '@/types'
import { LUNAR_RATES, type LunarSchedule } from './lunarWarp'

export const LUNAR_PHYSICS_DT = 1 / 200
export const ORBIT_COAST_DT = 0.2
const COAST_TICKS = ORBIT_COAST_DT / LUNAR_PHYSICS_DT
const GUIDANCE_INTERVAL = 20
const OPTICAL_EXPOSURE_S = 0.25
export const LUNAR_PHASE_LABELS: Record<LunarPhase, LunarDecision['reason']> = {
  ASCENT_PREFLIGHT: ['起飞准备', 'Preflight'],
  ASCENT_VERTICAL: ['垂直上升调平', 'Vertical ascent'],
  ASCENT_PITCH_TURN: ['姿态程序转弯', 'Pitch turn'],
  ASCENT_ORBIT_INSERT: ['动力入轨', 'Powered insertion'],
  ASCENT_COAST: ['滑行验轨', 'Orbit verification'],
  ORBIT_COAST: ['100 km 环月圆轨滑行', '100 km circular orbit coast'],
  DEORBIT_BURN: ['远月点降轨点火', 'Apolune deorbit burn'],
  TRANSFER_COAST: ['椭圆转移轨滑行', 'Elliptical transfer coast'],
  MAIN_BRAKING: ['主减速', 'Main braking'],
  PITCH_UP: ['快速调整', 'Pitch-up'],
  COARSE_AVOIDANCE: ['光学粗避障', 'Optical coarse avoidance'],
  APPROACH_DESCENT: ['接近减速', 'Approach braking'],
  HOVER_SCAN: ['100 m 悬停扫描', '100 m hover scan'],
  AVOIDANCE_TRANSLATE: ['自主避障平移', 'Autonomous divert'],
  SLOW_DESCENT: ['垂直缓降', 'Final descent'],
  FREE_FALL_TOUCHDOWN: ['自由落体与四腿缓冲', 'Free fall and four-leg impact absorption'],
  SURFACE_SAMPLING: ['月面双采样与展旗', 'Surface sampling and flag deployment'],
  TOUCHDOWN: ['着陆完成', 'Landing complete'],
  FAILED: ['着陆失败', 'Landing failed'],
}
export const LUNAR_OUTCOME_LABELS: Record<LunarOutcome, LunarDecision['reason']> = {
  ASCENT_INSERTION_OK: ['入轨成功', 'Orbit achieved'],
  ASCENT_INSERTION_FAILED: ['入轨偏离', 'Insertion missed'],
  SAFE_TOUCHDOWN: ['安全着陆', 'Safe touchdown'],
  PAD_TILT_EXCEEDED: ['发射台倾角超过 8°，禁止月面起飞', 'Pad tilt exceeds 8° · liftoff inhibited'],
  HARD_LANDING: ['硬着陆', 'Hard landing'],
  NOZZLE_STRIKE: ['主喷管撞击', 'Main nozzle strike'],
  TIP_OVER: ['倾翻', 'Tip-over'],
  PROPELLANT_EXHAUSTED: ['推进剂耗尽', 'Propellant exhausted'],
}

export function lunarPhaseLabel(phase: LunarPhase, profile: LunarSimConfig['profile']): LunarDecision['reason'] {
  if (phase !== 'ORBIT_COAST') return LUNAR_PHASE_LABELS[phase]
  const km = lunarVehicleSpec(lunarVehicleOfProfile(profile)).orbit.altitudeM / 1000
  return [`${km} km 环月圆轨滑行`, `${km} km circular orbit coast`]
}

const SAMPLING_S = 30
const samplingEvents: Record<number, Pick<LunarDecision, 'code' | 'reason'>> = {
  0: { code: 'SAMPLING_START', reason: ['四腿稳定，开始钻取', 'Four legs stable · drilling started'] },
  10: { code: 'DRILL_DONE', reason: ['钻取 2 m，开始机械臂表取', 'Drilled 2 m · surface collection started'] },
  24: { code: 'SCOOP_DONE', reason: ['表取送样完成，封装 1,731 g 月壤', 'Delivered and sealed 1,731 g of regolith'] },
  25: { code: 'FLAG_DEPLOYED', reason: ['独立国旗展开', 'Flag deployed'] },
  [SAMPLING_S]: { code: 'SAMPLING_COMPLETE', reason: ['样品封装与起飞姿态确认完成', 'Sample seal and pad attitude verified'] },
}

function samplingFrame(elapsed: number): LunarRenderFrame['sampling'] {
  const armProgress = clamp((elapsed - 10) / 14, 0, 1)
  return {
    stage: elapsed < 10 ? 'DRILL' : elapsed < 24 ? 'SCOOP' : elapsed < 25 ? 'FLAG' : 'COMPLETE',
    progress: elapsed / SAMPLING_S, drillDepthM: 2 * Math.min(1, elapsed / 10),
    armProgress, flagProgress: clamp(elapsed - 24, 0, 1),
    sampleGrams: Math.round(1731 * armProgress),
  }
}

interface PendingScan {
  readonly nav: LunarNavigation
  readonly state: LunarState
  readonly type: 'SCAN_100' | 'SCAN_45'
  readonly readyTick: number
}
interface OpticalScan {
  readonly nav: LunarNavigation
  readonly observation?: OpticalCoarseObservation
  readonly map?: CoarseHazardMap
  readonly divert?: CoarseDivert
}
interface FlightSnapshot {
  readonly tick: number
  readonly state: LunarState
  readonly phaseEnteredAt: number
  readonly levelResidualRad?: number
  readonly cutoffEstimateS?: number
  readonly pdiAtS?: number
  readonly descent?: ReturnType<typeof createFullDescentPlan>
  readonly guidance: ReturnType<typeof createLunarGuidanceState>
  readonly command: LunarCommand
  readonly pendingScan?: PendingScan
  readonly scan?: LidarScanObservation
  readonly scanStartedAt?: number
  readonly gammaCutoff?: LunarRenderFrame['gammaCutoff']
  readonly optical?: OpticalScan
}

function inclinationError(state: LunarState, normal: Vec3) {
  const momentum = V.cross(moonRadialUp(state.position), state.velocity)
  return Math.atan2(V.length(V.cross(momentum, normal)), V.dot(momentum, normal))
}

/** Instantaneous display values use the same local vertical as the recorded samples. */
export function lunarMotion(state: LunarState, spherical: boolean) {
  const up = spherical ? moonRadialUp(state.position) : undefined
  const verticalSpeed = up ? V.dot(state.velocity, up) : state.velocity.z
  return {
    verticalSpeed,
    horizontalSpeed: up ? V.length(V.sub(state.velocity, V.scale(up, verticalSpeed))) : Math.hypot(state.velocity.x, state.velocity.y),
    tiltRad: lunarTiltRad(state, up),
  }
}

export function createLunarSimulation(input: LunarSimConfig, terminalOnly = false) {
  const spec = lunarVehicleSpec(lunarVehicleOfProfile(input.profile))
  const scanTicks = Math.round(spec.lidar.durationS / LUNAR_PHYSICS_DT)
  const circular = !terminalOnly && input.profile === spec.profile
  const maxRate = LUNAR_RATES[input.profile].at(-1)!
  const ascending = input.profile === 'CE5_SURFACE_ASCENT'
  const launch = ascending ? {
    ascentGuidance: input.ascentGuidance ?? 'EXPLICIT_ADAPTIVE', padTiltDeg: clamp(input.padTiltDeg ?? 2, 0, 15),
    ascentThrustBiasPct: clamp(input.ascentThrustBiasPct ?? 0, -5, 5), launchAzimuthDeg: input.launchAzimuthDeg ?? 90,
  } : undefined
  const config: LunarSimConfig = { ...input, ...launch,
    timeScale: Math.min(input.timeScale, maxRate),
    customObstacles: input.customObstacles.map(obstacle => ({ ...obstacle })) }
  const terrain = new LunarTerrainField(config)
  const spherical = ascending || !terminalOnly && isOrbitalLunarProfile(config.profile)
  const ascent = launch && {
    ...ascentPlan(launch.launchAzimuthDeg), mode: launch.ascentGuidance, scale: 1 + launch.ascentThrustBiasPct / 100,
  }
  const pad = ascent && createAscentPad(terrain, ascent.heading, launch.padTiltDeg * DEG, config.initialPropellantKg)
  const orbit = spherical && !ascending ? createOrbitalPlan(config) : undefined
  const descent = config.profile === 'CE4_FULL_DESCENT' ? orbit?.descent : undefined
  const initial: LunarState = pad ? pad.initial : descent ? createInitialFullDescentState(config.initialPropellantKg, descent.entry, spec)
    : orbit ? { ...createInitialFullDescentState(config.initialPropellantKg, orbit.entry, spec),
      phase: circular ? 'ORBIT_COAST' : 'TRANSFER_COAST' }
    : createInitialLunarState(terrain, config.initialPropellantKg, LUNAR_HOVER.initialAltitudeM, spec)
  const range = (position: Vec3) => spherical ? fullDescentAltitudeM(position, terrain) : lunarNadirRange(position, terrain)
  let flight: FlightSnapshot = {
    tick: 0, state: initial, phaseEnteredAt: 0, guidance: createLunarGuidanceState(),
    descent, pdiAtS: descent ? 0 : orbit?.pdiAtS,
    command: { thrustN: initial.thrustN, attitude: initial.attitude, cutoff: false },
  }
  let paused = true
  let timeScale = config.timeScale
  let stepCredit = 0
  const telemetry: LunarTelemetrySample[] = []
  const events: LunarDecision[] = [{ t: 0, code: 'PHASE', reason: lunarPhaseLabel(initial.phase, config.profile), position: initial.position }]
  const checkpoints: { flight: FlightSnapshot; telemetryLength: number; eventsLength: number }[] = []

  function ascentTelemetry(normal: Vec3) {
    const { state, cutoffEstimateS, levelResidualRad } = flight
    const { periluneM, apoluneM } = osculatingOrbit(state)
    return {
      periluneM, apoluneM, levelResidualRad, inclinationErrRad: inclinationError(state, normal),
      tGoS: cutoffEstimateS === undefined ? undefined : Math.max(0, cutoffEstimateS - state.t),
    }
  }

  function sample() {
    const state = flight.state
    telemetry.push({
      ...(ascent ? { ascent: ascentTelemetry(ascent.normal) } : {}),
      t: state.t, phase: state.phase, position: state.position,
      altitudeM: range(state.position), ...lunarMotion(state, spherical),
      propellantKg: state.propellantKg, thrustN: state.thrustN,
      rcsTorqueNm: state.rcsTorqueNm, nozzleClearanceM: state.nozzleClearanceM,
      legCompression: state.legs.map(leg => leg.compressionM),
    })
  }

  function checkpoint() {
    checkpoints.push({ flight, telemetryLength: telemetry.length, eventsLength: events.length })
  }

  // A partial coast step is for display only. Resume from its grid boundary so
  // frame cadence, single stepping and rewind cannot perturb the next RK4 step.
  let coastBase: FlightSnapshot | undefined
  function orbitalStep(targetTick: number, plan: NonNullable<typeof orbit>) {
    const { state: before, phaseEnteredAt } = flight
    let { pdiAtS = plan.pdiAtS, tick, descent } = flight
    const burning = before.phase === 'DEORBIT_BURN'
    const ignition = before.phase === 'ORBIT_COAST' ? spec.orbit.deorbitAtS : pdiAtS
    const coarse = !burning && !before.thrustN && !before.touchdown && range(before.position) > 10_000
      && ignition - before.t >= 10 + ORBIT_COAST_DT - 1e-8
    const nextTick = coarse ? tick + COAST_TICKS - tick % COAST_TICKS : tick + 1
    if (targetTick < nextTick) coastBase = flight
    const steps = Math.min(targetTick, nextTick) - tick
    tick += steps
    const dt = steps * LUNAR_PHYSICS_DT, t = tick * LUNAR_PHYSICS_DT
    const command = {
      thrustN: burning ? spec.mainEngine.maxN : 0, cutoff: !burning,
      attitude: plan.attitudeAt(before.position, pdiAtS - before.t,
        before.phase === 'TRANSFER_COAST' ? before.t - phaseEnteredAt : 0, 0.0011),
    }
    let state = integrateLunarDynamics(before, command, terrain, t, dt, true, spec)
    const perilune = burning ? osculatingOrbit(state).periluneM : Infinity
    const phase = nextOrbitalPhase(state, perilune, V.dot(state.velocity, moonRadialUp(state.position)), pdiAtS, spec)
    const changed = phase !== before.phase
    if (changed) {
      if (phase === 'TRANSFER_COAST') {
        // Locate cutoff inside this 5 ms step. A whole extra tick lowers perilune by ~60 m.
        let low = 0, high = dt
        for (let i = 0; i < 24; i++) {
          const mid = (low + high) / 2
          const candidate = integrateLunarDynamics(before, command, terrain, before.t + mid, mid, true, spec)
          if (osculatingOrbit(candidate).periluneM > LUNAR_FULL_DESCENT.initialAltitudeM) low = mid
          else { high = mid; state = candidate }
        }
        state = integrateLunarDynamics({ ...state, phase, thrustN: 0 }, { ...command, cutoff: true }, terrain, t, dt - high, true, spec)
        pdiAtS = t + osculatingOrbit(state).timeToPeriluneS
      } else if (phase === 'MAIN_BRAKING') {
        pdiAtS = t
        descent = createFullDescentPlan(state.propellantKg, state, spec)
      }
      state = { ...state, phase }
      events.push({ t, code: 'PHASE', reason: LUNAR_PHASE_LABELS[phase], position: state.position })
      events.push({ t, position: state.position, ...(phase === 'DEORBIT_BURN'
        ? { code: 'DEORBIT_IGNITION', reason: ['7500 N 反推降轨', '7500 N retrograde ignition'] }
        : phase === 'TRANSFER_COAST'
          ? { code: 'DEORBIT_CUTOFF', reason: ['近月点降至 15 km，降轨关机', 'Deorbit cutoff at 15 km target perilune'] }
          : { code: 'PDI_IGNITION', reason: ['近月点主减速点火', 'Powered descent ignition at perilune'] }) })
    }
    flight = { ...flight, tick, state, command, descent, pdiAtS, phaseEnteredAt: changed ? t : phaseEnteredAt }
    if (changed || tick % (burning ? GUIDANCE_INTERVAL : 400) === 0) sample()
    if (changed || tick % (burning ? 200 : 4000) === 0) checkpoint()
  }

  function ascentStep(plan: NonNullable<typeof ascent>, launchPad: NonNullable<typeof pad>) {
    const before = flight.state
    const tick = flight.tick + 1
    const dt = LUNAR_PHYSICS_DT, t = tick * dt
    let { command, phaseEnteredAt, levelResidualRad, cutoffEstimateS } = flight
    let state = integrateAscentDynamics(before, command, launchPad, plan.scale, t, dt)
    let cutoff = before.phase === 'ASCENT_COAST'
    if (before.phase === 'ASCENT_ORBIT_INSERT' && ascentCutoff(state, plan.mode)) {
      let low = 0, high = dt
      for (let i = 0; i < 24; i++) {
        const mid = (low + high) / 2
        const trial = integrateAscentDynamics(before, command, launchPad, plan.scale, before.t + mid, mid)
        if (ascentCutoff(trial, plan.mode)) { high = mid; state = trial }
        else low = mid
      }
      cutoff = true
      command = { attitude: state.attitude, thrustN: 0, cutoff: true }
      events.push({ t: state.t, position: state.position, code: 'MECO_ORBIT_INSERT',
        reason: ['主发动机关机，滑行验轨 20 s', 'MECO · 20 s orbit check'] })
      state = integrateAscentDynamics({ ...state, thrustN: 0 }, command, launchPad, plan.scale, t, dt - high)
    }
    const phase = ascentPhase(t, cutoff)
    const changed = phase !== before.phase
    const position = state.position
    if (changed) {
      phaseEnteredAt = t
      state = { ...state, phase }
      if (phase === 'ASCENT_PITCH_TURN') {
        levelResidualRad = lunarTiltRad(state, moonRadialUp(position))
        const angle = (levelResidualRad * RAD).toFixed(5)
        events.push({ t, position, code: 'VERTICAL_LEVELED', reason: [`调平残差 ${angle}°`, `Level residual ${angle}°`] })
      }
      events.push({ t, position, code: 'PHASE', reason: LUNAR_PHASE_LABELS[phase] })
      if (phase === 'ASCENT_VERTICAL') events.push({ t, position, code: 'UNLOCK_IGNITION',
        reason: ['解除压紧，3000 N 主发点火', 'Clamps released · 3000 N ignition'] })
      if (phase === 'ASCENT_PITCH_TURN') events.push({ t, position, code: 'PITCH_TURN_START',
        reason: ['转向目标轨道面', 'Turn into target plane'] })
      if (phase === 'ASCENT_ORBIT_INSERT') events.push(plan.mode === 'EXPLICIT_ADAPTIVE'
        ? { t, position, code: 'EXPLICIT_GUIDANCE_ENGAGED', reason: ['自适应显式制导接管', 'Adaptive explicit guidance engaged'] }
        : { t, position, code: 'OPEN_LOOP_ENGAGED', reason: ['按标称俯仰程序入轨', 'Nominal pitch program engaged'] })
    }
    if (tick % GUIDANCE_INTERVAL === 0 || changed) {
      const guided = guideLunarAscent(state, plan.normal, plan.mode, command)
      command = guided
      cutoffEstimateS = guided.tGoS === undefined ? undefined : t + guided.tGoS
    }
    let outcome: LunarOutcome | undefined
    if (state.propellantKg <= 0 && !cutoff) outcome = 'PROPELLANT_EXHAUSTED'
    else if (state.nozzleClearanceM < 0 && range(position) <= .23) outcome = 'ASCENT_INSERTION_FAILED'
    else if (cutoff && t - phaseEnteredAt >= LUNAR_ASCENT.coastS - 1e-9) {
      const { periluneM, apoluneM } = osculatingOrbit(state)
      outcome = insertionOutcome(periluneM, apoluneM, inclinationError(state, plan.normal))
    }
    if (outcome) {
      state = { ...state, outcome, thrustN: 0 }
      events.push({ t, position, code: 'OUTCOME', reason: LUNAR_OUTCOME_LABELS[outcome] })
    }
    flight = { ...flight, state, command, tick, phaseEnteredAt, cutoffEstimateS, levelResidualRad }
    if (changed || outcome || tick % GUIDANCE_INTERVAL === 0) sample()
    if (changed || tick % 200 === 0) checkpoint()
  }

  function physicsStep(): void {
    const fullDescent = flight.descent
    let { tick, state, phaseEnteredAt, guidance, command, pendingScan, scan, scanStartedAt, gammaCutoff, optical } = flight
    if (state.outcome) return
    const startingPhase = state.phase
    const guidanceTick = tick - Math.round((fullDescent?.brakingStartedAt ?? 0) / LUNAR_PHYSICS_DT)
    if (guidanceTick % GUIDANCE_INTERVAL === 0 && !state.gammaLatched) {
      let nav = readLunarNavigation(state, terrain)
      let phase: LunarPhase
      const highPhase = state.phase === 'MAIN_BRAKING' || state.phase === 'PITCH_UP' || state.phase === 'COARSE_AVOIDANCE'
      if (fullDescent && highPhase) {
        const altitudeM = range(state.position)
        nav = { ...nav, altitudeM, gammaCutoff: altitudeM <= LUNAR_LIMITS.gammaCutoffM }
        if (state.phase === 'COARSE_AVOIDANCE' && !optical && nav.altitudeM <= LUNAR_COARSE_CAMERA.altitudeM) {
          optical = { nav }
          events.push({ t: nav.t, code: 'COARSE_SCAN', position: nav.position,
            reason: ['约 2 km，启动月面光学成像。', 'At 2 km, starting optical surface imaging.'] })
        }
        if (optical && !optical.observation && nav.t - optical.nav.t >= OPTICAL_EXPOSURE_S) {
          const observation = simulateOpticalCoarseCamera(terrain, optical.nav, { seed: config.seed })
          const { map, target } = selectCoarseTarget(observation)
          optical = { ...optical, observation, map, divert: target ? { t: nav.t, from: nav.position, to: target } : undefined }
          events.push(target ? {
            t: nav.t, code: 'COARSE_TARGET_SELECTED', position: { ...target, z: 0 },
            reason: ['光学阴影与纹理判为安全，执行粗避障平移。', 'Optical shadow and texture analysis verified the coarse divert site.'],
          } : {
            t: nav.t, code: 'NO_TARGET', position: nav.position,
            reason: ['光学图内未确认可达安全区，保持当前进近点。', 'No reachable coarse site was verified. Holding the approach aimpoint.'],
          })
        }
        const aim = optical?.divert?.to ?? LUNAR_FULL_DESCENT.coarseAim
        const readyForHandover = Boolean(optical?.observation) && Math.hypot(nav.position.x - aim.x, nav.position.y - aim.y) < 2
          && Math.hypot(nav.velocity.x, nav.velocity.y) < 0.65
        phase = nextLunarPhase(state.phase, nav, false, false, {
          pitchUpAtS: fullDescent.pitchUpAtS, phaseSince: state.t - phaseEnteredAt,
          readyForHandover,
        })
        const guidedPhase = phase === 'APPROACH_DESCENT' ? 'COARSE_AVOIDANCE' : phase
        command = guideFullDescent(fullDescent, nav, guidedPhase, optical?.divert, readyForHandover)
      } else {
        let observation: LidarScanObservation | undefined
        if (pendingScan && tick >= pendingScan.readyTick) {
          const second = pendingScan.type === 'SCAN_45'
          observation = simulateLidarScan(terrain, pendingScan.nav, {
            spec, seed: config.seed ^ (second ? 0x45f19 : 0x100f19),
            noiseSigmaM: config.lidarNoiseSigmaM, spacingM: second ? 0.25 : 0.55,
          }, pendingScan.state)
          scan = observation
          pendingScan = undefined
        }
        const update = updateLunarGuidance(guidance, {
          spec, nav, phase: state.phase, phaseSince: state.t - phaseEnteredAt, strategy: config.strategy, scan: observation,
          approachTarget: optical ? optical.divert?.to ?? LUNAR_FULL_DESCENT.coarseAim : undefined,
        })
        ;({ memory: guidance, command } = update)
        events.push(...update.events)
        if (update.requestScan) {
          pendingScan = { type: update.requestScan, nav, state, readyTick: tick + scanTicks }
          scanStartedAt = state.t
        }
        phase = nextLunarPhase(state.phase, nav, update.readyToTranslate, update.readyToDescend)
      }
      if (phase !== state.phase) {
        state = { ...state, phase }
        phaseEnteredAt = state.t
        events.push({ t: state.t, code: 'PHASE', reason: LUNAR_PHASE_LABELS[phase], position: state.position })
      }
    }

    const before = state
    state = integrateLunarDynamics(state, command, terrain, ++tick * LUNAR_PHYSICS_DT, LUNAR_PHYSICS_DT, Boolean(fullDescent), spec)
    if (!before.gammaLatched && (state.gammaLatched || range(state.position) <= LUNAR_LIMITS.gammaCutoffM)) {
      gammaCutoff = { t: state.t, position: state.position, throttle: before.thrustN / spec.mainEngine.maxN }
      state = { ...state, phase: 'FREE_FALL_TOUCHDOWN', gammaLatched: true, thrustN: 0 }
      phaseEnteredAt = state.t
      events.push({
        t: state.t, code: 'GAMMA_CUTOFF', reason: ['γ 敏感器触发，主发动机硬关机', 'Gamma sensor triggered hard main-engine cutoff'],
        position: state.position,
      })
    }
    if (!before.touchdown && state.touchdown) events.push({
      t: state.touchdown.t, code: 'FIRST_CONTACT', reason: ['首条着陆腿触地', 'First landing leg contact'], position: state.position,
    })
    const outcome = lunarTerminalOutcome(state, isOrbitalLunarProfile(config.profile), spec)
    if (outcome === 'SAFE_TOUCHDOWN' && spec.id === 'CHANGE5' && !terminalOnly) {
      phaseEnteredAt = state.t
      state = { ...state, phase: 'SURFACE_SAMPLING', velocity: V.zero(), angularVelocity: V.zero(), rcsTorqueNm: V.zero() }
      events.push({ t: state.t, ...samplingEvents[0], position: state.position })
    } else if (outcome) {
      state = { ...state, outcome, phase: outcome === 'SAFE_TOUCHDOWN' ? 'TOUCHDOWN' : 'FAILED' }
      events.push({ t: state.t, code: 'OUTCOME', reason: LUNAR_OUTCOME_LABELS[outcome], position: state.position })
    }
    flight = { tick, state, phaseEnteredAt, descent: fullDescent, pdiAtS: flight.pdiAtS, guidance, command, pendingScan, scan, scanStartedAt, gammaCutoff, optical }
    const braking = fullDescent && state.phase === 'MAIN_BRAKING'
    if (tick % (braking ? 200 : GUIDANCE_INTERVAL) === 0 || outcome || fullDescent && state.phase !== startingPhase) sample()
    if (tick % (braking ? 1000 : 200) === 0) checkpoint()
  }

  // A settled stack stays fixed. Use integer ticks so skip and rewind cross the same event boundaries.
  function samplingTicks() {
    return flight.tick - Math.round(flight.phaseEnteredAt / LUNAR_PHYSICS_DT)
  }

  function samplingStep() {
    const tick = flight.tick + 1
    const t = tick * LUNAR_PHYSICS_DT
    const elapsed = (samplingTicks() + 1) * LUNAR_PHYSICS_DT
    const state = { ...flight.state, t }
    const event = samplingEvents[elapsed]
    if (event) events.push({ ...event, t, position: state.position })
    if (elapsed === SAMPLING_S) {
      state.phase = 'TOUCHDOWN'
      state.outcome = 'SAFE_TOUCHDOWN'
      events.push({ t, code: 'OUTCOME', reason: LUNAR_OUTCOME_LABELS[state.outcome], position: state.position })
    }
    flight = { ...flight, tick, state }
    if (tick % GUIDANCE_INTERVAL === 0 || event) sample()
    if (event) checkpoint()
  }

  function runSteps(steps: number) {
    if (steps <= 0) return
    const target = flight.tick + steps
    if (coastBase) { flight = coastBase; coastBase = undefined }
    while (flight.tick < target && !flight.state.outcome) {
      if (ascent && pad) ascentStep(ascent, pad)
      else if (orbit && !flight.descent) orbitalStep(target, orbit)
      else if (flight.state.phase === 'SURFACE_SAMPLING') samplingStep()
      else physicsStep()
    }
  }

  function stepBy(seconds = LUNAR_PHYSICS_DT) {
    runSteps(Math.floor(seconds / LUNAR_PHYSICS_DT + 1e-9))
  }

  function advance(wallSeconds: number) {
    if (paused || flight.state.outcome || wallSeconds <= 0) return 0
    stepCredit += Math.min(wallSeconds, 0.25) * timeScale / LUNAR_PHYSICS_DT
    const steps = Math.floor(stepCredit)
    stepCredit -= steps
    const previous = flight.tick
    runSteps(steps)
    return flight.tick - previous
  }

  function rewindTo(seconds: number): number {
    const target = Math.max(0, Math.min(flight.tick, Math.floor(seconds / LUNAR_PHYSICS_DT + 1e-9)))
    let index = checkpoints.length - 1
    while (checkpoints[index].flight.tick > target) index--
    const point = checkpoints[index]
    coastBase = undefined
    flight = point.flight
    events.length = point.eventsLength
    telemetry.length = point.telemetryLength
    checkpoints.length = index + 1
    stepCredit = 0
    paused = true
    runSteps(target - flight.tick)
    return flight.state.t
  }

  sample()
  checkpoint()
  return {
    config, terrain, stepBy, advance, rewindTo,
    skipSampling() {
      if (flight.state.phase === 'SURFACE_SAMPLING') runSteps(SAMPLING_S / LUNAR_PHYSICS_DT - samplingTicks())
    },
    get state() { return flight.state },
    get outcome() { return flight.state.outcome },
    get telemetry(): readonly LunarTelemetrySample[] { return telemetry },
    get events(): readonly LunarDecision[] { return events },
    get paused() { return paused },
    setPaused(next: boolean) { paused = next },
    get accumulatedTimeS() { return stepCredit * LUNAR_PHYSICS_DT },
    get timeScale() { return timeScale },
    setTimeScale(next: number) { if (Number.isFinite(next) && next > 0) timeScale = Math.min(next, maxRate) },
    get pitchUpAtS() { return flight.descent?.pitchUpAtS },
    get brakingStartedAt() { return flight.descent?.brakingStartedAt },
    get referenceOrbits() { return ascent?.referenceOrbits ?? orbit?.referenceOrbits },
    get orbitalElements() {
      if (ascent) return osculatingOrbit(flight.state)
      if (flight.descent || flight.pdiAtS === undefined) return
      // A circular orbit has no unique perilune. Count down to the scheduled PDI until cutoff fixes it.
      return { ...osculatingOrbit(flight.state), timeToPeriluneS: Math.max(0, flight.pdiAtS - flight.state.t) } as const
    },
    get estimatedSchedule(): LunarSchedule {
      if (ascent) {
        const { dryMassKg, initialPropellantKg } = CHANGE5_SPEC.ascender
        const ratio = (dryMassKg + config.initialPropellantKg) / (dryMassKg + initialPropellantKg)
        const ascentCutoffS = flight.state.phase === 'ASCENT_COAST' ? flight.phaseEnteredAt
          : flight.cutoffEstimateS ?? (ascent.mode === 'OPEN_LOOP_PITCH' ? NOMINAL_MECO_S : NOMINAL_MECO_S * ratio / ascent.scale)
        return { ascentCutoffS, guidanceMode: ascent.mode }
      }
      const pdiIgnitionS = flight.pdiAtS
      const pitchUpS = flight.descent?.pitchUpAtS ?? (orbit && pdiIgnitionS !== undefined ? pdiIgnitionS + orbit.descent.pitchUpAtS : undefined)
      // Nominal optical, LiDAR and cutoff delays from the pitch-up gate (seed 42).
      return {
        deorbitIgnitionS: circular ? spec.orbit.deorbitAtS : undefined,
        pdiIgnitionS, pitchUpS, coarseScanS: pitchUpS === undefined ? undefined : pitchUpS + 82,
        hoverScanS: pitchUpS === undefined ? 13 : pitchUpS + (spec.id === 'CHANGE5' ? 139 : 135),
        gammaCutoffS: pitchUpS === undefined ? 59 : pitchUpS + (spec.id === 'CHANGE5' ? 187 : pdiIgnitionS ? 180 : 177),
      }
    },
    get selection() { return flight.guidance.selection },
    coarseReachM: MAX_DIVERT_M,
    get surfaceBelow() {
      const { map } = flight.guidance
      if (!map) return
      const { x, y } = flight.state.position
      const cell = hazardCellAt(map, x, y)
      if (cell >= 0) return { slopeRad: map.slopeRad[cell], roughnessM: map.roughnessM[cell] }
    },
    get frame(): LunarRenderFrame {
      const { state, guidance, scan, scanStartedAt, optical } = flight
      const settled = state.phase === 'SURFACE_SAMPLING' || state.outcome
      const padTiltRad = spec.id === 'CHANGE5' && state.touchdown && settled ? lunarTiltRad(state) : undefined
      return {
        vehicle: spec.id,
        ...(pad && ascent ? { ascent: {
          padPosition: pad.padPosition, padAttitude: pad.padAttitude, padTiltRad: pad.padTiltRad,
          separated: state.phase !== 'ASCENT_PREFLIGHT', clearanceM: state.nozzleClearanceM,
          deflectorPlume: clamp(state.thrustN / CHANGE5_SPEC.ascender.engine.thrustN, 0, 1) * clamp(1 - state.nozzleClearanceM / 12, 0, 1),
          ...ascentTelemetry(ascent.normal), guidanceMode: ascent.mode,
        } } : {}),
        ...(spec.id === 'CHANGE5' && padTiltRad !== undefined ? {
          padTiltRad, padTiltOk: padTiltRad <= spec.padTiltLimitRad + 1e-12,
          sampling: !terminalOnly && (state.phase === 'SURFACE_SAMPLING' || state.phase === 'TOUCHDOWN')
            ? samplingFrame(samplingTicks() * LUNAR_PHYSICS_DT) : undefined,
        } : {}),
        t: state.t, phase: state.phase, position: state.position, attitude: state.attitude,
        altitudeM: range(state.position),
        ...(spherical ? { profile: config.profile, referenceOrbits: ascent?.referenceOrbits ?? orbit?.referenceOrbits, sphericalAltitudeM: moonSphericalAltitudeM(state.position),
          opticalScanStartedAt: optical?.nav.t, opticalScan: optical?.observation,
          coarseHazardMap: optical?.map, coarseTarget: optical?.divert?.to } : {}),
        gammaCutoff: flight.gammaCutoff, mainThrottle: state.thrustN / (ascent ? CHANGE5_SPEC.ascender.engine.thrustN : spec.mainEngine.maxN),
        rcsThrottle: V.scale(state.rcsTorqueNm, 1 / (ascent ? CHANGE5_SPEC.ascender.rcs.maxTorqueNm : spec.rcs.maxTorqueNm)),
        legCompression: pad?.legOffsets ?? state.legs.map(leg => leg.compressionM),
        scan, scanStartedAt, hazardMap: guidance.map, target: guidance.target, plannedPath: guidance.plannedPath,
        plannedPathBreaks: guidance.plannedPathBreaks,
      }
    },
  }
}

export type LunarSimulation = ReturnType<typeof createLunarSimulation>
