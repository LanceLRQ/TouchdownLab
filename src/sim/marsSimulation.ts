import type { Vec3 } from '@/types'
import { G0 } from '@/core/constants'
import { clamp, DEG, Q, RAD, smoothstep, V } from '@/core/math'
import {
  defaultMarsConfig, MarsTerrainField, TIANWEN1_SPEC as spec, MARS_LEG_DELAY_S, MARS_LEG_DURATION_S, MARS_IGNITION_DELAY_S,
} from '@/core/mars'
import { marsRcsOutput } from '@/core/mars/tianwen1Rcs'
import type {
  MarsCandidate, MarsDecisionEntry, MarsEdlPhase, MarsExtrema, MarsFlightEvent,
  MarsManualAvoidanceDir, MarsNavigation, MarsOutcome, MarsRenderFrame, MarsRoverPhase, MarsSimConfig,
  MarsSiteRunMetrics, MarsState, MarsTelemetrySample,
} from '@/core/mars'
import { marsPoweredControl, stepMarsEntryRcs } from '@/control/marsControl'
import {
  evaluateManualMarsSite, guideMarsEntry, marsAvoidanceVelocity, marsBankCommand, marsChuteSequence, scanMarsHda, selectMarsCoarseTarget,
} from '@/guidance/mars'
import {
  integrateMarsHeating, marsAeroCoefficients, marsBackshellSeparation, marsChute, marsChuteFailure,
  marsEntryAttitude, marsFlightData, marsInitialEntry, marsLandingOutcome, predictMarsImpact, releaseMarsDebris,
  stepMarsChuteSwing, stepMarsCoast, stepMarsDebris, stepMarsEntry, stepMarsLander, stepMarsOrbiter,
} from '@/physics/mars'

const UP = V.create(0, 0, 1)
const OBSERVE_S = 15
const SCAN_S = 3
const { deckHeightM, rampStartM, rampEndM } = spec.rover
const SELFIE_ANGLE = 42 * DEG
const SELFIE_SPOT_M = 3.55
const ROCK_CLEARANCE_M = .55

// 向量、四元数、DEM 和制导结果均整项替换。只复制会原地更新的闸门、机构和车辙。
function copyState(state: MarsState, tracks = state.rover.tracks.slice()): MarsState {
  return { ...state, manualGates: { ...state.manualGates }, manualSite: { ...state.manualSite },
    rover: { ...state.rover, tracks } }
}

function metrics(s: MarsState): MarsSiteRunMetrics {
  const slopeDeg = (s.target?.slopeRad ?? 0) * RAD, roughnessM = s.target?.roughnessM ?? 0
  const tiltDeg = V.angleBetween(Q.rotate(s.attitudeEnu, UP), UP) * RAD
  const score = s.outcome === 'SAFE_TOUCHDOWN'
    ? clamp(90 - 2 * slopeDeg - 80 * roughnessM - tiltDeg + s.propellantKg / 25, 0, 100) : 0
  return { target: s.target, outcome: s.outcome!, slopeDeg, roughnessM, tiltDeg, score,
    propellantRemainingKg: s.propellantKg, touchdownVerticalMps: s.touchdown?.verticalSpeedMps }
}

