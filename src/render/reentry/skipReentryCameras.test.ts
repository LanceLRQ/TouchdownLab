// @vitest-environment jsdom
import * as THREE from 'three'
import { expect, it } from 'vitest'
import { EARTH } from '@/core/constants'
import { defaultSkipReentryConfig, SIZIWANG_LZ } from '@/core/reentry/change5Returner'
import { createSkipReentrySimulation } from '@/sim/skipReentrySimulation'
import { enuToThreeVector3 } from '../adapters'
import { Change5ReturnerModel } from './change5ReturnerModel'
import { SkipReentryCameraRig } from './skipReentryCameras'
import { frame, separation } from './skipReentryFrame.fixture'

const ground = frame({ t: 2200, altitudeM: 1250, altitudeAglM: 200, positionEnu: { x: 0, y: 0, z: 200 },
  heatFluxWpm2: 0, coverSeparated: true, mainInflation: 1, phase: 'MAIN_CHUTE_DESCENT' })

it('分离同框、全球远裁剪面与 360° 环视，极限缩放不裁去地球背面', () => {
  const rig = new SkipReentryCameraRig()
  rig.resize(1440, 900)
  const center = new THREE.Vector3(0, -EARTH.equatorialRadius - SIZIWANG_LZ.elevation, 0)
  const camera = rig.update(separation, 0)
  const capsule = enuToThreeVector3(separation.positionEnu)
  const orbiter = enuToThreeVector3(separation.orbiter!.relativePositionEnu).add(capsule)
  for (const point of [capsule, orbiter]) {
    const p = point.project(camera)
    expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThan(1)
  }
  expect(camera.far).toBeGreaterThanOrEqual(4e7)
  rig.setMode('ORBIT')
  const orbit = rig.update(separation, 0).position.clone()
  for (let i = 0; i < 4; i++) {
    rig.applyInput({ yaw: Math.PI / 2 })
    rig.update(separation, 0)
    expect(camera.far).toBeGreaterThanOrEqual(5e6 + 2.5 * EARTH.equatorialRadius)
    expect(camera.far).toBeGreaterThan(camera.position.distanceTo(center) + EARTH.equatorialRadius)
    expect(camera.position.distanceTo(center)).toBeGreaterThan(EARTH.equatorialRadius / Math.sin(camera.fov * Math.PI / 360))
    if (i === 1) expect(camera.position.distanceTo(orbit)).toBeGreaterThan(1e7)
  }
  expect(camera.position.distanceTo(orbit)).toBeLessThan(1e-6)
  rig.applyInput({ zoom: 2.5 })
  rig.update(ground, 0)
  expect(camera.far).toBeGreaterThan(camera.position.distanceTo(center) + EARTH.equatorialRadius)
  rig.dispose()
})

it('机体 -Z 映射为模型 -Y，大底迎风 19°，迎风镜头在前，跟随镜头在后', () => {
  const angle = 71 * Math.PI / 180
  const entry = frame({ attitudeEnu: { x: 0, y: -Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) } })
  const model = new Change5ReturnerModel()
  model.update(entry)
  const bottom = new THREE.Vector3(0, -1, 0).applyQuaternion(model.object.quaternion)
  const flow = enuToThreeVector3(entry.airflowDirectionEnu)
  expect(THREE.MathUtils.radToDeg(bottom.angleTo(flow))).toBeCloseTo(19, 8)
  expect(model.shield.air.y).toBeCloseTo(-Math.cos(19 * Math.PI / 180))
  const rig = new SkipReentryCameraRig()
  const follow = rig.update(entry, 0).position.clone().sub(model.object.position)
  expect(follow.dot(flow)).toBeLessThan(0)
  rig.setMode('PLASMA')
  const plasma = rig.update(entry, 0).position.clone().sub(model.object.position)
  expect(plasma.dot(flow)).toBeGreaterThan(0)
  expect(plasma.length()).toBeLessThan(follow.length())
  model.dispose()
})

