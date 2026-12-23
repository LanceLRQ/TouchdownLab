// @vitest-environment jsdom
import * as THREE from 'three'
import { expect, it } from 'vitest'
import { TIANWEN1_SPEC as spec } from '@/core/mars'
import { enuToThreeVector3 } from '../adapters'
import { MarsCameraRig, marsInsetMode } from './marsCameras'
import { marsFrame } from './marsFrame.fixture'
import { MARS_CENTER } from './marsWorld'
import { rimY, SHIELD_TIP_Y } from './tianwen1Model'

const flat = { heightAt: () => 0 }
const landing = marsFrame({ positionEnu: { x: 0, y: 0, z: 1.2 }, phase: 'TOUCHDOWN',
  heatshieldAttached: false, backshellAttached: false, legDeployRatio: 1 })

it('滑行与大气进入时，跟随镜头将进入舱完整保留在顶栏与节点提示之间', () => {
  const rig = new MarsCameraRig(flat)
  const rotation = new THREE.Quaternion(0, 0, -Math.SQRT1_2, Math.SQRT1_2)
  for (const [w, h] of [[1920, 884], [390, 844], [844, 390]]) {
    rig.resize(w, h)
    const top = 54, bottom = h < 500 ? 160 : 236
    rig.hudInsets = { top, bottom }
    for (const z of [500000, 125000, 19000]) {
      const frame = marsFrame({ positionEnu: { x: 0, y: 0, z }, phase: z > 125000 ? 'ENTRY_COAST' : 'HYPERSONIC_ENTRY',
        attitudeEnu: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 } })
      const camera = rig.update(frame)
      const points = [new THREE.Vector3(0, SHIELD_TIP_Y, 0), new THREE.Vector3(0, 2, 0)]
      for (let i = 0; i < 16; i++) {
        const a = i * Math.PI / 8, r = spec.diameterM / 2
        points.push(new THREE.Vector3(r * Math.cos(a), rimY, r * Math.sin(a)))
      }
      for (const point of points) {
        point.applyQuaternion(rotation).add(enuToThreeVector3(frame.positionEnu)).project(camera)
        const y = (1 - point.y) * h / 2
        expect(Math.abs(point.x)).toBeLessThan(1)
        expect(y).toBeGreaterThan(top)
        expect(y).toBeLessThan(h - bottom)
      }
    }
  }
})

it('相对风穿过竖直方向，开伞、摆动和抛罩时保持连续且不翻转，收纳整个盘缝带伞', () => {
  const rig = new MarsCameraRig(flat)
  rig.resize(1440, 900)
  for (const mode of ['FOLLOW', 'AERO_CHUTE'] as const) {
    rig.setMode(mode)
    let last: THREE.Quaternion | undefined
    for (let i = -20; i <= 100; i++) {
      const swing = .12 * Math.sin(i / 10)
      const f = marsFrame({ t: 20 + i / 10, phase: 'PARACHUTE_DESCENT', chuteTimeS: 20,
        positionEnu: { x: 16000, y: 860, z: 12000 - i * 9 }, chuteAttached: i >= 0,
        chuteInflation: THREE.MathUtils.smoothstep(i, 10, 32), chuteSwingRad: swing,
        airflowDirectionEnu: { x: Math.sin(i * .1) * .00001, y: 0, z: -1 } })
      const camera = rig.update(f, .016)
      if (last) expect(last.angleTo(camera.quaternion)).toBeLessThan(.01)
      last = camera.quaternion.clone()
      if (f.chuteInflation === 1) {
        const apex = new THREE.Vector3(40.54 * Math.sin(swing), 1.93 + 40.54 * Math.cos(swing), 0)
          .add(enuToThreeVector3(f.positionEnu)).project(camera)
        expect(Math.abs(apex.y)).toBeLessThan(.96)
        for (const dx of [-8, 8]) {
          const rim = new THREE.Vector3(dx + 34 * Math.sin(swing), 36, 0).add(enuToThreeVector3(f.positionEnu)).project(camera)
          expect(Math.max(Math.abs(rim.x), Math.abs(rim.y))).toBeLessThan(1)
        }
        expect(enuToThreeVector3(f.positionEnu).project(camera).y).toBeGreaterThan(-1)
      }
    }
    const release = marsFrame({ t: 30, positionEnu: { x: 16000, y: 860, z: 11100 },
      backshellAttached: false, heatshieldAttached: false, backshellDebris: { kind: 'BACKSHELL', releaseAttitudeEnu: landing.attitudeEnu,
        positionEnu: { x: 16000, y: 860, z: 11100 }, velocityEnu: { x: 0, y: 0, z: -45 }, releasedAtS: 30 } })
    expect(last!.angleTo(rig.update(release).quaternion)).toBeLessThan(.01)
  }
})

