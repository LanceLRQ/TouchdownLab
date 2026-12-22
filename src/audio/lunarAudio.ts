import type { LunarOutcome, LunarRenderFrame } from '@/core/lunar/types'
import { clamp, V } from '@/core/math'

export interface LunarAudioFrame extends Pick<LunarRenderFrame, 't' | 'mainThrottle' | 'rcsThrottle' | 'rcsTranslation' | 'legCompression' | 'sampling' | 'ascent' | 'rendezvous'> {
  readonly paused: boolean
  readonly timeScale: number
  readonly outcome?: LunarOutcome
  readonly verticalSpeed: number
  readonly manualRcsCommanded?: boolean
}

function createGraph(context: AudioContext) {
  const output = context.createGain()
  const engine = context.createGain()
  output.gain.value = engine.gain.value = 0
  output.connect(context.destination)
  engine.connect(output)
  const hum = context.createOscillator()
  const noise = context.createBufferSource()
  const shell = context.createBiquadFilter()
  shell.type = 'bandpass'
  shell.Q.value = 2
  hum.connect(engine)
  noise.connect(shell).connect(engine)

  // Bake short damped metal modes and friction into reusable mono buffers.
  let seed = 4
  function buffer(seconds: number, frequency: number, friction: number) {
    const data = context.createBuffer(1, Math.ceil(context.sampleRate * seconds), context.sampleRate)
    const samples = data.getChannelData(0)
    let brown = 0
    for (let i = 0; i < samples.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const white = seed / 2147483648 - 1
      brown = brown * .986 + white * .11
      const t = i / context.sampleRate
      samples[i] = frequency === 0 ? brown : Math.exp(-6 * t / seconds) *
        (.6 * Math.sin(2 * Math.PI * frequency * t) + friction * (brown + .4 * white))
    }
    return data
  }
  noise.buffer = buffer(2, 0, 0)
  noise.loop = true
  hum.start()
  noise.start()
  const valve = buffer(.13, 360, .55)
  const rcs = buffer(.055, 1450, .7)
  const release = buffer(.19, 830, 1.2)
  const click = buffer(.17, 1120, .86)
  const chime = buffer(.5, 880, .02)
  const impact = buffer(.36, 92, .65)
  function pulse(sound: AudioBuffer, strength: number, rate = 1) {
    const source = context.createBufferSource()
    const gain = context.createGain()
    source.buffer = sound
    source.playbackRate.value = rate
    gain.gain.value = strength
    source.connect(gain).connect(output)
    source.onended = () => { source.disconnect(); gain.disconnect() }
    source.start()
  }
  return { context, output, engine, shell, hum, noise, valve, rcs, impact, release, click, chime, pulse }
}

export function createLunarAudio() {
  let graph: ReturnType<typeof createGraph> | undefined
  let disposed = false, muted = false, audible = false
  let volume = .7
  let previous: LunarAudioFrame | undefined
  let nextPulse = 0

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
    if (audible || reset && previous?.outcome) {
      audible = false
      mix()
      graph?.engine.gain.setTargetAtTime(0, graph.context.currentTime, .02)
    }
    if (reset) { previous = undefined; nextPulse = 0 }
  }

  function update(input: LunarAudioFrame) {
    if (!graph) return
    const last = previous
    previous = input
    const { t, paused, timeScale, mainThrottle, rcsThrottle, outcome } = input
    if (paused || timeScale > 4 || muted) return silence()
    if (last?.outcome) return
    const { context, engine, hum, shell, pulse, valve, rcs, impact } = graph
    const now = context.currentTime
    if (!audible) { audible = true; mix() }
    const burning = mainThrottle > .01
    const ascending = input.ascent?.separated || (input.ascent && burning)
    if (input.ascent?.separated && last?.ascent?.separated === false) pulse(graph.release, .38)
    if (last ? burning !== (last.mainThrottle > .01) : burning && t === 0) pulse(valve, .16, burning ? 1 : .73)
    const stage = input.sampling?.stage
    const drilling = stage === 'DRILL'
    const moving = stage === 'SCOOP' || stage === 'FLAG'
    if (stage && stage !== last?.sampling?.stage && !outcome) pulse(valve, .09, stage === 'FLAG' ? 1.6 : .85)
    const docking = input.rendezvous?.stage
    if (docking !== last?.rendezvous?.stage) {
      if (docking === 'ALIGN') pulse(graph.click, .38)
      if (docking === 'SAMPLE_TRANSFER') pulse(impact, .46, .74)
      if (docking === 'COMPLETE') pulse(graph.chime, .26)
    }
    const servo = docking === 'ALIGN'
    const frequency = servo ? 103 + 8 * Math.sin(3 * t) : drilling ? 63 + 6 * Math.sin(t * 42)
      : ascending ? 78 + 67 * Math.min(mainThrottle, 1)
        : moving ? 250 + 52 * Math.sin(t * 3) : 55 + 55 * mainThrottle
    hum.frequency.setTargetAtTime(frequency, now, .08)
    shell.frequency.setTargetAtTime(ascending ? frequency * 5.4 : frequency, now, .08)
    const gain = servo ? .055 : drilling ? .075 + .02 * Math.sin(t * 76) : moving ? .018 : burning ? .04 + .11 * mainThrottle : 0
    engine.gain.setTargetAtTime(outcome ? 0 : gain, now, .045)

    const magnitude = Math.min(1, Math.hypot(V.length(rcsThrottle), input.rcsTranslation ? V.length(input.rcsTranslation) : 0))
    // 精调档单轴点喷弱于自动降噪门限。松开按键后仍保留姿态稳定器的降噪。
    if (magnitude <= (input.manualRcsCommanded ? .001 : .08)) nextPulse = 0
    else if (!outcome && t >= nextPulse) {
      pulse(rcs, .025 + .06 * magnitude, magnitude > .5 ? .78 : 1.2)
      nextPulse = t + .22 * timeScale
    }
    input.legCompression.forEach((stroke, i) => {
      if (stroke > 0 && last && last.legCompression[i] <= 0) {
        pulse(impact, Math.min(.27, .08 + .04 * Math.abs(input.verticalSpeed) + stroke), .9 + .06 * i)
      }
    })
    if (outcome) {
      audible = false
      if (outcome === 'HARD_LANDING' || outcome === 'NOZZLE_STRIKE' || outcome === 'TIP_OVER' || outcome === 'RENDEZVOUS_COLLISION') pulse(impact, .55, .6)
      // Let the final transient decay before fading the bus.
      graph.output.gain.setTargetAtTime(0, now + .14, .055)
    }
  }

  return {
    unlock, update, silence,
    setMuted(value: boolean) { muted = value; mix() },
    setVolume(value: number) { volume = clamp(value, 0, 1); mix() },
    dispose() {
      disposed = true
      if (!graph) return
      graph.hum.stop()
      graph.noise.stop()
      graph.output.disconnect()
      void graph.context.close()
      graph = undefined
    },
  }
}