it.each([0, 10])('风速 %i m/s，垂降至减速伞充满期间舱体与迎风镜头不翻转', windSpeedMps => {
  const sim = createSkipReentrySimulation(defaultSkipReentryConfig({ windSpeedMps }))
  const rig = new SkipReentryCameraRig()
  rig.setMode('PLASMA')
  sim.stepBy(sim.estimatedSchedule.drogueS - 25)
  const first = sim.renderFrame()
  const body = new THREE.Quaternion().copy(first.attitudeEnu)
  const attitude = new THREE.Quaternion()
  const view = rig.update(first, 0).quaternion.clone()
  let maxBody = 0, maxView = 0
  for (let i = 0; i < 1600; i++) {
    sim.stepBy(.02)
    const current = sim.renderFrame()
    const next = rig.update(current, .02).quaternion
    maxView = Math.max(maxView, view.angleTo(next))
    maxBody = Math.max(maxBody, body.angleTo(attitude.copy(current.attitudeEnu)))
    view.copy(next)
    body.copy(attitude)
  }
  expect(sim.state.drogueInflation).toBe(1)
  expect(maxBody).toBeLessThan(THREE.MathUtils.degToRad(1))
  expect(maxView).toBeLessThan(THREE.MathUtils.degToRad(1))
  rig.dispose()
})

it('伞绳竖直、主伞不出画、伞载相机位于伞下，地面站固定追焦', () => {
  const m = new Change5ReturnerModel()
  const rig = new SkipReentryCameraRig()
  rig.resize(1440, 900)
  m.update(ground)
  const canopy = m.main.object.getObjectByName('canopy-0')!
  const top = canopy.localToWorld(new THREE.Vector3(0, .6, 0))
  expect(top.clone().sub(m.object.position).normalize().y).toBeGreaterThan(.999)
  const cam = rig.update(ground, 0)
  expect(top.clone().project(cam).y).toBeLessThan(1)
  expect(m.object.position.clone().project(cam).y).toBeGreaterThan(-1)
  rig.setMode('CHUTE_CAM')
  rig.update(ground, 0)
  expect(cam.position.y).toBeLessThan(top.y)
  expect(cam.position.y).toBeGreaterThan(m.object.position.y)
  expect(cam.getWorldDirection(new THREE.Vector3()).y).toBeCloseTo(-1, 6)
  rig.setMode('SURFACE')
  rig.update(ground, 0)
  const fixed = cam.position.clone()
  expect(Math.hypot(fixed.x, fixed.z)).toBeCloseTo(45)
  const angle = cam.fov
  rig.update({ ...ground, positionEnu: { x: 100, y: 0, z: 90 } }, 0)
  expect(cam.position).toEqual(fixed)
  expect(cam.fov).toBeGreaterThan(angle)
  expect(new THREE.Vector3(100, 96.32, 0).project(cam).length()).toBeLessThanOrEqual(1)
  m.dispose()
})

it('1440×900 标称触地时跟随镜头为结果横幅、底栏留白，主伞和舱底居中', () => {
  const model = new Change5ReturnerModel()
  const rig = new SkipReentryCameraRig()
  rig.resize(1440, 900)
  const canopy = model.main.object.getObjectByName('canopy-0') as THREE.Mesh
  const vertices = canopy.geometry.attributes.position
  const point = new THREE.Vector3()
  for (const t of [2720, 2725, 2730, 2734.48]) {
    const landing = frame({ ...ground, t, phase: 'TOUCHDOWN', outcome: 'SAFE_TOUCHDOWN',
      positionEnu: { x: 128.43, y: 306.37, z: 0 }, altitudeM: 1050, altitudeAglM: 0 })
    model.update(landing)
    model.object.updateMatrixWorld(true)
    const camera = rig.update(landing, 0)
    let top = 900
    for (let i = 0; i < vertices.count; i++) {
      point.fromBufferAttribute(vertices, i).applyMatrix4(canopy.matrixWorld).project(camera)
      top = Math.min(top, (1 - point.y) * 450)
    }
    const bottom = (1 - enuToThreeVector3(landing.positionEnu).project(camera).y) * 450
    expect(top).toBeGreaterThan(180)
    expect(bottom).toBeLessThan(720)
    expect((top + bottom) / 2).toBeGreaterThan(440)
    expect((top + bottom) / 2).toBeLessThan(475)
    expect(bottom - top).toBeGreaterThan(450)
  }
  model.dispose()
})