export function createMarsSimulation(input: Partial<MarsSimConfig> = {}) {
  const config = defaultMarsConfig(input)
  const terrain = new MarsTerrainField(config)
  const orbit = config.profile === 'TW1_ORBIT_SEP', hover = config.profile === 'TW1_HOVER_HDA'
  const initial = hover ? { positionEnu: V.create(0, 0, terrain.heightAt(0, 0) + 200),
    velocityEnu: V.create(0, 0, -9.5), entryTimeS: 0 } : marsInitialEntry(config)
  const { positionEnu, velocityEnu, entryTimeS } = initial
  // 短剖面继承标称进入段在展翼前已积累的热载荷，峰值统计只覆盖本次飞行。
  const heatLoadJpm2 = config.profile === 'TW1_CHUTE_TO_LAND' ? 38.36e6 : 0
  let flow = marsFlightData(initial, config)
  const attitudeEnu = hover ? Q.identity() : marsEntryAttitude(flow, 0, 0)
  let s: MarsState = {
    t: 0, phase: orbit ? 'ORBIT_APPROACH' : hover ? 'POWERED_DESCENT' : entryTimeS ? 'ENTRY_COAST' : 'HYPERSONIC_ENTRY',
    phaseStartedAtS: 0, positionEnu, velocityEnu, attitudeEnu,
    omegaBody: V.zero(), bankDeg: 0, bankCmdDeg: 0, bankRateDegS: 0, rcsTorqueBody: V.zero(),
    propellantKg: config.initialPropellantKg, thrustN: 0, entryRcsUsedKg: 0, rcsDuty: [],
    navigationMode: hover ? 'RADAR_INS' : 'INS', navPositionErrorM: V.zero(), navVelocityErrorMps: V.zero(),
    chuteSwingRateRadS: 0, chuteDeltaVMps: 0,
    massKg: (hover ? spec.dryMassKg : spec.entryMassKg - spec.propellantKg) + config.initialPropellantKg,
    heatLoadJpm2, charProgress: heatLoadJpm2 / spec.maxHeatLoadJpm2, trimWingDeploy: hover ? 1 : 0, heatshieldAttached: !hover,
    backshellAttached: !hover, chuteAttached: false, mortarCapEjected: hover, chuteInflation: 0, chuteSwingRad: 0,
    legDeployRatio: hover ? 1 : 0, legStrokes: [0, 0, 0, 0], legPlasticM: [0, 0, 0, 0],
    nozzleClearanceM: flow.altitudeAglM - 0.8, scanProgress: 0, recoveringApproach: false,
    orbiter: orbit ? { positionEnu, velocityEnu, separated: false, thrustN: 0, burnDirectionEnu: V.zero() } : undefined,
    manualGates: { enabled: config.manualEdlGates, bankBiasDeg: 0, bankReversed: false, avoidanceDir: 'AUTO',
      machOk: false, qOk: false, aoaOk: false, backshellWarning: false },
    manualSite: { enabled: config.manualSitePick, status: 'IDLE', showAiHint: false, peekedAi: false },
    rover: { phase: 'STOWED', phaseStartedAtS: 0, attitudeEnu, yawRad: 0,
      positionEnu: V.add(positionEnu, Q.rotate(attitudeEnu, V.create(0, 0, deckHeightM))),
      wheelSpinRad: 0, odometerM: 0, rampDeploy: 0, unfold: 0, rolloff: 0, tracks: [],
      throttle: 0, steer: 0, blocked: false, selfieReady: false },
  }
  const telemetry: MarsTelemetrySample[] = [], events: MarsFlightEvent[] = [], decisions: MarsDecisionEntry[] = []
  const extrema: MarsExtrema = { peakAeroG: 0, peakGLoad: 0, peakHeatFluxWpm2: 0, peakOpeningLoadN: 0 }
  let guide: ReturnType<typeof guideMarsEntry> | undefined
  let avoidance: Vec3 | undefined
  let descentRight: Vec3 | undefined
  let gLoad = 0, openingLoadN = 0
  let paused = true, rate = config.timeScale, budget = 0
  const tick = () => Math.round(s.t * 100)
  const height = (p: Vec3) => p.z - terrain.heightAt(p.x, p.y)
  const altitude = () => s.backshellAttached ? flow.altitudeAglM : height(s.positionEnu)
  const aoa = () => s.heatshieldAttached ? marsAeroCoefficients(flow.mach, s.trimWingDeploy).aoaDeg : 0
  const nav = (): MarsNavigation => ({ t: s.t, position: V.add(s.positionEnu, s.navPositionErrorM),
    velocity: V.add(s.velocityEnu, s.navVelocityErrorMps), propellantKg: s.propellantKg, altitudeM: altitude() + s.navPositionErrorM.z })

  // 误差状态积分：IMU 零偏导致漂移。抛大底后用测距、测速修正，缓降时避开羽流干扰。
  function navigate(state: MarsState, dt: number) {
    const bias = V.create(.00012, -.00016, .00024)
    state.navVelocityErrorMps = V.add(state.navVelocityErrorMps, V.scale(bias, dt))
    state.navPositionErrorM = V.add(state.navPositionErrorM, V.scale(state.navVelocityErrorMps, dt))
    if (state.navigationMode !== 'RADAR_INS') return
    const range = Math.max(0, state.positionEnu.z)
    const noise = V.create(Math.sin(state.t * .61), Math.cos(state.t * .47), Math.sin(state.t * .97))
    const gain = 1 - Math.exp(-dt / .45)
    state.navPositionErrorM = V.lerp(state.navPositionErrorM, V.scale(noise, range * .0002), gain)
    state.navVelocityErrorMps = V.lerp(state.navVelocityErrorMps, V.scale(noise, .004), gain)
  }

  function snapshot() {
    // 车辙只追加，回拨时从当前轨迹截取前缀，避免每个快照都保留整条轨迹。
    return { state: copyState(s, []), tracksLength: s.rover.tracks.length, guide, avoidance, descentRight, gLoad, openingLoadN, extrema: { ...extrema },
      telemetryLength: telemetry.length, eventsLength: events.length, decisionsLength: decisions.length }
  }
  type Checkpoint = ReturnType<typeof snapshot>
  const history: Checkpoint[] = []
  let hoverDecision: Checkpoint | undefined
  function checkpoint() {
    // 手动指令可在两个积分步之间触发事件，连同初始状态一起在保存快照前采样。
    if (history.at(-1)?.eventsLength !== events.length) telemetry.push(sample())
    history.push(snapshot())
  }

  function sample(): MarsTelemetrySample {
    const verticalSpeedMps = flow.verticalSpeedMps
    return {
      t: s.t, phase: s.phase, positionEnu: s.positionEnu, velocityEnu: s.velocityEnu,
      altitudeM: flow.altitudeAglM, altitudeAglM: altitude(), remainingM: flow.remainingM,
      speedMps: V.length(s.velocityEnu), airSpeedMps: flow.airSpeedMps, verticalSpeedMps,
      horizontalSpeedMps: V.length(V.rejectFrom(s.velocityEnu, flow.upEnu)),
      tiltDeg: V.angleBetween(Q.rotate(s.attitudeEnu, UP), flow.upEnu) * RAD,
      massKg: s.massKg, propellantKg: s.propellantKg, thrustN: s.thrustN, throttle: s.thrustN / spec.mainEngine.maxN,
      gLoad, heatFluxWpm2: flow.heatFluxWpm2, wallTempK: flow.wallTempK, heatLoadJpm2: s.heatLoadJpm2,
      charProgress: s.charProgress, blackout: flow.blackout, mach: flow.mach, dynamicPressurePa: flow.dynamicPressurePa,
      aoaDeg: aoa(), bankDeg: s.bankDeg, bankCmdDeg: s.bankCmdDeg, trimWingDeploy: s.trimWingDeploy,
      chuteInflation: s.chuteInflation, openingLoadN, legDeployRatio: s.legDeployRatio, navigationMode: s.navigationMode,
      entryRcsUsedKg: s.entryRcsUsedKg, plasmaActive: flow.plasmaActive,
    }
  }
  function event(code: MarsFlightEvent['code'], t = s.t, position = s.positionEnu) {
    events.push({ t, phase: s.phase, code, positionEnu: position, altitudeAglM: position === s.positionEnu ? altitude() : height(position), mach: flow.mach,
      dynamicPressurePa: flow.dynamicPressurePa, aoaDeg: aoa() })
  }
  function transition(phase: MarsEdlPhase, code: MarsFlightEvent['code'] = phase) {
    s.phase = phase
    s.phaseStartedAtS = s.t
    event(code)
  }

  function commandBank() {
    s.bankCmdDeg = s.phase === 'HYPERSONIC_ENTRY' ? marsBankCommand(guide?.nominalDeg ?? 0, s.manualGates) : 0
  }
  function updateEntryGuide() {
    const gates = s.phase === 'HYPERSONIC_ENTRY' ? s.manualGates : undefined
    const estimate = marsFlightData({
      positionEnu: V.add(s.positionEnu, s.navPositionErrorM), velocityEnu: V.add(s.velocityEnu, s.navVelocityErrorMps),
    }, config)
    guide = guideMarsEntry({ ...estimate, t: s.t }, config, guide?.memory, gates)
    s.bankCmdDeg = gates ? guide.bankCmdDeg : 0
    const { reversalActive, predictedRangeErrorM, iterations } = guide
    decisions.push({ t: s.t, phase: s.phase, bankCmdDeg: s.bankCmdDeg, reversalActive, predictedRangeErrorM, iterations })
    if (reversalActive) event('BANK_REVERSAL')
  }
  function sequence() {
    const result = marsChuteSequence(flow.mach, flow.dynamicPressurePa, aoa(), altitude(),
      s.chuteTimeS === undefined ? undefined : s.t - s.chuteTimeS, s.chuteDeltaVMps)
    const { machOk, qOk, aoaOk } = result
    Object.assign(s.manualGates, { machOk, qOk, aoaOk })
    return result
  }
  function trim() {
    transition('TRIM_WING_DEPLOY')
    s.bankCmdDeg = 0
  }
  function deployChute() {
    s.mortarCapEjected = true
    s.chuteTimeS = s.t
    const failure = marsChuteFailure(flow.mach, flow.dynamicPressurePa, aoa())
    if (failure) return finish(failure)
    s.chuteAttached = true
    s.rcsDuty = []
    s.rcsTorqueBody = V.zero()
    s.bankRateDegS = 0
    s.bankCmdDeg = 0
    transition('PARACHUTE_DESCENT')
  }
  function separateBackshell() {
    const body = releaseMarsDebris('BACKSHELL', s, s.t)
    const impact = predictMarsImpact(body, config, terrain)
    s.backshellDebris = { ...body, predictedImpactEnu: impact }
    s.backshellExclusion = { x: impact.x, y: impact.y, radiusM: 45 }
    s.chuteAttached = s.backshellAttached = false
    s.chuteInflation = s.chuteSwingRad = s.chuteSwingRateRadS = openingLoadN = 0
    s.rcsDuty = []
    s.rcsTorqueBody = V.zero()
    s.massKg = spec.dryMassKg + s.propellantKg
    s.nozzleClearanceM = altitude() - 0.8
    avoidance = marsAvoidanceVelocity(s, flow.windEnu, s.backshellExclusion, s.manualGates.enabled ? s.manualGates.avoidanceDir : 'AUTO')
    transition('POWERED_DESCENT')
  }

  function flyEntry(dt: number, t: number) {
    const previous = flow
    const coast = s.t < entryTimeS
    if (coast) {
      Object.assign(s, stepMarsCoast(s, dt))
    } else {
      navigate(s, dt)
      if (!s.chuteAttached) {
        const { totalN, ...roll } = stepMarsEntryRcs(s, s.bankCmdDeg, dt)
        Object.assign(s, roll)
        // 背罩气动段姿控剂已经计入进入质量，与着陆平台的推进剂分账。
        const used = totalN * dt / (G0 * spec.mainEngine.ispS)
        s.entryRcsUsedKg += used
        s.massKg -= used
      }
      s.omegaBody = V.create(0, 0, -s.bankRateDegS * DEG)
      if (s.phase === 'TRIM_WING_DEPLOY' || s.chuteAttached) {
        s.trimWingDeploy = Math.min(1, s.trimWingDeploy + dt / spec.trimWingDurationS)
      }
      const chute = marsChute(s.chuteTimeS === undefined ? 0 : t - s.chuteTimeS, flow.mach, flow.dynamicPressurePa)
      s.chuteInflation = chute.inflation
      openingLoadN = chute.openingLoadN
      const next = stepMarsEntry(s, config, dt, chute.cdAreaM2)
      s.positionEnu = next.positionEnu
      s.velocityEnu = next.velocityEnu
      gLoad = next.gLoad
      if (s.chuteAttached) s.chuteDeltaVMps += next.aeroDeltaVMps
      if (!s.chuteAttached) extrema.peakAeroG = Math.max(extrema.peakAeroG, gLoad)
      extrema.peakGLoad = Math.max(extrema.peakGLoad, gLoad)
      extrema.peakOpeningLoadN = Math.max(extrema.peakOpeningLoadN, openingLoadN)
    }
    s.t = t
    flow = marsFlightData(s, config)
    if (s.heatshieldAttached && !coast) {
      Object.assign(s, integrateMarsHeating(s.heatLoadJpm2, previous.heatFluxWpm2, flow.heatFluxWpm2, dt))
      extrema.peakHeatFluxWpm2 = Math.max(extrema.peakHeatFluxWpm2, flow.heatFluxWpm2)
      if (flow.plasmaActive !== previous.plasmaActive) event(flow.plasmaActive ? 'PLASMA_START' : 'PLASMA_END')
      if (flow.blackout !== previous.blackout) event(flow.blackout ? 'BLACKOUT_START' : 'BLACKOUT_END')
    }
    const elapsed = s.chuteTimeS === undefined ? undefined : t - s.chuteTimeS
    const cross = V.cross(flow.airflowDirectionEnu, flow.upEnu)
    if (V.lengthSq(cross) > 0.04) descentRight = V.normalize(cross)
    if (elapsed !== undefined) {
      Object.assign(s, stepMarsChuteSwing(s.chuteSwingRad, s.chuteSwingRateRadS, openingLoadN / s.massKg,
        previous.airflowDirectionEnu, previous.upEnu, descentRight, dt))
      if (elapsed >= 8) s.omegaBody = V.create(0, s.chuteSwingRateRadS, 0)
    }
    s.attitudeEnu = marsEntryAttitude(flow, s.bankDeg, s.trimWingDeploy, elapsed, descentRight, s.chuteSwingRad)
    if (coast) {
      if (orbit && t === 15) transition('ORBITER_SEPARATION')
      if (orbit && t === 45) transition('ENTRY_COAST', 'AVOIDANCE_BURN')
      if (t === entryTimeS) transition('HYPERSONIC_ENTRY', 'ENTRY_INTERFACE')
    }
    if (gLoad > spec.maxG) return finish('OVERLOAD_EXCEEDED')
    if (s.charProgress >= 1) return finish('THERMAL_EXCEEDED')
    if (flow.altitudeAglM <= 0) return finish('HARD_LANDING')
    if (tick() % 50 === 0 && (s.phase === 'HYPERSONIC_ENTRY' || s.phase === 'TRIM_WING_DEPLOY')) updateEntryGuide()
    const seq = sequence()
    const auto = !s.manualGates.enabled
    if (s.phase === 'HYPERSONIC_ENTRY' && auto && seq.deployTrimWing) trim()
    if (s.phase === 'TRIM_WING_DEPLOY' && auto && seq.deployChute) deployChute()
    if (s.phase === 'PARACHUTE_DESCENT' && seq.jettisonHeatshield) {
      const body = releaseMarsDebris('HEATSHIELD', s, t)
      s.heatshieldDebris = { ...body, predictedImpactEnu: predictMarsImpact(body, config, terrain) }
      // 雷达开机时已错过正常点火高度，改在乌托邦预定瞄准点上空重新建立 800 m 光学进近。
      s.recoveringApproach = seq.separateBackshell
      s.heatshieldAttached = false
      s.navigationMode = 'RADAR_INS'
      s.massKg -= spec.heatshieldMassKg
      transition('HEATSHIELD_JETTISON')
    }
    if (s.phase === 'HEATSHIELD_JETTISON') {
      if (auto && seq.separateBackshell) separateBackshell()
    }
  }

  function updateDebris(t: number, dt: number) {
    if (s.heatshieldDebris && s.legDeployRatio < 1) {
      const age = Math.round((t - s.heatshieldDebris.releasedAtS - MARS_LEG_DELAY_S) * 100) / 100
      if (age >= 0 && age < dt) event('LEGS_DEPLOY')
      s.legDeployRatio = smoothstep(0, MARS_LEG_DURATION_S, age)
      if (s.legDeployRatio === 1) event('LEGS_LOCKED')
    }
    if (s.heatshieldDebris && !s.heatshieldDebris.impactEnu && t > s.heatshieldDebris.releasedAtS) {
      const body = s.heatshieldDebris = stepMarsDebris(s.heatshieldDebris, config, terrain, t, dt)
      if (body.impactEnu) event('HEATSHIELD_IMPACT', body.impactTimeS, body.impactEnu)
    }
    if (s.backshellDebris && !s.backshellDebris.impactEnu && t > s.backshellDebris.releasedAtS) {
      const body = stepMarsDebris(s.backshellDebris, config, terrain, t, dt)
      const check = marsBackshellSeparation(body, s, t)
      s.manualGates.backshellWarning = check.warning
      if (body.impactEnu || Math.floor(t) !== Math.floor(t - dt)) {
        const point = body.impactEnu ?? predictMarsImpact(body, config, terrain)
        body.predictedImpactEnu = point
        s.backshellExclusion = { x: point.x, y: point.y, radiusM: 45 }
      }
      s.backshellDebris = { ...body, minSeparationM: check.minSeparationM }
      if (body.impactEnu) event('BACKSHELL_IMPACT', body.impactTimeS, body.impactEnu)
      if (check.collision && !s.outcome) finish('BACKSHELL_COLLISION')
    }
  }

  // 人工与 AI 快算共用同一固定步、推力分配和触地判据，后者只写自己的状态。
  function poweredStep(state: MarsState, data: typeof flow, dt: number, t: number) {
    navigate(state, dt)
    const { target, coarseTarget } = state
    const p = V.add(state.positionEnu, state.navPositionErrorM)
    const v = V.add(state.velocityEnu, state.navVelocityErrorMps)
    const mode = state.recoveringApproach ? 'RECOVER' : state.phase === 'FINAL_DESCENT' ? 'FINAL' : target ? 'TRANSLATE'
      : hover || state.phase === 'HOVER_HDA' ? 'HOVER' : 'APPROACH'
    const elapsed = t - (state.backshellDebris?.releasedAtS ?? 0)
    const coasting = !!state.backshellDebris && elapsed < MARS_IGNITION_DELAY_S - 1e-8
    const altitudeM = mode === 'FINAL' ? p.z - target!.z : height(state.positionEnu) + state.navPositionErrorM.z
    const cmd = coasting ? { thrustN: 0, rcsTorqueBody: V.zero(), rcsDuty: [] } : marsPoweredControl(
      { ...state, positionEnu: p, velocityEnu: v }, {
        altitudeM, target: target ?? coarseTarget ?? (hover || state.recoveringApproach ? V.zero() : V.add(p, V.scale(v, 5))),
        mode, yawRad: target?.yawRad, avoidanceVelocityEnu: elapsed <= MARS_IGNITION_DELAY_S + 7 ? avoidance : undefined,
      })
    Object.assign(state, stepMarsLander(state, cmd, terrain, t, dt, data.windEnu, data.density))
    if (state.thrustN > 0 && state.engineIgnitionS === undefined) state.engineIgnitionS = hover ? 0 : t
    state.t = t
    state.massKg = spec.dryMassKg + state.propellantKg
    if (target && mode === 'TRANSLATE' && altitudeM <= 20.5
      && Math.hypot(target.x - p.x, target.y - p.y) < 0.5
      && Math.hypot(v.x, v.y) < 0.35) {
      state.navigationMode = 'TERMINAL_INS'
      state.phase = 'FINAL_DESCENT'
      state.phaseStartedAtS = t
    }
    return marsLandingOutcome(state, t)
  }

  function compareSites(start: Checkpoint) {
    const ai = copyState(start.state)
    ai.target = ai.manualSite.aiTarget
    const aiPath = [ai.positionEnu]
    while (!ai.outcome) {
      const dt = ai.nozzleClearanceM < 6 ? 0.01 : 0.02
      const t = (Math.round(ai.t * 100) + dt * 100) / 100
      ai.outcome = poweredStep(ai, marsFlightData(ai, config), dt, t)
      if (t % 1 < dt || ai.outcome) aiPath.push(ai.positionEnu)
    }
    const player = metrics(s), baseline = metrics(ai)
    const difference = player.score - baseline.score
    s.manualSite.comparison = { player, ai: baseline, aiPath,
      verdict: Math.abs(difference) < 0.01 ? 'TIE' : difference > 0 ? 'PLAYER_WIN' : 'AI_WIN' }
  }

  function finish(outcome: MarsOutcome) {
    s.outcome = outcome
    s.thrustN = 0
    s.rcsDuty = []
    s.rcsTorqueBody = V.zero()
    if (outcome === 'SAFE_TOUCHDOWN') {
      s.velocityEnu = s.omegaBody = V.zero()
      flow = marsFlightData(s, config)
      transition('TOUCHDOWN', outcome)
    } else transition('FAILED', outcome)
    if (s.manualSite.status === 'LOCKED' && hoverDecision) compareSites(hoverDecision)
  }

  function flyPowered(dt: number, t: number) {
    const phase = s.phase, before = s.engineCutoffS
    const outcome = poweredStep(s, flow, dt, t)
    flow = marsFlightData(s, config)
    const thrust = V.add(V.create(0, 0, s.thrustN), marsRcsOutput(s.rcsDuty ?? []).force)
    const support = V.create(0, 0, s.contactForceN)
    gLoad = V.length(V.add(Q.rotate(s.attitudeEnu, thrust), support)) / (s.massKg * G0)
    extrema.peakGLoad = Math.max(extrema.peakGLoad, gLoad)
    if (phase !== s.phase) event(s.phase)
    if (!hover && s.engineIgnitionS === t) event('ENGINE_IGNITION')
    if (before === undefined && s.engineCutoffS !== undefined) event('ENGINE_CUTOFF', s.engineCutoffS)
    if (outcome) return finish(outcome)
    if (s.phase === 'POWERED_DESCENT' && avoidance && s.engineIgnitionS !== undefined) transition('BACKSHELL_AVOIDANCE')
    const h = altitude()
    if (s.recoveringApproach && (flow.remainingM > 96 || Math.abs(h - 800) > 0.5)) return
    if (!hover && !s.coarseMap && h <= 800.5) {
      s.recoveringApproach = false
      const coarse = selectMarsCoarseTarget(terrain, nav(), config, s.backshellExclusion)
      s.coarseMap = coarse.map
      s.coarseTarget = coarse.target
      transition('COARSE_AVOIDANCE')
    }
    if (!s.target && s.phase !== 'HOVER_HDA' && t >= OBSERVE_S && Math.abs(h - 100) < 0.5 && V.length(s.velocityEnu) < 0.65) {
      transition('HOVER_HDA')
    }
    if (s.phase !== 'HOVER_HDA' || s.hazardMap) return
    s.scanProgress = clamp((t - s.phaseStartedAtS) / SCAN_S, 0, 1)
    if (s.scanProgress < 1) return
    const result = scanMarsHda(terrain, nav(), config, s.backshellExclusion)
    s.hazardMap = result.map
    if (!result.target) return finish('NO_SAFE_SITE')
    s.manualSite.aiTarget = result.target
    s.manualSite.decisionTimeS = s.t
    event('HOVER_DECISION')
    if (s.manualSite.enabled) {
      s.manualSite.status = 'AWAITING'
      paused = true
      rate = 1
      budget = 0
    } else {
      s.target = result.target
      s.manualSite.status = 'AI'
      event('AI_SITE_SELECTED')
    }
  }

  function evaluateManualSiteAt(x: number, y: number) {
    if (s.hazardMap) return evaluateManualMarsSite(s.hazardMap, x, y, nav(), spec, s.backshellExclusion)
  }
  function decideSite(choice?: MarsCandidate) {
    if (s.manualSite.status !== 'AWAITING') return false
    s.target = choice ?? s.manualSite.aiTarget
    s.manualSite.status = choice ? 'LOCKED' : 'AI'
    s.manualSite.showAiHint = false
    s.manualSite.preview = undefined
    event(choice ? 'MANUAL_SITE_SELECTED' : 'AI_SITE_SELECTED')
    paused = false
    rate = 1
    checkpoint()
    return true
  }
  function retryManualSite() {
    if (!hoverDecision) return false
    restore(hoverDecision)
    rate = 1
    return true
  }

  function roverPhase(phase: MarsRoverPhase) {
    s.rover.phase = phase
    s.rover.phaseStartedAtS = s.t
    event(phase)
  }
  function startRoverEgress() {
    if (s.phase !== 'TOUCHDOWN') return false
    transition('ROVER_EGRESS')
    s.rover.yawRad = Q.toEuler(s.attitudeEnu).yaw
    roverPhase('RAMP_DEPLOY')
    checkpoint()
    return true
  }
  // 先沿轨端外侧的圆弧倒车，清空两道导轨后才收小半径。选机位时也用这条路径检查岩块。
  function selfieStep(p: Vec3, platform: number, side: number, stride: number) {
    const origin = s.positionEnu
    const bearing = Math.atan2(p.y - origin.y, p.x - origin.x)
    const target = platform + side * Math.PI / 2, angle = target - bearing
    const radius = Math.hypot(p.x - origin.x, p.y - origin.y)
    const radial = (SELFIE_SPOT_M - radius) * smoothstep(.1, .5, Math.abs(Math.sin(bearing - platform)))
    const arc = radius * Math.atan2(Math.sin(angle), Math.cos(angle))
    const distance = Math.hypot(radial, arc)
    const yaw = bearing + Math.atan2(-arc, -radial)
    const x = distance <= stride ? origin.x + SELFIE_SPOT_M * Math.cos(target) : p.x - stride * Math.cos(yaw)
    const y = distance <= stride ? origin.y + SELFIE_SPOT_M * Math.sin(target) : p.y - stride * Math.sin(yaw)
    return { x, y, z: 0, yaw, parked: distance < 1e-7 }
  }
  function roverStep(t: number, dt: number) {
    s.t = t
    const r = s.rover, elapsed = (tick() - Math.round(r.phaseStartedAtS * 100)) / 100
    if (r.phase === 'STOWED') {
      if (tick() - Math.round(s.phaseStartedAtS * 100) >= 200) startRoverEgress()
      return
    }
    if (r.phase === 'RAMP_DEPLOY') {
      r.rampDeploy = Math.min(1, elapsed / 5)
      if (r.rampDeploy === 1) roverPhase('ROVER_UNFOLD')
      return
    }
    if (r.phase === 'ROVER_UNFOLD') {
      r.unfold = Math.min(1, elapsed / 6)
      if (r.unfold === 1) roverPhase('RAMP_ROLLOFF')
      return
    }
    const origin = s.positionEnu, old = r.positionEnu
    const ramp = r.phase === 'RAMP_ROLLOFF'
    let speed = .8 * r.throttle
    let { x, y } = old
    if (r.phase === 'SELFIE_CAMERA') {
      if (r.selfieReady) return
      const camera = r.selfieCameraEnu!
      const platform = Q.toEuler(s.attitudeEnu).yaw
      const side = Math.sign(Math.sin(Math.atan2(camera.y - origin.y, camera.x - origin.x) - platform))
      const next = selfieStep(old, platform, side, dt)
      const yaw = next.parked ? Math.atan2(camera.y - old.y, camera.x - old.x) : next.yaw
      const turn = Math.atan2(Math.sin(yaw - r.yawRad), Math.cos(yaw - r.yawRad))
      const step = 1.2 * dt
      r.yawRad += clamp(turn, -step, step)
      if (Math.abs(turn) <= step) {
        x = next.x
        y = next.y
        speed = -1
        r.selfieReady = next.parked
      }
    } else if (!ramp) {
      if (!speed && !r.steer) return
      r.yawRad += r.steer * 0.7 * dt
      x += speed * dt * Math.cos(r.yawRad)
      y += speed * dt * Math.sin(r.yawRad)
    }
    if (Math.hypot(x - origin.x, y - origin.y) > spec.rover.roamRadiusM) {
      const offset = V.clampMagnitude(V.create(x - origin.x, y - origin.y), spec.rover.roamRadiusM)
      x = origin.x + offset.x
      y = origin.y + offset.y
    }
    let z: number, onGround = true
    if (ramp) {
      r.rolloff = Math.min(1, elapsed / 10)
      // 甲板与滑轨共用平台局部坐标，车轮越过轨端后预留 1.2 m 驶离空间。
      const run = (rampEndM + 1.2) * r.rolloff
      const end = V.add(origin, Q.rotate(s.attitudeEnu, V.create(rampEndM, 0, -spec.legHeightM)))
      const drop = deckHeightM + spec.legHeightM + height(end) / Q.rotate(s.attitudeEnu, UP).z
      const h = deckHeightM - drop * clamp((run - rampStartM) / (rampEndM - rampStartM), 0, 1)
      const p = V.add(origin, Q.rotate(s.attitudeEnu, V.create(run, 0, h)))
      x = p.x
      y = p.y
      onGround = run >= rampEndM
      if (r.rolloff === 1) roverPhase('SURFACE_ROAM')
      if (onGround && (r.blocked || terrain.isRockAt(x, y, ROCK_CLEARANCE_M))) {
        r.blocked = true
        return
      }
      z = onGround ? terrain.heightAt(x, y) : p.z
      const pitch = Math.atan2(drop, rampEndM - rampStartM) * smoothstep(rampStartM - .68, rampStartM + .68, run)
      const aligned = Q.multiply(Q.fromVectors(UP, terrain.normalAt(x, y)), Q.fromEuler(r.yawRad, 0, 0))
      r.attitudeEnu = Q.slerp(Q.multiply(s.attitudeEnu, Q.fromEuler(0, pitch, 0)), aligned,
        smoothstep(rampEndM - .68, rampEndM + .68, run))
    } else {
      const local = Q.rotateInverse(s.attitudeEnu, V.create(x - origin.x, y - origin.y))
      r.blocked = Math.hypot(local.x, local.y) < 3.35 || local.x > 0 && local.x < rampEndM - .3 && Math.abs(local.y) < 1.45 ||
        terrain.isRockAt(x, y, ROCK_CLEARANCE_M)
      if (r.blocked) return
      z = terrain.heightAt(x, y)
      r.attitudeEnu = Q.multiply(Q.fromVectors(UP, terrain.normalAt(x, y)), Q.fromEuler(r.yawRad, 0, 0))
    }
    const point = r.positionEnu = V.create(x, y, z)
    const distance = V.distance(old, point)
    r.odometerM += distance
    r.wheelSpinRad += (ramp ? 1 : Math.sign(speed)) * distance / spec.rover.wheelRadiusM
    const last = r.tracks.at(-1)
    if (onGround && (!last || Math.hypot(V.distance(last, point), (r.yawRad - last.yawRad) * spec.rover.trackWidthM / 2) >= .05)) {
      r.tracks.push({ ...point, yawRad: r.yawRad })
    }
  }

  const awaitingSite = () => s.manualSite.status === 'AWAITING'
  function stepBy(seconds = 0.05) {
    if (seconds <= 0 || awaitingSite() || s.phase === 'FAILED') return
    budget += seconds
    while (!s.outcome || s.outcome === 'SAFE_TOUCHDOWN') {
      const stride = s.outcome || s.nozzleClearanceM < 6 ? 1 : s.backshellAttached && !s.chuteAttached ? 5 : 2
      const dt = stride / 100
      if (budget + 1e-9 < dt) break
      budget -= dt
      const t = (tick() + stride) / 100, before = events.length, landed = !!s.outcome
      if (landed) {
        roverStep(t, dt)
      } else {
        if (s.backshellAttached) flyEntry(dt, t)
        else flyPowered(dt, t)
        if (s.orbiter) {
          if (t <= 15) s.orbiter = { ...s.orbiter, positionEnu: s.positionEnu, velocityEnu: s.velocityEnu }
          if (t >= 15) s.orbiter = stepMarsOrbiter(s.orbiter, (tick() - stride - 1500) / 100, t === 15 ? 0 : dt)
        }
        updateDebris(t, dt)
        s.rover.positionEnu = V.add(s.positionEnu, Q.rotate(s.attitudeEnu, V.create(0, 0, deckHeightM)))
        s.rover.attitudeEnu = s.attitudeEnu
      }
      const changed = events.length !== before
      if (!changed && !landed && tick() % (s.backshellAttached ? 50 : 10) < stride) telemetry.push(sample())
      if (changed || tick() % 200 < stride) checkpoint()
      if (s.manualSite.status === 'AWAITING') {
        hoverDecision = history.at(-1)
        break
      }
      // 着陆结果与手动选址均为播放断点，下一次推进才进入自动释放倒计时。
      if (!landed && s.outcome) { budget = 0; break }
    }
  }

  function restore(point: Checkpoint) {
    s = copyState(point.state, s.rover.tracks.slice(0, point.tracksLength))
    guide = point.guide
    avoidance = point.avoidance
    descentRight = point.descentRight
    gLoad = point.gLoad
    openingLoadN = point.openingLoadN
    Object.assign(extrema, point.extrema)
    flow = marsFlightData(s, config)
    events.length = point.eventsLength
    decisions.length = point.decisionsLength
    telemetry.length = point.telemetryLength
    history.length = history.indexOf(point) + 1
    budget = 0
    paused = true
    if (hoverDecision && s.t < hoverDecision.state.t) hoverDecision = undefined
  }
  function rewindTo(timeS: number) {
    const target = clamp(timeS, 0, s.t)
    let i = history.length - 1
    while (history[i].state.t > target) i--
    restore(hoverDecision?.state.t === target ? hoverDecision : history[i])
    if (s.manualSite.status === 'AWAITING') rate = 1
    stepBy(target - s.t)
    return s.t
  }
  function renderFrame(): MarsRenderFrame {
    return { ...copyState(s), ...sample(), profile: config.profile, airflowDirectionEnu: flow.airflowDirectionEnu,
      windEnu: flow.windEnu, densityKgM3: flow.density, dustOpacity: config.dustOpacity, extrema: { ...extrema },
      predictedProfile: s.mortarCapEjected ? [] : guide?.predictedProfile ?? [] }
  }
  function canManuallyDeploy() {
    return s.manualGates.enabled && s.t >= OBSERVE_S &&
      (s.phase === 'HYPERSONIC_ENTRY' || s.phase === 'TRIM_WING_DEPLOY')
  }
  if (s.phase === 'HYPERSONIC_ENTRY') updateEntryGuide()
  sequence()
  checkpoint()
  return {
    terrain, stepBy, rewindTo, renderFrame, events, telemetry, decisions, extrema,
    // 工具栏切换与回退都可改变手动模式，重跑和布障应沿用当前设置。
    get config() { return { ...config, manualEdlGates: s.manualGates.enabled, manualSitePick: s.manualSite.enabled } },
    get frame() { return renderFrame() },
    get state() { return s },
    get derived() { return sample() },
    get outcome() { return s.outcome },
    get manualGates() { return s.manualGates },
    get manualSite() { return s.manualSite },
    get rover() { return s.rover },
    get paused() { return paused },
    get timeScale() { return s.t < OBSERVE_S ? 1 : rate },
    get accumulatedTimeS() { return budget },
    setPaused(value: boolean) { paused = value || s.manualSite.status === 'AWAITING' },
    setTimeScale(value: number) {
      if (s.manualSite.status !== 'AWAITING' && value > 0) rate = clamp(value, 0.25, 64)
    },
    advance(wallSeconds: number) {
      if (paused || wallSeconds <= 0) return 0
      const start = tick()
      const observe = Math.min(wallSeconds, Math.max(0, OBSERVE_S - s.t - budget))
      stepBy(observe + (wallSeconds - observe) * rate)
      return tick() - start
    },
    setManualEdlGates(enabled: boolean) {
      s.manualGates.enabled = enabled
      commandBank()
      checkpoint()
    },
    setManualBankBiasDeg(deg: number) {
      if (!s.manualGates.enabled) return
      s.manualGates.bankBiasDeg = clamp(deg, -165, 165)
      commandBank()
      checkpoint()
    },
    triggerManualBankReversal() {
      if (!s.manualGates.enabled || s.phase !== 'HYPERSONIC_ENTRY') return false
      s.manualGates.bankReversed = !s.manualGates.bankReversed
      commandBank()
      event('BANK_REVERSAL')
      checkpoint()
      return true
    },
    triggerManualTrimWing() {
      if (!canManuallyDeploy() || s.phase !== 'HYPERSONIC_ENTRY') return false
      trim()
      checkpoint()
      return true
    },
    triggerManualParachute() {
      if (!canManuallyDeploy()) return false
      deployChute()
      checkpoint()
      return true
    },
    triggerManualBackshellSep() {
      if (!s.manualGates.enabled || s.phase !== 'HEATSHIELD_JETTISON' || altitude() > 2200) return false
      separateBackshell()
      checkpoint()
      return true
    },
    setManualAvoidanceDir(dir: MarsManualAvoidanceDir) {
      s.manualGates.avoidanceDir = dir
      checkpoint()
    },
    setManualSitePick(enabled: boolean) {
      if (s.manualSite.status !== 'IDLE' && s.manualSite.status !== 'AWAITING') return
      s.manualSite.enabled = enabled
      if (!enabled && s.manualSite.status === 'AWAITING') decideSite()
      else checkpoint()
    },
    evaluateManualSiteAt,
    setManualSitePreview(x?: number, y?: number) {
      if (s.manualSite.status !== 'AWAITING') return
      s.manualSite.preview = x === undefined || y === undefined ? undefined : evaluateManualSiteAt(x, y)
      return s.manualSite.preview
    },
    setShowAiHint(show: boolean) {
      if (s.manualSite.status !== 'AWAITING') return
      s.manualSite.showAiHint = show
      if (show) s.manualSite.peekedAi = true
    },
    confirmManualSite(x?: number, y?: number) {
      if (s.manualSite.status !== 'AWAITING') return false
      const site = x === undefined && y === undefined ? s.manualSite.preview
        : x !== undefined && y !== undefined ? evaluateManualSiteAt(x, y) : undefined
      return !!site && site.inMap && site.reachable && !site.inExclusion && decideSite(site.candidate)
    },
    deferManualSiteToAi: () => decideSite(),
    retryManualSite,
    watchAiSite: () => retryManualSite() && decideSite(),
    startRoverEgress,
    setRoverDriveInput(throttle: number, steer: number) {
      if (s.rover.phase !== 'SURFACE_ROAM') return
      s.rover.throttle = clamp(throttle, -1, 1)
      s.rover.steer = clamp(steer, -1, 1)
      checkpoint()
    },
    triggerSelfieCamera(active: boolean) {
      const r = s.rover
      if (active && r.phase === 'SURFACE_ROAM') {
        const origin = s.positionEnu, platform = Q.toEuler(s.attitudeEnu).yaw
        const offset = V.sub(r.positionEnu, origin)
        const near = offset.y * Math.cos(platform) - offset.x * Math.sin(platform) < -.1 ? -1 : 1
        for (const side of [near, -near]) {
          const angle = platform + side * SELFIE_ANGLE
          const x = origin.x + 8.7 * Math.cos(angle), y = origin.y + 8.7 * Math.sin(angle)
          const eye = V.create(x, y, terrain.heightAt(x, y) + .45)
          r.selfieCameraEnu ??= eye
          if (terrain.isRockAt(x, y, .25)) continue
          let next = selfieStep(r.positionEnu, platform, side, .2)
          while (!next.parked && !terrain.isRockAt(next.x, next.y, ROCK_CLEARANCE_M)) {
            next = selfieStep(next, platform, side, .2)
          }
          if (next.parked && !terrain.isRockAt(next.x, next.y, .9)) {
            r.selfieCameraEnu = eye
            break
          }
        }
        r.throttle = r.steer = 0
        roverPhase('SELFIE_CAMERA')
      } else if (!active && r.phase === 'SELFIE_CAMERA') {
        r.selfieCameraEnu = undefined
        r.selfieReady = false
        roverPhase('SURFACE_ROAM')
      } else return false
      checkpoint()
      return true
    },
  }
}

export type MarsSimulation = ReturnType<typeof createMarsSimulation>
