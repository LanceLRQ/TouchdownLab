import { describe, expect, it } from 'vitest'
import { V } from '@/core/math'
import { marsAvoidanceVelocity, marsChuteSequence } from './marsChuteSequencer'

describe('天问一号开伞与抛离时序', () => {
  it('独立监测三条含边界的安全红线，标称伞令另留裕度', () => {
    expect(marsChuteSequence(1.98, 480, -3.5, 12000)).toMatchObject({
      machOk: true, qOk: true, aoaOk: true, deployChute: false,
    })
    expect(marsChuteSequence(1.99, 481, 3.51, 12000)).toMatchObject({
      machOk: false, qOk: false, aoaOk: false, deployChute: false,
    })
    expect(marsChuteSequence(2.85, 800, -10, 17000).deployTrimWing).toBe(true)
    expect(marsChuteSequence(1.8, 380, 0, 12000).deployChute).toBe(true)
    expect(marsChuteSequence(1.8, 481, 0, 12000).deployChute).toBe(false)
    expect(marsChuteSequence(1.8, 380, -4, 12000).deployChute).toBe(false)
  })

  it('开伞后达到时长及马赫数条件才抛大底，在 1.35 km 抛背罩', () => {
    expect(marsChuteSequence(0.5, 80, 0, 8000, 21).jettisonHeatshield).toBe(false)
    expect(marsChuteSequence(0.6, 80, 0, 8000, 22).jettisonHeatshield).toBe(false)
    expect(marsChuteSequence(0.55, 80, 0, 8000, 22)).toMatchObject({ jettisonHeatshield: true, separateBackshell: false })
    expect(marsChuteSequence(0.3, 30, 0, 1350, 100).separateBackshell).toBe(true)
  })

  it('低速或与落区重合才自动侧移，逆风和手选方位可覆盖', () => {
    const pose = { positionEnu: V.create(0, 0, 1350), velocityEnu: V.create(5, 0, -60) }
    const wind = V.create(5), zone = { x: 200, y: 0, radiusM: 50 }
    expect(marsAvoidanceVelocity(pose, wind, zone)?.x).toBe(-15)
    pose.velocityEnu.x = 28
    expect(marsAvoidanceVelocity(pose, wind, zone)?.x).toBe(-15)
    pose.velocityEnu.x = 40
    expect(marsAvoidanceVelocity(pose, wind, zone)).toBeUndefined()
    expect(marsAvoidanceVelocity(pose, wind, zone, 'UPWIND')?.x).toBe(-15)
    expect(marsAvoidanceVelocity(pose, wind, zone, 'SOUTH')?.y).toBe(-15)
  })
})