it('开伞前后保留全景，按实际抛底时刻从下方近看展腿，回拨复现构图且足垫不落入底栏', () => {
  const rig = new MarsCameraRig(flat)
  const positionEnu = { x: 0, y: 0, z: 8000 }, center = enuToThreeVector3(positionEnu)
  const release = 44
  const frame = (t: number) => marsFrame({ t, positionEnu, chuteTimeS: 20, chuteAttached: true, chuteInflation: 1,
    heatshieldAttached: t < release, legDeployRatio: THREE.MathUtils.smoothstep(t, release + 10, release + 14),
    heatshieldDebris: t < release ? undefined : { kind: 'HEATSHIELD', releasedAtS: release, releaseAttitudeEnu: landing.attitudeEnu,
      positionEnu, velocityEnu: { x: 0, y: 0, z: -80 } } })
  for (const mode of ['FOLLOW', 'AERO_CHUTE'] as const) {
    rig.setMode(mode)
    for (const [w, h] of [[1440, 900], [390, 844], [844, 390]]) {
      rig.resize(w, h)
      const top = 54, bottom = h < 500 ? 160 : 235
      rig.hudInsets = { top, bottom }
      const check = (p: THREE.Vector3) => {
        const image = p.add(center).project(rig.camera)
        expect(Math.abs(image.x)).toBeLessThan(1)
        expect((1 - image.y) * h / 2).toBeGreaterThan(top)
        expect((1 - image.y) * h / 2).toBeLessThan(h - bottom)
      }
      for (const t of [32, release + 20]) {
        rig.update(frame(t))
        check(new THREE.Vector3(0, 42.5, 0))
        check(new THREE.Vector3(0, -1.25, 0))
      }
      for (const t of [release - 1, release + 1, release + 10, release + 12, release + 14]) {
        const camera = rig.update(frame(t))
        expect(camera.position.y).toBeLessThan(center.y)
        expect(camera.position.distanceTo(center)).toBeLessThan(20)
        check(new THREE.Vector3(0, 2, 0))
        for (let i = 0; i < 4; i++) {
          const theta = i * Math.PI / 2
          check(new THREE.Vector3(Math.cos(theta) * 2.62, -1.25, Math.sin(theta) * 2.62))
        }
      }
      const close = rig.camera.position.clone()
      rig.update(frame(release + 22))
      expect(rig.update(frame(release + 14)).position).toEqual(close)
    }
  }
})

it('跟随取景保留四个足垫、动力段喷流和组合体的两端帆板', () => {
  const rig = new MarsCameraRig(flat)
  for (const [w, h] of [[1440, 900], [420, 900]]) {
    rig.resize(w, h)
    for (const altitude of [1.2, 800]) {
      const camera = rig.update({ ...landing, altitudeAglM: altitude, positionEnu: { x: 0, y: 0, z: altitude } })
      for (let i = 0; i < 4; i++) {
        const angle = (i + .5) * Math.PI / 2
        const r = spec.footpadRadiusM + .27
        const p = new THREE.Vector3(Math.cos(angle) * r, altitude - spec.legHeightM, Math.sin(angle) * r).project(camera)
        expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThan(.95)
      }
      if (altitude > 10) expect(new THREE.Vector3(0, altitude - 5.25, 0).project(camera).y).toBeGreaterThan(-1)
    }
    const f = marsFrame({ positionEnu: { x: 0, y: 0, z: 1000000 } })
    const camera = rig.update({ ...f, orbiter: { separated: false, positionEnu: f.positionEnu,
      velocityEnu: f.velocityEnu, burnDirectionEnu: { x: 1, y: 0, z: 0 }, thrustN: 0 } })
    for (const x of [-6.37, 6.37]) {
      const p = new THREE.Vector3(x, 1000003, .915).project(camera)
      expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThan(.95)
    }
  }
})

