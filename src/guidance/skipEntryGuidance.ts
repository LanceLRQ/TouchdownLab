import { clamp } from '@/core/math'
import type { SkipReentryConfig, SkipReentryDecision, SkipReentryState } from '@/core/reentry/types'
import { captureBankAt, predictSkipTrajectory, skipEntryNavigation } from './skipEntryPredictor'

export function createSkipEntryGuidance(config: SkipReentryConfig) {
  let sign = 1, lastReversal = -Infinity
  let bank = 72, slope = 0
  let previousPhase: SkipReentryState['phase'] | undefined
  let shallow = false, captureBank = 45

  return function guide(state: SkipReentryState) {
    const nav = skipEntryNavigation(state, config)
    const capture = nav.phase === 'INITIAL_CAPTURE'
    const exit = nav.phase === 'SKIP_EXIT'
    const direct = config.guidanceMode === 'DIRECT_BALLISTIC'
    const deadband = 0.6 + 3.2 * clamp((nav.speedMps - 1500) / 9000, 0, 1)
    const reversalActive = !direct && sign * nav.headingErrorDeg > deadband && nav.t - lastReversal >= 25
    if (reversalActive) {
      sign *= -1
      lastReversal = nav.t
    }

    let iterations = 0
    let reason: [string, string]
    if (capture && !previousPhase && !direct) {
      // 零垂直升力仍将弹飞时优先下压。标称按首峰灵敏度约 0.06 g/° 修正。
      const liftUp = predictSkipTrajectory(nav, config, 0, sign, false)
      shallow = liftUp.escaped && predictSkipTrajectory(nav, config, 90, sign, false).escaped
      const probe = predictSkipTrajectory(nav, config, captureBank, sign, false)
      const maxBank = probe.peakG > 6.5 ? 35 : 70
      captureBank = clamp(captureBank + (5.45 - probe.peakG) * 16, 10, maxBank)
    }
    const limiting = capture && !direct && !shallow
    const initialBank = limiting ? captureBank : undefined
    const direction = sign
    const predict = (angle: number, record = false) => predictSkipTrajectory(nav, config, angle, direction, record,
      (limiting || exit) ? 65 : angle, initialBank)
    const error = (p: ReturnType<typeof predict>) => p.rangeKm - nav.remainingKm
    let prediction
    if (direct) {
      bank = 90
      reason = ['直接再入，消除垂直升力', 'Direct entry with zero vertical lift']
    } else if (shallow && (capture || nav.up > 0)) {
      bank = 130
      // 浅入救援也要遵守首峰安全包络，进入稠密层前撤去过强的下压力。
      if ((!capture || nav.h <= 85_000) && predict(bank).peakG > 6.5) bank = 80
      reason = ['浅入下压捕获，稠密层限制过载', 'Bank down for shallow capture, limit loads in dense air']
    } else {
      if (nav.phase !== previousPhase) {
        if (nav.phase === 'KEPLER_ARC') bank = 65
        slope = 0
      }
      reason = capture ? ['限制首次捕获过载', 'Limit initial capture load']
        : exit ? ['跃出调节剩余航程', 'Correct skip range']
          : nav.phase === 'KEPLER_ARC' ? ['滑行预置二次再入倾侧角', 'Preset second-entry bank during coast']
            : ['二次再入修正开伞点', 'Target chute deployment on second entry']
      // 上周期解热启动，割线出界或斜率翻转时回退到区间二分。
      let lo = 10, hi = 165
      let lastAngle = bank, lastError = 0
      for (; iterations < 8; iterations++) {
        prediction = predict(bank)
        // 逃逸时无开伞点，按超程处理，强制下一轮收缩区间。
        const residual = prediction.escaped ? Infinity : error(prediction)
        if (Math.abs(residual) < 0.4) break
        if (residual > 0) lo = bank
        else hi = bank
        if (hi - lo < 0.01) break
        if (iterations > 0 && bank !== lastAngle) slope = (residual - lastError) / (bank - lastAngle)
        lastAngle = bank
        lastError = residual
        const trial = bank - residual / slope
        prediction = undefined
        bank = slope < 0 && trial > lo && trial < hi ? trial : (hi + lo) / 2
      }
    }
    prediction ??= predict(bank)
    const command = limiting ? captureBankAt(nav.up, captureBank) : bank
    const solution = bank
    if (reversalActive) reason = ['横向越界，反转倾侧角', 'Reverse bank at lateral corridor boundary']
    const debug: SkipReentryDecision = {
      t: nav.t, phase: nav.phase, reason: reason[0], reasonEn: reason[1], iterations,
      predictedRangeErrorKm: error(prediction), predictedApogeeKm: prediction.skipApogeeAltM / 1000,
      predictedPeakG: prediction.peakG, bankCmdDeg: sign * command, reversalActive,
    }
    previousPhase = nav.phase
    return {
      debug,
      get predictedProfile() {
        return predict(solution, true).predictedProfile
      },
    }
  }
}
