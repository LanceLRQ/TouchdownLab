import type { Vec3 } from '@/types'
import { EARTH } from '@/core/constants'
import { DEG, Q, RAD, V } from '@/core/math'
import { CHANGE5_RETURNER_SPEC as spec, SIZIWANG_LZ as site, defaultSkipReentryConfig } from '@/core/reentry/change5Returner'
import type {
  SkipReentryConfig, SkipReentryDecision, SkipReentryEvent, SkipReentryExtrema, SkipReentryOrbiterState,
  SkipReentryOutcome, SkipReentryPredictionPoint, SkipReentryRenderFrame, SkipReentryStartMode, SkipReentryTelemetrySample,
} from '@/core/reentry/types'
import { stepSkipEntryRcs } from '@/control/skipEntryRcs'
import { createSkipEntryGuidance } from '@/guidance/skipEntryGuidance'
import { greatCircleKm } from '@/guidance/skipEntryPredictor'
import { airRelativeVelocity, eciToEnu, eciVectorToEnu } from '@/physics/frames'
import { gravityAcceleration } from '@/physics/gravity'
import { wallRadiationTemperature } from '@/physics/heating'
import {
  buildSkipReentryInitialState, skipEntryAttitude, skipFlightData, stepSkipOrbit, stepSkipReentryDynamics,
} from '@/physics/skipReentryDynamics'

const nominal = new Map<SkipReentryStartMode, { profile: readonly SkipReentryPredictionPoint[]; events: SkipReentryEvent[] }>()

/** 标称底影独立于当前扰动与制导方式。首次读取预计算，同一起点只需一次。 */
function referenceFlight(startMode: SkipReentryStartMode) {
  const cached = nominal.get(startMode)
  if (cached) return cached
  const flight = createSkipReentrySimulation(defaultSkipReentryConfig({ startMode }))
  flight.stepBy(4000)
  const profile = flight.telemetry.map(({ t, altitudeM, downrangeKm, speedMps, latDeg, lonDeg, blackout }) =>
    ({ t, altitudeM, downrangeKm, speedMps, latDeg, lonDeg, blackout }))
  const result = { profile: Object.freeze(profile.map(p => Object.freeze(p))), events: flight.events }
  nominal.set(startMode, result)
  return result
}

