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

  it('自动弹伞拒绝过低马赫数和椭球高低于 4 km 的状态，保留手动包络诊断', () => {
    expect(marsChuteSequence(1.39, 380, 0, 12000)).toMatchObject({ deployChute: false, machOk: true })
    expect(marsChuteSequence(1.4, 380, 0, 8099.3).deployChute).toBe(false)
    expect(marsChuteSequence(1.4, 380, 0, 8099.4).deployChute).toBe(true)
  })

  it('抛大底受 17–28 s 保护窗与 320 m/s 速度增量控制，约 1.3 km 抛背罩', () => {
    expect(marsChuteSequence(0.5, 80, 0, 8000, 16.99, 320).jettisonHeatshield).toBe(false)
    expect(marsChuteSequence(0.5, 80, 0, 8000, 20, 319).jettisonHeatshield).toBe(false)
    expect(marsChuteSequence(0.55, 80, 0, 8000, 20, 320)).toMatchObject({ jettisonHeatshield: true, separateBackshell: false })
    expect(marsChuteSequence(0.5, 80, 0, 8000, 28, 319).jettisonHeatshield).toBe(true)
    expect(marsChuteSequence(0.3, 30, 0, 1300, 100).separateBackshell).toBe(true)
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
