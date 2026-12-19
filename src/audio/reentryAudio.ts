import { clamp, smoothstep } from '@/core/math'
import type { SkipReentryRenderFrame } from '@/core/reentry/types'

type ReentryAudioFrame = Pick<SkipReentryRenderFrame, 't' | 'phase' | 'altitudeM' | 'mach' | 'dynamicPressurePa'
  | 'heatFluxWpm2' | 'verticalSpeedMps' | 'orbiter' | 'coverSeparated' | 'drogueInflation' | 'mainInflation' | 'outcome'>
  & { paused?: boolean; timeScale?: number }

export function reentrySoundLevels(frame: ReentryAudioFrame) {
  const { dynamicPressurePa, heatFluxWpm2, mach, mainInflation, drogueInflation } = frame
  const pressure = Math.sqrt(clamp(dynamicPressurePa / 12000, 0, 1))
  const heat = Math.sqrt(clamp(heatFluxWpm2 / 1.6e6, 0, 1))
  const arc = 1 - smoothstep(85000, 100000, frame.altitudeM)
  const speed = smoothstep(.55, 17, mach)
  const fire = heat * speed * arc
  const burn = (frame.orbiter?.thrustN ?? 0) / 3000
  const inflation = 4 * mainInflation * (1 - mainInflation)
  const canopy = .13 * drogueInflation + .17 * mainInflation + .52 * inflation
  return {
    wind: frame.outcome ? 0 : .66 * pressure * arc + .48 * fire + canopy,
    windHz: 260 + 1360 * speed + 450 * pressure + 610 * inflation,
    rumble: frame.outcome ? 0 : .18 * burn + fire * (.1 + .19 * pressure),
    rumbleHz: 39 + 28 * fire + 14 * pressure + 6 * burn,
    impact: clamp(-frame.verticalSpeedMps / 22, .1, .88),
  }
}

function createGraph(context: AudioContext) {
  const output = context.createGain(), wind = context.createGain(), rumble = context.createGain()
  output.gain.value = wind.gain.value = rumble.gain.value = 0
  output.connect(context.destination)
  wind.connect(output)
  rumble.connect(output)
  const loop = context.createBufferSource()
  const filter = context.createBiquadFilter()
  filter.type = 'bandpass'
  filter.Q.value = .75
  let seed = 20201217
  function buffer(seconds: number, hz: number, noise: number) {
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * seconds), context.sampleRate)
    const data = buffer.getChannelData(0)
    let brown = 0
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      const white = seed / 2147483648 - 1
      brown = .96 * brown + .12 * white
      const t = i / context.sampleRate
      const phase = Math.PI * 2 * hz * t
      data[i] = !hz ? .55 * white + brown : Math.exp(-6 * t / seconds) *
        (.52 * Math.sin(phase) + .27 * Math.sin(phase * 2.67) + noise * (brown + .42 * white))
    }
    return buffer
  }
  loop.loop = true
  loop.buffer = buffer(2, 0, 0)
  loop.connect(filter).connect(wind)
  const bass = context.createOscillator()
  bass.type = 'triangle'
  bass.connect(rumble)
  bass.start()
  loop.start()
  const sounds = {
    unlock: buffer(.21, 1560, .16), cover: buffer(.24, 196, 1.35),
    drogue: buffer(.36, 130, .95), main: buffer(.62, 71, .91), impact: buffer(.42, 48, .58),
  }
  const active = new Map<AudioBufferSourceNode, GainNode>()
  function pulse(name: keyof typeof sounds, level: number) {
    const source = context.createBufferSource(), gain = context.createGain()
    source.buffer = sounds[name]
    gain.gain.value = level
    source.connect(gain).connect(output)
    active.set(source, gain)
    source.onended = () => {
      active.delete(source)
      source.disconnect()
      gain.disconnect()
    }
    source.start()
  }
  function dispose() {
    for (const [source, gain] of active) {
      source.onended = null
      source.stop()
      source.disconnect()
      gain.disconnect()
    }
    active.clear()
    loop.stop()
    bass.stop()
    for (const node of [loop, bass, wind, rumble, filter, output]) node.disconnect()
    void context.close()
  }
  return { context, output, wind, rumble, filter, bass, pulse, dispose }
}

export function createReentryAudio() {
  let graph: ReturnType<typeof createGraph> | undefined
  let previous: ReentryAudioFrame | undefined
  let disposed = false, muted = false, audible = false, volume = .7

  function unlock() {
    if (disposed || typeof AudioContext !== 'function') return
    if (!graph) {
      let context: AudioContext
      try { context = new AudioContext() } catch { return }
      graph = createGraph(context)
    }
    if (graph.context.state === 'suspended') void graph.context.resume().catch(() => {})
  }

  function mix() {
    if (!graph) return
    const now = graph.context.currentTime
    graph.output.gain.cancelScheduledValues(now)
    graph.output.gain.setTargetAtTime(audible && !muted ? volume : 0, now, .018)
  }

  function silence(reset = false) {
    if (reset) previous = undefined
    audible = false
    mix()
    if (graph) {
      graph.wind.gain.setTargetAtTime(0, graph.context.currentTime, .025)
      graph.rumble.gain.setTargetAtTime(0, graph.context.currentTime, .025)
    }
  }

  function update(frame: ReentryAudioFrame) {
    if (!graph) return
    const last = previous && previous.t <= frame.t ? previous : undefined
    previous = frame
    if (muted || frame.paused || (frame.timeScale ?? 1) > 4) return silence()
    if (last?.outcome && frame.outcome) return
    if (!audible) { audible = true; mix() }
    const { context, wind, filter, rumble, bass, pulse } = graph
    const now = context.currentTime
    const levels = reentrySoundLevels(frame)
    filter.frequency.setTargetAtTime(levels.windHz, now, .08)
    bass.frequency.setTargetAtTime(levels.rumbleHz, now, .06)
    wind.gain.setTargetAtTime(levels.wind, now, .09)
    rumble.gain.setTargetAtTime(levels.rumble, now, .075)
    if (last) {
      if (last.orbiter?.separated === false && frame.orbiter?.separated) pulse('unlock', .47)
      if (!last.coverSeparated && frame.coverSeparated) pulse('cover', .52)
      if (!last.drogueInflation && frame.drogueInflation > 0) pulse('drogue', .36)
      if (!last.mainInflation && frame.mainInflation > 0) pulse('main', .46)
      if (frame.outcome === 'SAFE_TOUCHDOWN' || frame.outcome === 'HARD_LANDING') pulse('impact', levels.impact)
    }
    if (frame.outcome) {
      audible = false
      graph.output.gain.setTargetAtTime(0, now + .23, .065)
    }
  }

  return {
    unlock, update, silence,
    setMuted(value: boolean) { muted = value; mix() },
    setVolume(value: number) { volume = clamp(value, 0, 1); mix() },
    dispose() {
      disposed = true
      graph?.dispose()
      graph = previous = undefined
    },
  }
}