it('地面长焦在高空进场时落于曲面，伞降时可同时看清进入舱和伞顶', () => {
  const rig = new MarsCameraRig(flat)
  rig.resize(1440, 900)
  rig.setMode('SURFACE')
  const far = rig.update(marsFrame({ positionEnu: { x: 730000, y: 300, z: 47850 }, altitudeAglM: 125000 }))
  expect(far.position.y).toBeLessThan(-50000)
  expect(far.position.distanceTo(MARS_CENTER)).toBeGreaterThan(3370000)
  const camera = rig.update(marsFrame({ positionEnu: { x: 0, y: 0, z: 10000 }, chuteAttached: true, chuteInflation: 1 }))
  expect(camera.position.y).toBeCloseTo(1.65)
  const tip = new THREE.Vector3(0,10042.47,0).project(camera)
  const shield = new THREE.Vector3(0,9998.88,0).project(camera)
  expect(tip.y - shield.y).toBeGreaterThan(.8)
  expect(Math.max(Math.abs(tip.y), Math.abs(shield.y))).toBeLessThan(1)
})

it('迎风检查、仰拍伞监、下视光学、前视桅杆四阶段和画中画交换', () => {
  const rig = new MarsCameraRig(flat)
  const f = marsFrame({ positionEnu: { x: 0, y: 0, z: 12000 }, chuteAttached: true, chuteInflation: 1 })
  expect(marsInsetMode(marsFrame())).toBe('TRIM')
  expect(marsInsetMode(f)).toBe('CHUTE')
  rig.resize(1440, 900)
  rig.applyViewInput(.4, -.3, -.26)
  const external = rig.update(f).position.clone()
  const chute = rig.insetCamera.position.clone()
  expect(rig.insetCamera.getWorldDirection(new THREE.Vector3()).y).toBeGreaterThan(.999)
  rig.swapInsetCamera()
  rig.update(f)
  expect(rig.camera.position.distanceTo(chute)).toBeLessThan(1e-6)
  rig.resizeInset(f, 1.6)
  expect(rig.insetCamera.position.distanceTo(external)).toBeLessThan(1e-6)
  rig.swapInsetCamera()
  expect(rig.mode).toBe('FOLLOW')
  expect(rig.update(f).position.distanceTo(external)).toBeLessThan(1e-6)
  rig.update({ ...f, heatshieldAttached: false })
  expect(rig.insetCamera.getWorldDirection(new THREE.Vector3()).y).toBeCloseTo(-1)
  rig.update(landing)
  expect(rig.insetCamera.getWorldDirection(new THREE.Vector3()).x).toBeGreaterThan(.8)
})

it('伞降小窗等大底真正远离后再切到下视，回拨和交换主副镜头时一致', () => {
  const rig = new MarsCameraRig(flat)
  const f = marsFrame({ phase: 'HEATSHIELD_JETTISON', t: 40, heatshieldAttached: false,
    chuteAttached: true, chuteInflation: 1, chuteTimeS: 20 })
  const frame = (gap: number) => ({ ...f, heatshieldDebris: { kind: 'HEATSHIELD' as const, releasedAtS: 40,
    positionEnu: { ...f.positionEnu, z: f.positionEnu.z - gap }, velocityEnu: f.velocityEnu, releaseAttitudeEnu: f.attitudeEnu } })
  const near = frame(.1), far = frame(8)
  expect(marsInsetMode(near)).toBe('CHUTE')
  expect(marsInsetMode(far)).toBe('LCAM')
  rig.update(near)
  expect(rig.insetCamera.getWorldDirection(new THREE.Vector3()).y).toBeCloseTo(1)
  rig.swapInsetCamera()
  expect(rig.update(far).getWorldDirection(new THREE.Vector3()).y).toBeCloseTo(-1)
  expect(rig.update(near).getWorldDirection(new THREE.Vector3()).y).toBeCloseTo(1)
  expect(rig.mode).toBe('ONBOARD')
})