export function createSkipReentrySimulation(config: SkipReentryConfig) {
  const state = buildSkipReentryInitialState(config)
  const { entryTimeS, entry } = state
  const guide = createSkipEntryGuidance(config)
  const full = config.startMode === 'SEPARATION_5000KM'
  const events: SkipReentryEvent[] = []
  const telemetry: SkipReentryTelemetrySample[] = []
  const decisions: SkipReentryDecision[] = []
  const extrema: SkipReentryExtrema = {
    firstDipAltM: 0, skipApogeeAltM: 0, firstPeakG: 0, secondPeakG: 0,
    peakGLoad: 0, peakHeatFluxWpm2: 0, blackoutSegments: [],
  }
  let outcome: SkipReentryOutcome | null = null
  let data = skipFlightData(state, config)
  let command: ReturnType<typeof guide> | undefined
  let predictedProfile: readonly SkipReentryPredictionPoint[] | undefined
  let gLoad = 0, coverTimeS = 0, rcsThrottle = 0
  let descentRight: Vec3 | undefined
  let orbiter = { r: state.r, v: state.v }
  let thrustN = 0, orbiterTime = 0

  function orbiterState(): SkipReentryOrbiterState | null {
    if (!full) return null
    const pose = state.t > entryTimeS ? stepSkipOrbit(orbiter, state.t - orbiterTime) : orbiter
    const relativePositionEci = V.sub(pose.r, state.r)
    const relativeVelocityEci = V.sub(pose.v, state.v)
    return {
      separated: state.t >= 15, relativePositionEci, relativeVelocityEci, thrustN,
      relativePositionEnu: eciVectorToEnu(relativePositionEci, site, state.t),
      relativeVelocityEnu: eciVectorToEnu(relativeVelocityEci, site, state.t),
    }
  }

  function event(code: SkipReentryEvent['code'], zh: string, en: string) {
    events.push({ code, t: state.t, phase: state.phase, altitudeM: data.altitudeM, label: [zh, en] })
  }

  function sample(): SkipReentryTelemetrySample {
    const lat = Math.asin(data.up.z)
    const lon = Math.atan2(state.r.y, state.r.x) - EARTH.rotationRate * state.t
    return {
      t: state.t, phase: state.phase, latDeg: lat * RAD, lonDeg: lon * RAD,
      altitudeM: data.altitudeM, altitudeAglM: data.altitudeAglM, verticalSpeedMps: data.verticalSpeedMps,
      downrangeKm: greatCircleKm(entry.latitude * DEG, entry.longitude * DEG, lat, lon) * (state.t < entryTimeS ? -1 : 1),
      distanceToTargetKm: greatCircleKm(site.latitude * DEG, site.longitude * DEG, lat, lon),
      speedMps: V.length(state.v), airSpeedMps: data.airSpeedMps, mach: data.mach, dynamicPressurePa: data.dynamicPressurePa,
      gLoad, heatFluxWpm2: data.heatFluxWpm2, wallTemperatureK: Math.max(255, wallRadiationTemperature(data.heatFluxWpm2)),
      heatLoadJpm2: state.heatLoadJpm2, blackout: data.blackout, bankDeg: state.bankDeg, bankRateDegS: state.bankRateDegS,
      bankCmdDeg: state.coverSeparated ? 0 : command?.debug.bankCmdDeg ?? 0, drogueInflation: state.drogueInflation, mainInflation: state.mainInflation,
    }
  }

  function coast(dt: number, stride: number) {
    const next = stepSkipOrbit(state, dt)
    state.r = next.r
    state.v = next.v
    state.t = Math.min(entryTimeS, (tick + stride) / 50)
    data = skipFlightData(state, config)
    if (full && state.t === 15) {
      state.phase = 'APPROACH_COAST'
      orbiter = { r: state.r, v: V.add(state.v, V.scale(data.up, 0.6)) }
      event('SEPARATION', '轨返解锁分离', 'Orbiter separation')
    }
    // 规避段按 2 t 轨道器、3 kN 持续 60 s 估算。
    if (full && state.t === 35) {
      thrustN = 3000
      event('AVOIDANCE_BURN', '轨道器规避点火', 'Orbiter avoidance burn')
    }
    if (state.t === 95) thrustN = 0
    if (state.t === entryTimeS) {
      orbiterTime = state.t
      state.phase = 'INITIAL_CAPTURE'
      event('ENTRY_INTERFACE', '切入再入界面', 'Entry interface')
    }
  }

  function fly(dt: number) {
    const roll = stepSkipEntryRcs(state, state.coverSeparated ? 0 : command!.debug.bankCmdDeg, dt)
    rcsThrottle = (roll.bankRateDegS - state.bankRateDegS) / (dt * spec.maxRollAccelDegS2)
    state.bankDeg = roll.bankDeg
    state.bankRateDegS = roll.bankRateDegS
    const next = stepSkipReentryDynamics(state, config, data, dt)
    const previous = data
    data = next.data
    state.t = entryTimeS + (tick + next.dt * 50) / 50
    if (next.parachute.stages[0].status !== 'STOWED' && !state.coverSeparated) {
      state.coverSeparated = true
      coverTimeS = state.t
      state.phase = 'DROGUE_DESCENT'
      event('COVER_SEPARATION', '伞舱盖分离', 'Chute cover separation')
      event('DROGUE_DEPLOY', '减速伞展开', 'Drogue deployment')
    }
    // 距垂直不足 3° 时水平气流将趋于零，按仿真步锁定方位，避免依赖渲染帧率。
    if (!descentRight && (state.coverSeparated || data.verticalSpeedMps < -Math.cos(3 * DEG) * data.airSpeedMps)) {
      descentRight = V.normalize(V.cross(previous.air, previous.up))
    }
    if (state.phase === 'DROGUE_DESCENT' && next.parachute.stages[0].status === 'CUT') {
      state.phase = 'MAIN_CHUTE_DESCENT'
      event('DROGUE_CUT', '切离减速伞', 'Drogue cutaway')
      event('MAIN_DEPLOY', '主伞展开', 'Main canopy deployment')
    }
    state.r = next.r
    state.v = next.v
    state.parachute = next.parachute
    state.drogueInflation = next.drogueInflation
    state.mainInflation = next.mainInflation
    state.heatLoadJpm2 = next.heatLoadJpm2
    gLoad = next.gLoad
    extrema.peakGLoad = Math.max(extrema.peakGLoad, gLoad)
    extrema.peakHeatFluxWpm2 = Math.max(extrema.peakHeatFluxWpm2, data.heatFluxWpm2)
    if (state.phase === 'INITIAL_CAPTURE' || state.phase === 'SKIP_EXIT') extrema.firstPeakG = Math.max(extrema.firstPeakG, gLoad)
    if (state.phase === 'SECOND_ENTRY') extrema.secondPeakG = Math.max(extrema.secondPeakG, gLoad)
    if (data.blackout !== previous.blackout) {
      if (data.blackout) {
        extrema.blackoutSegments.push({ startS: state.t, endS: null })
        event('BLACKOUT_START', '进入黑障', 'Radio blackout')
      } else {
        extrema.blackoutSegments.at(-1)!.endS = state.t
        event('BLACKOUT_END', '通信恢复', 'Radio link restored')
      }
    }
    if (state.phase === 'INITIAL_CAPTURE' && data.verticalSpeedMps >= 0) {
      state.phase = 'SKIP_EXIT'
      extrema.firstDipAltM = Math.min(previous.altitudeM, data.altitudeM)
      event('FIRST_DIP', '首次下潜谷底', 'First dip')
    }
    if (state.phase === 'SKIP_EXIT' && data.altitudeM >= 100_000) {
      state.phase = 'KEPLER_ARC'
      event('SKIP_EXIT', '跃出大气', 'Skip exit')
    }
    if (state.phase === 'KEPLER_ARC') {
      extrema.skipApogeeAltM = Math.max(extrema.skipApogeeAltM, data.altitudeM)
      if (previous.verticalSpeedMps > 0 && data.verticalSpeedMps <= 0) event('SKIP_APOGEE', '跃出顶点', 'Skip apogee')
      if (data.altitudeM < 100_000) {
        state.phase = 'SECOND_ENTRY'
        event('SECOND_ENTRY', '二次再入', 'Second entry')
      }
    }
    if (data.altitudeM >= 300_000) outcome = 'SKIP_ESCAPE'
    // 记录到超限峰顶，保留直接再入对比所需的实际最大过载。
    else if (extrema.peakGLoad > spec.maxG && gLoad < extrema.peakGLoad) outcome = 'OVERLOAD_EXCEEDED'
    else if (state.heatLoadJpm2 > spec.maxHeatLoadJpm2) outcome = 'THERMAL_EXCEEDED'
    else if (next.dt < dt || data.altitudeAglM <= 0) {
      outcome = -data.verticalSpeedMps <= spec.maxTouchdownSpeedMps ? 'SAFE_TOUCHDOWN' : 'HARD_LANDING'
    }
    if (outcome) {
      state.phase = outcome === 'SAFE_TOUCHDOWN' ? 'TOUCHDOWN' : 'FAILED'
      const labels = {
        SAFE_TOUCHDOWN: ['安全着陆', 'Safe touchdown'], HARD_LANDING: ['硬着陆', 'Hard landing'],
        SKIP_ESCAPE: ['弹飞逃逸', 'Skip escape'], OVERLOAD_EXCEEDED: ['过载超限', 'Load limit exceeded'],
        THERMAL_EXCEEDED: ['热载荷超限', 'Heat load exceeded'],
      } as const
      event(outcome, labels[outcome][0], labels[outcome][1])
    }
  }

  // EI 前远距巡航每 25 格，稀薄层和稳态伞降每 5 格。EI 处重新对齐 20 ms 整数栅格。
  let tick = 0, budget = 0
  telemetry.push(sample())
  function stepBy(seconds: number) {
    budget += seconds
    while (!outcome) {
      const approach = state.t < entryTimeS
      const coarse = approach || data.altitudeM > 80_000 || state.mainInflation === 1
      const cruise = approach && state.t >= 95 && data.altitudeM > 150_000
      const stride = cruise ? 25 : coarse && tick % 5 === 0 ? 5 : 1
      const dt = approach ? Math.min(stride / 50, entryTimeS - state.t) : stride / 50
      if (budget + 1e-9 < dt) {
        // 稳态主伞末步可能在栅格内触地。只探测插值时刻，余量不够时不提交任何状态。
        if (state.mainInflation < 1 || data.altitudeAglM > 2) break
        if (budget + 1e-9 < stepSkipReentryDynamics(state, config, data, dt).dt) break
      }
      budget -= dt
      if (full && approach && state.t >= 15) {
        orbiter = thrustN ? stepSkipOrbit(orbiter, dt, (r, v) => {
          const direction = V.normalize(V.add(V.normalize(r), V.normalize(V.cross(r, v))))
          return V.add(gravityAcceleration(r, true), V.scale(direction, thrustN / 2000))
        }) : stepSkipOrbit(orbiter, dt)
      }
      if (approach) {
        coast(dt, stride)
        if (full && state.t < 15) orbiter = { r: state.r, v: state.v }
      } else {
        fly(dt)
        // 分离伴飞器不受返回器气动步长约束，按秒推进，渲染时补齐不足一秒的余量。
        if (full && state.t - orbiterTime >= 1) {
          orbiter = stepSkipOrbit(orbiter, 1)
          orbiterTime++
        }
      }
      tick = approach && state.t === entryTimeS ? 0 : tick + stride
      if (tick % 50 === 0 && state.t >= entryTimeS && !state.coverSeparated && !outcome) {
        command = guide(state)
        predictedProfile = undefined
        decisions.push(command.debug)
        if (command.debug.reversalActive) event('BANK_REVERSAL', '倾侧角反转', 'Bank reversal')
      }
      if (tick % 50 === 0 || outcome) telemetry.push(sample())
    }
  }

  function renderFrame(): SkipReentryRenderFrame {
    const deploymentS = state.coverSeparated ? state.t - coverTimeS : 0
    const attitudeEci = skipEntryAttitude(state, data, deploymentS, descentRight)
    const airflowDirectionEci = V.normalize(data.air)
    const enuToEci = Q.fromEuler(site.longitude * DEG + EARTH.rotationRate * state.t + Math.PI / 2, 0, Math.PI / 2 - site.latitude * DEG)
    const current = sample()
    // 预测曲线按制导周期生成，连续渲染帧共用同一份 EI 航程基准的只读数据。
    if (state.coverSeparated || outcome) predictedProfile = []
    else if (!predictedProfile && command) {
      predictedProfile = Object.freeze(command.predictedProfile.map(p => Object.freeze({
        ...p, downrangeKm: greatCircleKm(entry.latitude * DEG, entry.longitude * DEG, p.latDeg * DEG, p.lonDeg * DEG),
      })))
    }
    return {
      ...current, positionEci: V.clone(state.r), velocityEci: V.clone(state.v),
      positionEnu: eciToEnu(state.r, site, state.t),
      velocityEnu: eciVectorToEnu(airRelativeVelocity(state.r, state.v, V.zero()), site, state.t),
      attitudeEci, attitudeEnu: Q.multiply(Q.conjugate(enuToEci), attitudeEci),
      airflowDirectionEci, airflowDirectionEnu: eciVectorToEnu(airflowDirectionEci, site, state.t),
      descentRightEnu: descentRight && eciVectorToEnu(descentRight, site, state.t),
      rcsThrottle: state.coverSeparated ? 0 : rcsThrottle,
      charProgress: Math.min(1, state.heatLoadJpm2 / spec.maxHeatLoadJpm2),
      coverSeparated: state.coverSeparated, deploymentS, orbiter: orbiterState(), predictedProfile: predictedProfile ?? [],
      nominalProfile: referenceFlight(config.startMode).profile, outcome,
      extrema: { ...extrema, blackoutSegments: extrema.blackoutSegments.map(segment => ({ ...segment })) },
    }
  }

  return {
    config, state, events, telemetry, decisions, extrema, stepBy, renderFrame,
    get outcome(): SkipReentryOutcome | null { return outcome },
    get derived() { return sample() },
    get orbiter() { return orbiterState() },
    get nominalProfile(): readonly SkipReentryPredictionPoint[] { return referenceFlight(config.startMode).profile },
    get estimatedSchedule() {
      const reference = referenceFlight(config.startMode)
      const time = (code: SkipReentryEvent['code']) => reference.events.find(e => e.code === code)!.t + entryTimeS
        - reference.events.find(e => e.code === 'ENTRY_INTERFACE')!.t
      return {
        separationS: full ? 15 : undefined, avoidanceBurnS: full ? 35 : undefined, entryInterfaceS: entryTimeS,
        firstDipS: time('FIRST_DIP'), skipApogeeS: time('SKIP_APOGEE'), secondEntryS: time('SECOND_ENTRY'),
        drogueS: time('DROGUE_DEPLOY'), mainChuteS: time('MAIN_DEPLOY'), touchdownS: time('SAFE_TOUCHDOWN'),
      }
    },
  }
}