it('抽伞、张绳与充气全过程均容纳舱底和伞顶，切伞不突变', () => {
  const model = new Change5ReturnerModel()
  const rig = new SkipReentryCameraRig()
  rig.resize(1440, 900)
  for (const stage of ['drogue', 'main'] as const) {
    for (let i = 0; i <= 50; i++) {
      const current = frame({ ...ground, phase: stage === 'main' ? 'MAIN_CHUTE_DESCENT' : 'DROGUE_DESCENT',
        drogueInflation: stage === 'drogue' ? i / 50 : 0, mainInflation: stage === 'main' ? i / 50 : 0 })
      const before = rig.camera.position.clone()
      const camera = rig.update(current, 0)
      if (stage === 'main' && i === 0) expect(camera.position.distanceTo(before)).toBeLessThan(1e-6)
      model.update(current)
      const top = model[stage].object.getObjectByName('canopy-0')!.localToWorld(new THREE.Vector3(0, .6, 0))
      expect(top.project(camera).y).toBeLessThan(1)
      expect(enuToThreeVector3(current.positionEnu).project(camera).y).toBeGreaterThan(-1)
    }
  }
  model.dispose()
})

it('平移、缩放、旋转按显式时间阻尼，30 与 144 fps 一致，复位和减弱动画瞬时收敛', () => {
  function run(fps: number) {
    const rig = new SkipReentryCameraRig()
    const start = rig.update(ground, 0).position.clone()
    rig.applyInput({ yaw: .72, pitch: .2, zoom: -.5, panX: .2, panY: .1 })
    for (let i = 0; i < fps / 6; i++) rig.update(ground, 1 / fps)
    const middle = rig.camera.position.clone()
    const end = rig.update(ground, 0).position.clone()
    expect(middle.distanceTo(end)).toBeGreaterThan(.01)
    expect(middle.distanceTo(end)).toBeLessThan(start.distanceTo(end))
    rig.resetOffset()
    expect(rig.update(ground, .01, true).position.distanceTo(start)).toBeLessThan(1e-8)
    rig.applyViewInput(.72, .2, -.5)
    rig.applyInput({ panX: .2, panY: .1 })
    expect(rig.update(ground, -1).position.distanceTo(end)).toBeLessThan(1e-8)
    return middle
  }
  expect(run(30).distanceTo(run(144))).toBeLessThan(1e-8)
})

it('0.35 s 切换期间持续跟踪，零步长或 reducedMotion 可直接结束过渡', () => {
  const rig = new SkipReentryCameraRig()
  const start = rig.update(ground, 0).position.clone()
  rig.setMode('CHUTE_CAM')
  const middle = rig.update(ground, .175).position.clone()
  const end = rig.update(ground, .175).position.clone()
  expect(middle.distanceTo(start)).toBeGreaterThan(.1)
  expect(middle.distanceTo(end)).toBeGreaterThan(.1)
  expect(rig.update(ground, 0).position).toEqual(end)
  rig.setMode('FOLLOW')
  expect(rig.update(ground, .001, true).position).toEqual(start)
  rig.setMode('CHUTE_CAM')
  expect(rig.update(ground, 0).position).toEqual(end)
})

it('指针拖转、三种平移、捏合、滚轮和复位，释放后不再接收输入', () => {
  const rig = new SkipReentryCameraRig()
  const canvas = document.createElement('canvas')
  rig.attachPointerControls(canvas)
  rig.resize(800, 500)
  const position = () => rig.update(ground, 0).position.clone()
  const initial = position()
  function pointer(type: string, id: number, x: number, button = 0, shiftKey = false) {
    canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, button, shiftKey }))
  }
  for (const [button, shift] of [[0, false], [0, true], [1, false], [2, false]] as const) {
    pointer('pointerdown', 1, 20, button, shift)
    pointer('pointermove', 1, 55)
    pointer('pointerup', 1, 55)
    expect(position().distanceTo(initial)).toBeGreaterThan(.1)
    canvas.dispatchEvent(new MouseEvent('dblclick'))
    expect(position()).toEqual(initial)
  }
  pointer('pointerdown', 1, 10)
  pointer('pointerdown', 2, 110)
  pointer('pointermove', 2, 210)
  expect(position().distanceTo(initial)).toBeGreaterThan(5)
  canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }))
  expect(position()).toEqual(initial)
  const wheel = () => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }))
  wheel()
  expect(position()).not.toEqual(initial)
  canvas.dispatchEvent(new KeyboardEvent('keydown', { key: '0' }))
  rig.dispose()
  wheel()
  expect(position()).toEqual(initial)
})
