import { G0 } from '@/core/constants'
import { LUNAR_FOOT_ANGLES } from '@/core/lunar/lunarConstants'
import { CHANGE5_SPEC } from '@/core/lunar/lunarVehicles'
import { moonGravity, moonSphericalAltitudeM } from '@/core/lunar/moonGeometry'
import type { LunarCommand, LunarState } from '@/core/lunar/types'
import { Q, V } from '@/core/math'
import type { TerrainField } from '@/core/terrain'
import type { Vec3 } from '@/types'

const { ascender, footpadZ, ascenderOffsetM } = CHANGE5_SPEC
const { engine, rcs } = ascender
const up = V.create(0, 0, 1)

export function createAscentPad(terrain: TerrainField, heading: Vec3, padTiltRad: number, propellantKg: number, landed?: LunarState) {
  const padPosition = landed?.position ?? V.create(0, 0, terrain.heightAt(0, 0) - footpadZ)
  const padAttitude = landed?.attitude ?? Q.fromAxisAngle(V.cross(up, heading), padTiltRad)
  const position = V.add(padPosition, Q.rotate(padAttitude, V.scale(up, ascenderOffsetM)))
  const initial: LunarState = {
    t: 0, phase: 'ASCENT_PREFLIGHT', position, attitude: padAttitude, velocity: V.zero(), angularVelocity: V.zero(),
    propellantKg, thrustN: 0, rcsTorqueNm: V.zero(), legs: [], stableForS: 0, gammaLatched: false,
    nozzleClearanceM: 0, minNozzleClearanceM: 0,
  }
  // Fit the stationary feet to the DEM along the tilted struts. These offsets
  // describe the launch site's setup, independent of touchdown damper stroke.
  const vertical = Q.rotate(padAttitude, up)
  const legOffsets = landed?.legs.map(leg => leg.compressionM) ?? LUNAR_FOOT_ANGLES.map(angle => {
    const { footpadRadiusM: r } = CHANGE5_SPEC
    const foot = V.add(padPosition, Q.rotate(padAttitude, V.create(r * Math.cos(angle), r * Math.sin(angle), footpadZ)))
    let offset = 0
    for (let i = 0; i < 5; i++) {
      const p = V.add(foot, V.scale(vertical, offset))
      offset += (terrain.heightAt(p.x, p.y) - p.z) / vertical.z
    }
    return offset
  })
  return { padPosition, padAttitude, padTiltRad, initial, legOffsets }
}

/** Fixed engine, body-frame PD and Euler rigid-body equations. Clearance is measured from the release plane. */
export function integrateAscentDynamics(
  state: LunarState, command: LunarCommand, pad: ReturnType<typeof createAscentPad>, thrustScale: number, t: number, dt: number,
): LunarState {
  if (state.phase === 'ASCENT_PREFLIGHT') return { ...state, t }
  const thrust = command.cutoff ? 0
    : state.thrustN + (engine.thrustN * thrustScale - state.thrustN) * (1 - Math.exp(-dt / engine.lagS))
  const error = Q.multiply(Q.conjugate(state.attitude), command.attitude)
  const pd = V.sub(V.scale(V.create(error.x, error.y, error.z), error.w < 0 ? -7200 : 7200),
    V.scale(state.angularVelocity, 2100))
  const torque = V.lerp(state.rcsTorqueNm, V.clampMagnitude(pd, rcs.maxTorqueNm), 1 - Math.exp(-dt / rcs.lagS))
  // Equivalent 0.8 m lever arm, shared tank for main engine and attitude jets.
  const rcsFlow = (Math.abs(torque.x) + Math.abs(torque.y) + Math.abs(torque.z)) / (.8 * rcs.ispS * G0)
  const demand = dt * (thrust / (engine.ispS * G0) + rcsFlow)
  const used = Math.min(state.propellantKg, demand)
  const duty = demand > 0 ? used / demand : 1
  const thrustN = thrust * duty
  const rcsTorqueNm = V.scale(torque, duty)
  const mass = ascender.dryMassKg + state.propellantKg - used / 2
  const inertia = V.scale(ascender.inertiaDry, mass / ascender.dryMassKg)
  const gyro = V.cross(state.angularVelocity, V.mulComponents(inertia, state.angularVelocity))
  // Off-centre plume impingement on the cone fades over the first eight metres.
  const plumeTorque = thrustN * .035 * pad.padTiltRad * Math.max(0, 1 - state.nozzleClearanceM / 8)
  const moment = V.add(rcsTorqueNm, V.create(.8 * plumeTorque, -.6 * plumeTorque, 0))
  const angularVelocity = V.add(state.angularVelocity, V.scale(V.divComponents(V.sub(moment, gyro), inertia), dt))
  const q = state.attitude
  const dq = Q.derivative(q, V.lerp(state.angularVelocity, angularVelocity, .5))
  const attitude = Q.normalize(Q.create(q.w + dt * dq.w, q.x + dt * dq.x, q.y + dt * dq.y, q.z + dt * dq.z))

  const powered = Q.rotate(q, V.scale(up, thrustN / mass))
  const acceleration = V.add(moonGravity(state.position), powered)
  // The seat still supports the vehicle during thrust build-up.
  const supported = state.nozzleClearanceM === 0 && acceleration.z < 0
  const position = supported ? state.position : V.add(state.position,
    V.scale(V.add(state.velocity, V.scale(acceleration, dt / 2)), dt))
  const velocity = supported ? state.velocity : V.add(state.velocity,
    V.scale(V.add(acceleration, V.add(moonGravity(position), powered)), dt / 2))
  const nozzleClearanceM = moonSphericalAltitudeM(position) - moonSphericalAltitudeM(pad.initial.position)
  return {
    ...state, t, position, velocity, attitude, angularVelocity, propellantKg: state.propellantKg - used,
    thrustN, rcsTorqueNm, nozzleClearanceM, minNozzleClearanceM: Math.min(state.minNozzleClearanceM, nozzleClearanceM),
  }
}
