import { marsHash, type MarsRenderFrame } from '@/core/mars'
import { clamp, smoothstep } from '@/core/math'

type MarsAudioFrame = Pick<MarsRenderFrame, 't' | 'phase' | 'mach' | 'dynamicPressurePa' | 'heatFluxWpm2'
  | 'chuteAttached' | 'chuteInflation' | 'mortarCapEjected' | 'throttle' | 'touchdown' | 'legStrokes'
  | 'verticalSpeedMps' | 'rover'> & { paused?: boolean; timeScale?: number }

export function marsSoundLevels(f: MarsAudioFrame) {
  const { rover } = f
  const moving = !rover.blocked && (rover.phase === 'RAMP_ROLLOFF' || rover.phase === 'SURFACE_ROAM' && (rover.steer || rover.throttle)
    || rover.phase === 'SELFIE_CAMERA' && rover.selfieCameraEnu &&
      Math.hypot(rover.positionEnu.x - rover.selfieCameraEnu.x, rover.positionEnu.y - rover.selfieCameraEnu.y) < 5.99)
  const deploying = rover.phase === 'RAMP_DEPLOY' || rover.phase === 'ROVER_UNFOLD'
  const pressure = Math.sqrt(clamp(f.dynamicPressurePa / 5500, 0, 1))
  const fast = smoothstep(.35, 13, f.mach)
  const chute = f.chuteAttached ? f.chuteInflation : 0
  const flutter = .68 + .22 * Math.sin(f.t * 41) + .1 * Math.sin(f.t * 75)
  return {
    roar: pressure * (.2 + .53 * fast), roarHz: 210 + 1270 * fast,
    crackle: .52 * smoothstep(30000, 610000, f.heatFluxWpm2) * fast,
    fabric: (.22 * chute + 1.8 * chute * (1 - chute)) * flutter,
    engine: .37 * Math.sqrt(f.throttle), engineHz: 46 + 32 * f.throttle,
    servo: deploying ? .047 : moving ? .029 : 0,
    servoHz: (deploying ? 260 : 142 + 40 * Math.abs(rover.throttle)) + 9 * Math.sin(f.t * 6),
  }
}

