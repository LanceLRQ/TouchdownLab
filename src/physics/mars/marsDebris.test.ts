import { describe, expect, it } from 'vitest'
import { Q, V } from '@/core/math'
import { defaultMarsConfig } from '@/core/mars/tianwen1Spec'
import type { MarsOrbiterState } from '@/core/mars/types'
import { createFlatPadTerrain } from '@/core/terrain'
import { marsFlightData, marsInitialEntry, stepMarsCoast } from './marsEntryDynamics'
import { marsBackshellSeparation, predictMarsImpact, releaseMarsDebris, stepMarsDebris, stepMarsOrbiter } from './marsDebris'

const config = defaultMarsConfig({ profile: 'TW1_ORBIT_SEP' })
const ground = createFlatPadTerrain(-1.5)
const pose = { positionEnu: V.create(0, 0, 1350), velocityEnu: V.create(0, 0, -64), attitudeEnu: Q.identity() }

describe('火星分离体独立积分', () => {
  it('沿解锁轴只施加一次分离脉冲，30 s 后独立抬轨并燃烧 250 s', () => {
    let coast = stepMarsCoast(marsInitialEntry(config), 15)
    let orbiter: MarsOrbiterState = { ...coast, separated: false, thrustN: 0, burnDirectionEnu: V.zero() }
    const attitudeEnu = Q.fromAxisAngle(V.create(0, 1, 0), Math.PI / 2)
    orbiter = stepMarsOrbiter(orbiter, { ...coast, t: 15, attitudeEnu }, 0)
    expect(V.distance(orbiter.velocityEnu, V.add(coast.velocityEnu, V.create(.65)))).toBeLessThan(1e-10)
    let impulse = 0
    for (let t = 16; t <= 615; t++) {
      const before = orbiter
      impulse += orbiter.thrustN
      coast = stepMarsCoast(coast, 1)
      orbiter = stepMarsOrbiter(orbiter, { ...coast, t, attitudeEnu: Q.identity() }, 1)
      if (t === 16) expect(V.distance(orbiter.velocityEnu, coast.velocityEnu)).toBeCloseTo(.65, 3)
      if (t === 45 || t === 46 || t === 295 || t === 296) {
        const dv = V.sub(orbiter.velocityEnu, stepMarsCoast(before, 1).velocityEnu)
        expect(V.dot(dv, before.burnDirectionEnu)).toBeCloseTo(t === 46 || t === 295 ? 1.5 : 0, 5)
      }
    }
    expect(orbiter.releaseAttitudeEnu).toEqual(attitudeEnu)
    expect(impulse).toBe(3000 * 250)
    expect(marsFlightData(orbiter, config).altitudeAglM).toBeGreaterThan(marsFlightData(coast, config).altitudeAglM + 50000)
  })
  it('大底先落地，带伞背罩随风漂移，预测与触地真值相符', () => {
    const tracks = (['HEATSHIELD', 'BACKSHELL'] as const).map(kind => {
      let body = releaseMarsDebris(kind, pose, 10)
      const forecast = predictMarsImpact(body, config, ground)
      for (let i = 1; i <= 4000 && !body.impactEnu; i++) body = stepMarsDebris(body, config, ground, 10 + i / 50, 0.02)
      expect(body.impactEnu?.z).toBe(-1.5)
      expect(body.releaseAttitudeEnu).toEqual(pose.attitudeEnu)
      expect(body.impactTimeS! * 50 % 1).not.toBe(0)
      expect(V.distance(body.impactEnu!, forecast)).toBeLessThan(0.4)
      expect(stepMarsDebris(body, config, ground, 120, 0.02)).toBe(body)
      return body
    })
    expect(tracks[0].impactTimeS!).toBeLessThan(tracks[1].impactTimeS!)
    expect(tracks[1].positionEnu.x).toBeGreaterThan(tracks[0].positionEnu.x + 90)
  })
  it('忽略解锁瞬间，持续处于尾迹只告警，离开 8 m 后重新进入才判碰撞', () => {
    const body = releaseMarsDebris('BACKSHELL', pose, 0)
    expect(marsBackshellSeparation(body, pose, 0).collision).toBe(false)
    const clear = { ...pose, positionEnu: V.create(0, 0, 1320) }
    const check = marsBackshellSeparation(body, clear, 4)
    expect(check).toMatchObject({ minSeparationM: 30, warning: true, collision: false })
    expect(marsBackshellSeparation({ ...body, minSeparationM: check.minSeparationM }, pose, 5).collision).toBe(true)
    expect(marsBackshellSeparation({ ...body, minSeparationM: 8.01 }, clear, 7))
      .toMatchObject({ warning: true, collision: false })
  })
})