it('互换后复位同时清除机载小窗的缩放和朝向', () => {
  const rig = new MarsCameraRig(flat)
  rig.update(landing)
  const { fov, quaternion } = rig.insetCamera.clone()
  rig.swapInsetCamera()
  rig.applyViewInput(.7, .13, 1)
  rig.update(landing)
  rig.swapInsetCamera()
  rig.resetView()
  rig.update(landing)
  expect(rig.insetCamera.fov).toBe(fov)
  expect(rig.insetCamera.quaternion.angleTo(quaternion)).toBeLessThan(1e-6)
})

it('自拍从实际释放点拍摄，车与平台同框，手动切回不会被下一帧夺回', () => {
  const rig = new MarsCameraRig(flat)
  rig.resize(1440, 900)
  const f = marsFrame({ ...landing, phase: 'ROVER_EGRESS', rover: { ...landing.rover, phase: 'SELFIE_CAMERA',
    positionEnu: { x: 0, y: 3.55, z: 0 }, selfieCameraEnu: { x: 6.5, y: 5.8, z: .45 }, unfold: 1, rolloff: 1 } })
  rig.update(f)
  expect(rig.mode).toBe('FOLLOW')
  f.rover.selfieReady = true
  const camera = rig.update(f)
  expect(rig.mode).toBe('SELFIE')
  expect(camera.position.distanceTo(new THREE.Vector3(6.5, .45, -5.8))).toBeLessThan(1e-6)
  for (const p of [f.positionEnu, f.rover.positionEnu]) {
    const image = enuToThreeVector3(p).project(camera)
    expect(Math.max(Math.abs(image.x), Math.abs(image.y))).toBeLessThan(.85)
  }
  rig.setMode('FOLLOW')
  rig.update(f)
  expect(rig.mode).toBe('FOLLOW')
})

it('指数阻尼与帧率无关，拖动、右键平移、双指、滚轮、复位和卸载均生效', () => {
  const rig = new MarsCameraRig(flat)
  const canvas = document.createElement('canvas')
  rig.attachPointerControls(canvas)
  rig.resize(800, 600)
  const start = rig.update(landing).position.clone()
  const pointer = (type: string, id: number, x: number, y: number, button = 0) =>
    canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, button }))
  pointer('pointerdown', 1, 30, 180)
  pointer('pointermove', 1, 68, 224)
  pointer('pointerup', 1, 68, 224)
  const partial = rig.update(landing, .05).position.clone()
  const end = rig.update(landing, .05).position.clone()
  expect(partial.distanceTo(start)).toBeGreaterThan(0)
  expect(end.distanceTo(start)).toBeGreaterThan(partial.distanceTo(start))
  rig.resetView()
  rig.update(landing)
  rig.applyViewInput(38 / 600 * 2 * Math.PI, 44 / 600 * Math.PI, 0)
  expect(rig.update(landing, .1).position.distanceTo(end)).toBeLessThan(1e-6)
  rig.resetView()
  pointer('pointerdown', 1, 30, 180, 2)
  pointer('pointermove', 1, 120, 180)
  const pan = rig.update(landing).position.clone()
  expect(pan.distanceTo(start)).toBeGreaterThan(.5)
  pointer('pointerdown', 2, 210, 180)
  pointer('pointermove', 2, 310, 180)
  expect(rig.update(landing).position.distanceTo(pan)).toBeGreaterThan(1)
  canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 60 }))
  const zoom = rig.update(landing).position.clone()
  expect(zoom.distanceTo(start)).toBeGreaterThan(.3)
  rig.dispose()
  canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 120 }))
  expect(rig.update(landing).position.equals(zoom)).toBe(true)
  rig.resetView()
  expect(rig.update(landing).position.distanceTo(start)).toBeLessThan(1e-6)
})