function createGraph(context: AudioContext) {
  const output = context.createGain()
  output.gain.value = 0
  output.connect(context.destination)
  const nodes: AudioNode[] = [output]
  const loops: AudioScheduledSourceNode[] = []
  function buffer(seconds: number, kind: 'wind' | 'crackle' | 'mortar' | 'impact') {
    const sound = context.createBuffer(1, Math.ceil(context.sampleRate * seconds), context.sampleRate)
    const samples = sound.getChannelData(0)
    let brown = 0, spark = 0
    for (let i = 0; i < samples.length; i++) {
      const white = 2 * marsHash(20210515, i, 7) - 1
      const t = i / context.sampleRate
      brown = brown * .977 + .14 * white
      spark = Math.max(Math.abs(white) > .997 ? 1 : 0, spark * Math.exp(-850 / context.sampleRate))
      if (kind === 'wind') samples[i] = brown + .37 * white
      else if (kind === 'crackle') samples[i] = spark * white
      else {
        const pop = kind === 'mortar'
        const phase = 2 * Math.PI * ((pop ? 94 : 44) * t + (pop ? 2.1 : 1.2) * (1 - Math.exp(-42 * t)))
        samples[i] = Math.exp(-6 * t / seconds) * (.65 * Math.sin(phase) + brown * .54 + white * (pop ? .55 : .08))
      }
    }
    return sound
  }

  function layer(source: AudioBufferSourceNode | OscillatorNode, type: BiquadFilterType, hz: number, q: number) {
    const filter = context.createBiquadFilter()
    filter.type = type
    filter.Q.value = q
    filter.frequency.value = hz
    const gain = context.createGain()
    gain.gain.value = 0
    source.connect(filter).connect(gain).connect(output)
    nodes.push(source, filter, gain)
    loops.push(source)
    source.start()
    return { gain: gain.gain, frequency: filter.frequency }
  }

  const wind = buffer(2, 'wind')
  function noise(data = wind) {
    const source = context.createBufferSource()
    source.buffer = data
    source.loop = true
    return source
  }
  const roar = layer(noise(), 'bandpass', 750, .82)
  const crackle = layer(noise(buffer(2, 'crackle')), 'highpass', 1800, .6)
  const fabric = layer(noise(), 'bandpass', 340, 1.3)
  const engine = layer(noise(), 'lowpass', 150, 1.6)
  const bass = context.createOscillator(), motor = context.createOscillator()
  bass.type = 'triangle'
  motor.type = 'sawtooth'
  const low = layer(bass, 'lowpass', 120, .6), servo = layer(motor, 'lowpass', 620, .55)
  const sounds = { mortar: buffer(.34, 'mortar'), impact: buffer(.52, 'impact') }
  const active = new Map<AudioBufferSourceNode, GainNode>()
  function pulse(kind: keyof typeof sounds, volume: number) {
    const source = context.createBufferSource(), gain = context.createGain()
    source.buffer = sounds[kind]
    gain.gain.value = volume
    source.connect(gain).connect(output)
    active.set(source, gain)
    source.onended = () => {
      active.delete(source)
      source.disconnect()
      gain.disconnect()
    }
    source.start()
  }
  function clearPulses() {
    for (const [source, gain] of active) {
      source.onended = null
      source.stop()
      source.disconnect()
      gain.disconnect()
    }
    active.clear()
  }
  function mix(frame: MarsAudioFrame) {
    const levels = marsSoundLevels(frame), now = context.currentTime
    roar.frequency.setTargetAtTime(levels.roarHz, now, .07)
    roar.gain.setTargetAtTime(levels.roar, now, .065)
    crackle.gain.setTargetAtTime(levels.crackle, now, .05)
    fabric.gain.setTargetAtTime(levels.fabric, now, .013)
    engine.gain.setTargetAtTime(levels.engine, now, .055)
    engine.frequency.setTargetAtTime(levels.engineHz * 2.2, now, .05)
    bass.frequency.setTargetAtTime(levels.engineHz, now, .065)
    low.gain.setTargetAtTime(levels.engine * .4, now, .04)
    motor.frequency.setTargetAtTime(levels.servoHz, now, .045)
    servo.gain.setTargetAtTime(levels.servo, now, .045)
  }
  return {
    context, output, mix, pulse, clearPulses,
    dispose() {
      clearPulses()
      for (const source of loops) source.stop()
      for (const node of nodes) node.disconnect()
      void context.close()
    },
  }
}

export function createMarsAudio() {
  let graph: ReturnType<typeof createGraph> | undefined
  let previous: MarsAudioFrame | undefined
  let muted = false, audible = false, disposed = false, volume = .7
  function unlock() {
    if (disposed || typeof AudioContext !== 'function') return
    if (!graph) {
      let context: AudioContext
      try { context = new AudioContext() } catch { return }
      graph = createGraph(context)
    }
    if (graph.context.state === 'suspended') void graph.context.resume().catch(() => {})
  }
  function master() {
    if (!graph) return
    const now = graph.context.currentTime
    graph.output.gain.cancelScheduledValues(now)
    graph.output.gain.setTargetAtTime(!muted && audible ? volume : 0, now, .018)
  }
  function silence(reset = false) {
    if (reset) previous = undefined
    if (!audible) return
    audible = false
    graph?.clearPulses()
    master()
  }
  function update(frame: MarsAudioFrame) {
    if (!graph) return
    const last = previous
    previous = frame
    if (muted || frame.paused || (frame.timeScale ?? 1) > 4 || frame.phase === 'FAILED') return silence()
    if (!audible) { audible = true; master() }
    graph.mix(frame)
    if (!last) return
    if (frame.t < last.t) return graph.clearPulses()
    if (!last.mortarCapEjected && frame.mortarCapEjected) graph.pulse('mortar', .63)
    const contact = (f: MarsAudioFrame) => !!f.touchdown || f.legStrokes.some(stroke => stroke > 0)
    if (contact(frame) && !contact(last)) {
      const speed = Math.abs(frame.touchdown?.verticalSpeedMps ?? last.verticalSpeedMps)
      graph.pulse('impact', clamp(.2 + .12 * speed, .2, .8))
    }
  }
  return {
    unlock, update, silence,
    setMuted(value: boolean) { muted = value; master() },
    setVolume(value: number) { volume = clamp(value, 0, 1); master() },
    dispose() {
      disposed = true
      graph?.dispose()
      graph = previous = undefined
    },
  }
}
