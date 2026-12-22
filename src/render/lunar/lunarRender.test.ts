import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { MOON_BODY } from '@/core/bodies'
import { LUNAR_FOOT_ANGLES, LUNAR_LANDER } from '@/core/lunar/lunarConstants'
import { LunarTerrainField } from '@/core/lunar/lunarTerrain'
import { LUNAR_PROFILES, type LunarRenderFrame } from '@/core/lunar/types'
import { Q, V } from '@/core/math'
import { createFlatPadTerrain, type TerrainField } from '@/core/terrain'
import { ShadowRig } from '../shadowRig'
import { Change4Model, Change5StackModel, CHANGE4_GLB_NODES, HdaVisualizer, LunarPlume, LunarSceneController, LunarWorld } from './index'
import { LunarCameraRig } from './lunarCameras'

const loadModel = vi.hoisted(() => vi.fn())
vi.mock('three/addons/loaders/GLTFLoader.js', () => ({ GLTFLoader: class { loadAsync = loadModel } }))

const frame: LunarRenderFrame = {
  t: 0,
  phase: 'APPROACH_DESCENT',
  position: { x: 1, y: 2, z: 20 },
  attitude: Q.identity(),
  altitudeM: 20,
  legCompression: [0, 0, 0, 0],
  mainThrottle: 0,
  rcsThrottle: V.zero(),
  plannedPath: [],
}

const padAttitude = Q.fromAxisAngle(V.create(0, 1, 0), .18)
const padPosition = V.create(0, 0, 1.22)
const launchFrame = {
  ...frame, profile: 'CE5_SURFACE_ASCENT', vehicle: 'CHANGE5', phase: 'ASCENT_PREFLIGHT',
  position: V.add(padPosition, Q.rotate(padAttitude, V.create(0, 0, 1.31))), attitude: padAttitude,
  ascent: { padPosition, padAttitude, padTiltRad: .18, guidanceMode: 'EXPLICIT_ADAPTIVE', separated: false,
    clearanceM: 0, deflectorPlume: 0, periluneM: -1737400, apoluneM: 2, inclinationErrRad: 0 },
} as const satisfies LunarRenderFrame

it('倾斜台面无跳变分离，漂浮原点同步，导流四向排焰和二次扬尘随净空消隐', () => {
  const stack = new Change5StackModel(), plume = new LunarPlume(stack)
  const terrain = createFlatPadTerrain()
  const { object, ascenderGroup, landerGroup } = stack
  const position = () => ascenderGroup.getWorldPosition(new THREE.Vector3())
  const rotation = () => ascenderGroup.getWorldQuaternion(new THREE.Quaternion())
  stack.update({ ...frame, position: padPosition, attitude: padAttitude })
  const start = position(), attitude = rotation()
  stack.update(launchFrame)
  expect(position().distanceTo(start)).toBeLessThan(1e-10)
  expect(rotation().angleTo(attitude)).toBeLessThan(1e-7)
  const released = { ...launchFrame, t: 3, phase: 'ASCENT_VERTICAL' as const, mainThrottle: 1,
    ascent: { ...launchFrame.ascent, separated: true, deflectorPlume: 1 } }
  stack.update(released)
  expect(position().distanceTo(start)).toBeLessThan(1e-10)
  expect(rotation().angleTo(attitude)).toBeLessThan(1e-7)
  expect(landerGroup.getObjectByName('CE5_FLAG')!.visible).toBe(true)
  plume.update(released, terrain)
  expect(plume.deflector.children).toHaveLength(4)
  expect(plume.deflector.visible && plume.dust.visible).toBe(true)
  expect(plume.object.getObjectByName('lunar-main-core')!.position.y).toBe(-.23)
  const clear = { ...released, position: V.create(24500, 0, 9000), attitude: Q.identity(),
    ascent: { ...released.ascent, clearanceM: 9000, deflectorPlume: 0 } }
  stack.update(clear)
  object.position.set(-24500, -9000, 0)
  expect(position().length()).toBe(0)
  expect(landerGroup.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(1.22 - 9000)
  plume.update(clear, terrain)
  expect(plume.deflector.visible || plume.dust.visible).toBe(false)
  const jet = plume.deflector.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.Material>
  const release = [jet.material, jet.geometry].map(resource => vi.spyOn(resource, 'dispose'))
  plume.dispose()
  expect(release.every(spy => spy.mock.calls.length === 1)).toBe(true)
  stack.dispose()
  expect(object.children).toHaveLength(0)
})

it('嫦五上升器的 20 个喷口与射流唇缘和方向一一对应，平移与转动分开配喷', () => {
  const stack = new Change5StackModel(), plume = new LunarPlume(stack)
  const terrain = createFlatPadTerrain()
  const ports = stack.ascenderGroup.children.filter(p => p.name.startsWith('CE5_ASCENT_RCS_'))
  const lit = new Set<string>()
  expect(ports).toHaveLength(20)
  for (const axis of ['x', 'y', 'z'] as const) {
    for (const sign of [-1, 1]) {
      for (const translation of [true, false]) {
        const demand = { ...V.zero(), [axis]: sign }
        plume.update({ ...launchFrame, t: 3, rcsThrottle: translation ? V.zero() : demand,
          rcsTranslation: translation ? demand : V.zero() }, terrain)
        const particles = plume.object.getObjectByName('lunar-rcs') as THREE.Mesh<THREE.InstancedBufferGeometry>
        const positions = particles.geometry.attributes.iPositionSize
        const active = ports.filter(p => plume.object.getObjectByName(p.name + '-exhaust')!.visible)
        expect(active.length).toBeGreaterThan(0)
        const perPort = particles.geometry.instanceCount / active.length
        expect(Number.isInteger(perPort)).toBe(true)
        const force = new THREE.Vector3(), torque = new THREE.Vector3()
        active.forEach((p, index) => {
          const jet = new THREE.Vector3().fromBufferAttribute(positions, index * perPort)
          const direction = new THREE.Vector3(0, -1, 0).applyQuaternion(p.quaternion)
          const tip = new THREE.Vector3().fromBufferAttribute(positions, (index + 1) * perPort - 1)
          expect(jet.distanceTo(p.position.clone().addScaledVector(direction, .055 * p.scale.y))).toBeLessThan(1e-6)
          expect(tip.sub(jet).normalize().dot(direction)).toBeCloseTo(1, 6)
          force.sub(direction)
          torque.add(direction.clone().cross(p.position))
          lit.add(p.name)
        })
        const actual = translation ? force : torque
        expect(actual.dot(new THREE.Vector3(demand.x, demand.z, -demand.y))).toBeGreaterThan(0)
        if (!translation) expect(force.length()).toBeLessThan(1e-6)
      }
    }
  }
  expect(lit.size).toBe(20)
  plume.dispose()
  stack.dispose()
})

describe('月球机位输入', () => {
  function setup() {
    const element = Object.assign(new EventTarget(), {
      setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture: vi.fn(),
      getBoundingClientRect: () => ({ left: 10, top: 20, width: 800, height: 400 }),
    })
    const pose = { position: new THREE.Vector3(1, 19, -2), direction: new THREE.Vector3(0, -1, 0), up: new THREE.Vector3(0, 0, -1) }
    const rig = new LunarCameraRig({ getLandingCameraPose: () => pose }, element as unknown as HTMLElement)
    rig.resize(800, 400)
    function pointer(type: string, clientX = 100, clientY = 90, button = 0, shiftKey = false, pointerId = 1) {
      return !element.dispatchEvent(Object.assign(new Event(type, { cancelable: true }),
        { pointerId, pointerType: pointerId > 1 ? 'touch' : 'mouse', button, shiftKey, clientX, clientY }))
    }
    function wheel(deltaY: number, deltaMode = 0, clientX = 100, clientY = 90) {
      return !element.dispatchEvent(Object.assign(new Event('wheel', { cancelable: true }), { deltaY, deltaMode, clientX, clientY }))
    }
    return { rig, element, pointer, wheel }
  }

  const plane = createFlatPadTerrain()
  const docking: LunarRenderFrame = { ...frame, profile: 'CE5_ORBITAL_RENDEZVOUS', rendezvous: {
    stage: 'APPROACH', sensor: 'OPTICAL', rangeM: 30, closingRateMps: 0, lateralErrorM: 0, attitudeErrorRad: 0,
    orbiterPosition: V.zero(), orbiterAttitude: Q.identity(), relativePosition: V.create(30), relativeVelocity: V.zero(),
    clawProgress: 0, transferMm: 0, docked: false,
  } }
  it('光学靶标镜头支持拖拽、滚轮和独立复位', () => {
    const { rig, pointer, wheel } = setup()
    rig.setMode('DOCKING_OPTICAL')
    rig.update(docking, plane)
    const camera = rig.getActiveCameras()[0].camera as THREE.PerspectiveCamera
    const first = camera.quaternion.clone(), fov = camera.fov
    pointer('pointerdown')
    pointer('pointermove', 120, 95)
    pointer('pointerup')
    expect(wheel(-80)).toBe(true)
    rig.update(docking, plane)
    expect(camera.fov).toBeLessThan(fov)
    expect(camera.quaternion.angleTo(first)).toBeGreaterThan(.1)
    rig.applyViewInput(5, 5, 0)
    rig.update(docking, plane)
    const expected = first.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(.25, -.25, 0, 'YXZ')))
    expect(camera.quaternion.angleTo(expected)).toBeCloseTo(0, 6)
    rig.reset()
    rig.update(docking, plane)
    expect(camera.quaternion.angleTo(first)).toBeCloseTo(0)
    expect(camera.fov).toBe(fov)
    rig.dispose()
  })

  it('着陆器回望机位在地形上方追踪，上升、旋转和镜头缩放相互独立', () => {
    const { rig, pointer, wheel } = setup()
    rig.setMode('PAD_LOOKBACK')
    rig.update(launchFrame, plane)
    const padCamera = rig.getActiveCameras()[0].camera
    padCamera.updateMatrixWorld()
    const top = new THREE.Vector3(0, 2.5, 0).project(padCamera)
    const ground = new THREE.Vector3(0, 0, 0).project(padCamera)
    expect(top.y).toBeGreaterThan(ground.y)
    expect(ground.y).toBeGreaterThan(-1)
    const view = { ...launchFrame, position: V.create(1, .2, 18), ascent: { ...launchFrame.ascent, clearanceM: 15 } }
    rig.update(view, plane)
    const camera = rig.getActiveCameras()[0].camera as THREE.PerspectiveCamera
    const initial = camera.position.clone(), fov = camera.fov
    expect(initial.length()).toBeGreaterThan(6)
    expect(initial.length()).toBeLessThan(8)
    pointer('pointerdown')
    pointer('pointermove', 145, 100)
    pointer('pointerup')
    expect(wheel(-90)).toBe(true)
    rig.update(view, plane)
    expect(camera.position.distanceTo(initial)).toBeGreaterThan(1)
    expect(camera.fov).toBeLessThan(fov)
    const sight = new THREE.Vector3(1, 18.31, -.2).sub(camera.position).normalize()
    expect(camera.getWorldDirection(new THREE.Vector3()).dot(sight)).toBeCloseTo(1, 10)
    rig.dispose()
  })

  it.each(['FOLLOW', 'ORBIT', 'SURFACE', 'SPLIT'] as const)('%s 左键旋转、归一化缩放、复位和释放', mode => {
    const { rig, pointer, wheel, element } = setup()
    rig.setMode(mode)
    rig.update(frame, plane)
    const camera = rig.getActiveCameras()[0].camera
    const target = new THREE.Vector3(1, 20.42, -2)
    const initial = camera.position.clone()
    const distance = () => camera.position.distanceTo(target)
    const base = distance()
    const rotation = camera.quaternion.clone()
    expect(pointer('contextmenu')).toBe(mode !== 'SURFACE')
    pointer('pointerdown', 100, 90, 2)
    pointer('pointermove', 160, 120)
    pointer('pointerup')
    rig.update(frame, plane)
    if (mode === 'SURFACE') expect(element.setPointerCapture).not.toHaveBeenCalled()
    else {
      expect(element.setPointerCapture).toHaveBeenCalledWith(1)
      const translation = camera.position.clone().sub(initial)
      const shift = translation.clone().applyQuaternion(rotation.clone().invert())
      expect(shift.x).toBeLessThan(0)
      expect(shift.y).toBeCloseTo(-shift.x / 2)
      expect(shift.z).toBeCloseTo(0)
      expect(camera.quaternion.angleTo(rotation)).toBeCloseTo(0)
      rig.applyViewInput(.4, .1, 0)
      rig.update(frame, plane)
      const focus = camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(base).add(camera.position)
      expect(focus.distanceTo(target.clone().add(translation))).toBeLessThan(1e-7)
      rig.reset()
      rig.update(frame, plane)
      expect(camera.position.distanceTo(initial)).toBeLessThan(1e-7)
    }
    pointer('pointerdown')
    pointer('pointermove', 155, 110)
    pointer('pointerup')
    expect(element.releasePointerCapture).toHaveBeenCalledWith(1)
    rig.update(frame, plane)
    expect(camera.position.distanceTo(initial)).toBeGreaterThan(1)
    expect(camera.position.y).toBeGreaterThan(initial.y)
    expect(distance()).toBeCloseTo(base, 6)
    const rotated = camera.position.clone()
    pointer('pointermove', 250)
    expect(wheel(4, 1)).toBe(true)
    rig.update(frame, plane)
    expect(distance()).toBeGreaterThan(base)
    wheel(-64)
    rig.update(frame, plane)
    expect(camera.position.distanceTo(rotated)).toBeLessThan(1e-7)
    wheel(-1, 2)
    rig.update(frame, plane)
    expect(distance()).toBeLessThan(base)
    rig.reset()
    rig.update(frame, plane)
    expect(camera.position.distanceTo(initial)).toBeLessThan(1e-7)
    rig.dispose()
    expect(wheel(60)).toBe(false)
  })

  it.each(LUNAR_PROFILES.filter(p => p !== 'CE5_SURFACE_ASCENT' && p !== 'CE5_ORBITAL_RENDEZVOUS'))('%s 下视支持拖动、光学缩放，限幅后可立即反向', profile => {
    const { rig, pointer, wheel } = setup()
    const current = { ...frame, profile }
    rig.setMode('LCAM')
    rig.update(current, plane)
    const camera = rig.getActiveCameras()[0].camera as THREE.PerspectiveCamera
    const initial = camera.quaternion.clone()
    pointer('pointerdown')
    pointer('pointermove', 800, -500)
    pointer('pointerup')
    for (let i = 0; i < 4; i++) expect(wheel(-160)).toBe(true)
    rig.applyViewInput(-.05, .05, .1)
    rig.update(current, plane)
    const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(-.4, -.4, 0, 'YXZ'))
    expect(camera.quaternion.angleTo(initial.clone().multiply(rotation))).toBeCloseTo(0, 6)
    expect(camera.fov).toBeCloseTo(56 * .35 * Math.exp(.1))
    rig.applyViewInput(-10, 10, 10)
    rig.update(current, plane)
    expect(camera.fov).toBeCloseTo(56 * 1.6)
    rig.dispose()
  })

  it.each([1, 0])('中键或 Shift 左键（button=%i）平移按墙钟阻尼、限幅，跨段清零', button => {
    const { rig, pointer } = setup()
    const camera = rig.getActiveCameras()[0].camera
    rig.update(frame, plane)
    const initial = camera.position.clone()
    const base = initial.distanceTo(new THREE.Vector3(1, 20.42, -2))
    pointer('pointerdown', 100, 90, button, button === 0)
    pointer('pointermove', 3000, 90)
    pointer('pointerup')
    rig.update(frame, plane, undefined, false, .065)
    expect(camera.position.distanceTo(initial)).toBeCloseTo(.85 * base * (1 - Math.exp(-1)))
    rig.update(frame, plane)
    expect(camera.position.distanceTo(initial)).toBeCloseTo(.85 * base)
    rig.reset()
    rig.update(frame, plane, undefined, false, .065)
    expect(camera.position.distanceTo(initial)).toBeCloseTo(.85 * base * Math.exp(-1))
    rig.update(launchFrame, plane)
    rig.update(frame, plane)
    expect(camera.position.distanceTo(initial)).toBeLessThan(1e-7)
    rig.dispose()
  })

  it.each(['FOLLOW', 'SURFACE', 'ORBIT'] as const)('%s 可拉近到 2.1 米，保留机身净空', mode => {
    const { rig } = setup()
    rig.setMode(mode)
    rig.update(frame, plane)
    rig.applyViewInput(0, 0, -20)
    rig.update(frame, plane)
    const eye = rig.getActiveCameras()[0].camera.position
    expect(eye.distanceTo(new THREE.Vector3(1, 20.42, -2))).toBeCloseTo(2.1)
    expect(eye.distanceTo(new THREE.Vector3(1, 20, -2))).toBeGreaterThan(1.2)
    rig.dispose()
  })

  it('偏心特写旋转到平移焦点背面仍在机身包络外', () => {
    const { rig, pointer } = setup()
    rig.update(frame, plane)
    pointer('pointerdown', 100, 90, 2)
    pointer('pointermove', 200, 90)
    pointer('pointerup')
    rig.applyViewInput(-Math.PI / 2, 0, -20)
    rig.update(frame, plane)
    const camera = rig.getActiveCameras()[0].camera
    expect(camera.position.distanceTo(new THREE.Vector3(1, 20, -2))).toBeCloseTo(1.21)
    rig.dispose()
  })

  it('双指张开拉近、捏合拉远，中点拖动平移，抬起后单指从当前位置继续旋转', () => {
    const { rig, pointer } = setup()
    const touch = (type: string, id: number, x: number) => pointer(type, x, 90, 0, false, id)
    rig.update(frame, plane)
    const camera = rig.getActiveCameras()[0].camera
    const focus = new THREE.Vector3(1, 20.42, -2)
    const base = camera.position.distanceTo(focus), rotation = camera.quaternion.clone()
    touch('pointerdown', 2, 200)
    touch('pointerdown', 3, 300)
    touch('pointermove', 2, 150)
    touch('pointermove', 3, 350)
    rig.update(frame, plane)
    expect(camera.position.distanceTo(focus)).toBeCloseTo(base / 2)
    touch('pointermove', 2, 240)
    touch('pointermove', 3, 340)
    rig.update(frame, plane)
    const before = camera.position.clone()
    const local = before.clone().sub(focus).applyQuaternion(rotation.clone().invert())
    expect(local.z).toBeCloseTo(base)
    expect(local.x).toBeLessThan(0)
    expect(camera.quaternion.angleTo(rotation)).toBeCloseTo(0)
    touch('pointerup', 2, 240)
    touch('pointermove', 3, 340)
    rig.update(frame, plane)
    expect(camera.position.distanceTo(before)).toBeLessThan(1e-7)
    touch('pointermove', 3, 360)
    rig.update(frame, plane)
    expect(camera.quaternion.angleTo(rotation)).toBeGreaterThan(.1)
    rig.dispose()
  })

  it('热力图双键拖动、滚轮和键盘控制范围，平滑复位且减少动态效果时立即收敛', () => {
    const { rig, pointer, wheel } = setup()
    rig.setMode('HEATMAP')
    rig.update(frame, plane)
    const camera = rig.getActiveCameras()[0].camera as THREE.OrthographicCamera
    const start = camera.position.clone(), span = camera.top
    expect(span).toBeCloseTo(58 * .59)
    expect(pointer('contextmenu')).toBe(true)
    for (const button of [0, 2]) {
      pointer('pointerdown', 100, 90, button)
      pointer('pointermove', 110, 100)
      pointer('pointerup')
    }
    expect(wheel(-80)).toBe(true)
    rig.update(frame, plane, undefined, false, .065)
    expect(camera.position.x).toBeCloseTo(-span * .1 * (1 - Math.exp(-1)))
    expect(camera.position.z).toBeCloseTo(camera.position.x)
    expect(camera.top).toBeLessThan(span)
    rig.applyViewInput(10, 10, -10)
    rig.update(frame, plane)
    expect(camera.top).toBeCloseTo(.25 * span)
    expect(camera.position.x).toBeCloseTo(29)
    expect(camera.position.z).toBeCloseTo(-29)
    rig.applyViewInput(0, 0, 10)
    rig.update(frame, plane)
    expect(camera.top).toBeCloseTo(1.5 * span)
    rig.reset()
    rig.update(frame, plane, undefined, false, .065)
    expect(camera.position.x).toBeCloseTo(29 * Math.exp(-1))
    expect(camera.top).toBeGreaterThan(span)
    rig.setReducedMotion(true)
    rig.update(frame, plane, undefined, false, .001)
    expect(camera.position).toEqual(start)
    expect(camera.top).toBe(span)
    rig.dispose()
  })

  it('横竖分屏的 LCAM 不接管指针，取消捕获后停止旋转', () => {
    const { rig, element, pointer, wheel } = setup()
    rig.setMode('SPLIT')
    pointer('pointerdown', 500)
    expect(pointer('contextmenu', 500)).toBe(false)
    expect(wheel(50, 0, 500)).toBe(false)
    rig.resize(400, 800)
    pointer('pointerdown', 100, 300)
    expect(wheel(50, 0, 100, 300)).toBe(false)
    expect(element.setPointerCapture).not.toHaveBeenCalled()
    rig.update(frame, plane)
    const [main, lcam] = rig.getActiveCameras().map(view => view.camera)
    const initial = main.position.clone(), fixed = lcam.quaternion.clone()
    expect(initial.x).toBeCloseTo(1 - 7.6 - 20 * .014)
    for (const end of ['pointercancel', 'lostpointercapture']) {
      pointer('pointerdown')
      pointer(end)
      pointer('pointermove', 200)
    }
    rig.update(frame, plane)
    expect(main.position.equals(initial)).toBe(true)
    rig.applyViewInput(.2, .1, 0)
    rig.update(frame, plane)
    expect(main.position.distanceTo(initial)).toBeGreaterThan(1)
    expect(lcam.quaternion.equals(fixed)).toBe(true)
    rig.reset()
    expect(wheel(50)).toBe(true)
    rig.update(frame, plane)
    expect(main.position.equals(initial)).toBe(false)
    expect(lcam.quaternion.equals(fixed)).toBe(true)
    rig.dispose()
  })

  it('旋转与对数缩放按墙钟指数收敛，复位同样平滑，零或负步长直接收敛', () => {
    const sample = (hz: number) => {
      const { rig } = setup()
      const camera = rig.getActiveCameras()[0].camera
      const target = new THREE.Vector3(1, 20.42, -2)
      rig.update(frame, plane)
      const start = camera.position.clone()
      rig.applyViewInput(.7, .3, Math.log(2))
      const tick = (dt: number) => rig.update(frame, plane, undefined, false, dt)
      for (let i = 0; i < hz / 2; i++) tick(1 / hz)
      const halfway = camera.position.clone()
      expect(halfway.distanceTo(target) / start.distanceTo(target)).toBeCloseTo(2 ** (1 - Math.exp(-.5 / .08)), 10)
      tick(0)
      const end = camera.position.clone()
      expect(end.distanceTo(target)).toBeCloseTo(2 * start.distanceTo(target))
      rig.reset()
      tick(.02)
      expect(camera.position.distanceTo(start)).toBeGreaterThan(1)
      expect(camera.position.distanceTo(end)).toBeGreaterThan(1)
      tick(-1)
      expect(camera.position.distanceTo(start)).toBeLessThan(1e-8)
      rig.dispose()
      return halfway
    }
    expect(sample(30).distanceTo(sample(144))).toBeLessThan(1e-8)
  })

  it('单透视机位平滑切换世界位置、朝向和视场，切换中可打断，减少动态效果时瞬切', () => {
    const { rig } = setup()
    const anchor = new THREE.Vector3(150, 27, -13)
    const camera = () => rig.getActiveCameras()[0].camera as THREE.PerspectiveCamera
    rig.update(frame, plane, anchor)
    const start = camera().position.clone().add(anchor), rotation = camera().quaternion.clone()
    rig.setMode('SURFACE')
    rig.update(frame, plane, undefined, false, .175)
    const mid = camera().position.clone(), midRotation = camera().quaternion.clone()
    expect(camera().fov).toBeCloseTo(41)
    rig.update(frame, plane, undefined, false, .175)
    expect(camera().fov).toBe(39)
    expect(mid.distanceTo(start.clone().lerp(camera().position, .5))).toBeLessThan(1e-7)
    expect(midRotation.angleTo(rotation.slerp(camera().quaternion, .5))).toBeCloseTo(0, 6)
    rig.setMode('FOLLOW')
    rig.update(frame, plane, undefined, false, .05)
    rig.applyViewInput(.1, 0, 0)
    rig.update(frame, plane, undefined, false, .01)
    expect(camera().fov).toBe(43)
    expect(camera().position.distanceTo(start)).toBeLessThan(.5)
    rig.setMode('SURFACE')
    rig.setReducedMotion(true)
    rig.applyViewInput(.2, .1, .3)
    rig.update(frame, plane, undefined, false, .001)
    expect(camera().fov).toBe(39)
    const reduced = camera().position.clone()
    rig.update(frame, plane)
    expect(camera().position.distanceTo(reduced)).toBeLessThan(1e-8)
    rig.dispose()
  })

  it.each(['HEATMAP', 'SPLIT', 'ORBIT'] as const)('进入和退出 %s（高空整月）都不插值', mode => {
    const { rig } = setup()
    const high = { ...frame, profile: 'CE4_FULL_DESCENT' as const, altitudeM: 8000 }
    const tick = () => rig.update(high, plane, undefined, false, .01)
    tick()
    const start = rig.getActiveCameras()[0].camera.position.clone()
    rig.setMode(mode)
    tick()
    const position = rig.getActiveCameras()[0].camera.position.clone()
    rig.update(high, plane)
    expect(rig.getActiveCameras()[0].camera.position.distanceTo(position)).toBeLessThan(1e-7)
    rig.setMode('FOLLOW')
    tick()
    expect(rig.getActiveCameras()[0].camera.position.distanceTo(start)).toBeLessThan(1e-7)
    rig.dispose()
  })

  it('同段切回追踪保留偏移，起飞、远程、近程首帧均清零并中止旧过渡', () => {
    const { rig } = setup()
    const camera = rig.getActiveCameras()[0].camera
    rig.update(frame, plane)
    rig.applyViewInput(.5, .2, .4)
    rig.update(frame, plane)
    const moved = camera.position.clone()
    rig.setMode('ORBIT')
    rig.update(frame, plane)
    rig.setMode('FOLLOW')
    rig.update(frame, plane)
    expect(camera.position.distanceTo(moved)).toBeLessThan(1e-8)
    const far = { ...docking, rendezvous: { ...docking.rendezvous!, stage: 'FAR_PHASING' as const } }
    for (const current of [launchFrame, far, docking]) {
      const snapshot = { ...current, profile: 'CE5_FULL_MISSION' as const }
      const fresh = setup().rig
      fresh.update(snapshot, plane)
      rig.update(snapshot, plane, undefined, false, .01)
      expect(camera.position.distanceTo(fresh.getActiveCameras()[0].camera.position)).toBeLessThan(1e-8)
      fresh.dispose()
      rig.applyViewInput(.5, .2, .4)
      rig.update(snapshot, plane)
      rig.setMode('ORBIT')
      rig.update(snapshot, plane, undefined, false, .01)
      rig.setMode('FOLLOW')
    }
    rig.dispose()
  })

  it('全流程起飞无着陆目标时月面机位仍在实际发射台侧前方，随高度连续过渡', () => {
    const { rig } = setup()
    rig.setMode('SURFACE')
    const pad = V.create(83, -52, 1.22)
    const camera = rig.getActiveCameras()[0].camera
    const update = (h: number) => {
      const anchor = new THREE.Vector3(pad.x, h, -pad.y)
      rig.update({ ...launchFrame, profile: 'CE5_FULL_MISSION', altitudeM: h, position: V.create(pad.x, pad.y, h),
        ascent: { ...launchFrame.ascent, padPosition: pad } }, plane, anchor)
      return camera.position.clone().add(anchor)
    }
    const position = update(2.6)
    expect(Math.hypot(position.x - pad.x, position.z + pad.y)).toBeCloseTo(18, 0)
    expect(position.y).toBeCloseTo(2.5)
    for (const h of [200, 1000]) {
      const before = update(h - .001)
      expect(before.y).toBeGreaterThan(0)
      expect(before.distanceTo(update(h + .001))).toBeLessThan(.01)
    }
    rig.dispose()
  })

  function sampling(t: number): LunarRenderFrame {
    return { ...frame, vehicle: 'CHANGE5', phase: 'SURFACE_SAMPLING', position: V.create(0, 0, 1.17),
      attitude: Q.fromAxisAngle(V.create(0, 0, 1), .34), altitudeM: 1.17, sampling: {
        stage: t < 10 ? 'DRILL' : t < 24 ? 'SCOOP' : t < 25 ? 'FLAG' : 'COMPLETE',
        progress: t / 30, drillDepthM: Math.min(t / 5, 2), armProgress: THREE.MathUtils.clamp((t - 10) / 14, 0, 1),
        flagProgress: THREE.MathUtils.clamp(t - 24, 0, 1), sampleGrams: 0,
      } }
  }

  it.each([[1440, 900], [400, 800]])('采样导播连续跟随钻杆、铲斗和展旗，%i × %i 旗面四角和着陆器完整入画', (w, h) => {
    const model = new Change5StackModel()
    const rig = new LunarCameraRig(model)
    rig.resize(w, h)
    const camera = rig.getActiveCameras()[0].camera
    const project = (node: string, x = 0, y = 0) => {
      const ndc = model.object.getObjectByName('CE5_' + node)!.localToWorld(new THREE.Vector3(x, y, 0)).project(camera)
      expect(Math.max(Math.abs(ndc.x), Math.abs(ndc.y), Math.abs(ndc.z)), node).toBeLessThan(1)
      return ndc
    }
    const pose = (t: number) => {
      const view = sampling(t)
      model.update(view)
      rig.update(view, plane)
      camera.updateMatrixWorld()
      return camera.position.clone()
    }
    for (const t of [10, 24, 25]) expect(pose(t - .001).distanceTo(pose(t + .001))).toBeLessThan(.02)
    const drill = pose(6)
    project('DRILL')
    project('LANDER', -1.4, -1.16)
    for (const t of [14, 16, 17.5, 19, 22, 23.5]) {
      expect(pose(t).distanceTo(drill)).toBeGreaterThan(1)
      project('SCOOP')
      project('SCOOP', .18, -.2)
    }
    for (const t of [24.5, 25, 29]) {
      pose(t)
      for (const y of [0, -.9]) expect(project('FLAG', 2, y).x).toBeGreaterThan(project('FLAG', 0, y).x)
      for (let i = 0; i < 4; i++) project('FOOTPAD_' + i)
      project('SOLAR_PORT', -2.12)
      project('SOLAR_STARBOARD', 2.12)
    }
    rig.dispose()
    model.dispose()
  })

  it.each(['rotate', 'pan', 'wheel', 'keyboard'])('采样阶段 %s 接管后基准构图冻结，复位或离开采样后恢复', action => {
    const { rig, pointer, wheel } = setup()
    const camera = rig.getActiveCameras()[0].camera
    const pose = (t: number, dt = 0) => {
      rig.update(sampling(t), plane, undefined, false, dt)
      return camera.position.clone()
    }
    const flag = pose(26), drill = pose(5)
    if (action === 'keyboard') rig.applyViewInput(.2, .15, .1)
    else if (action === 'wheel') wheel(-80)
    else {
      pointer('pointerdown', 100, 90, action === 'pan' ? 2 : 0)
      pointer('pointermove', 120, 100)
      pointer('pointerup')
    }
    const manual = pose(5)
    expect(manual.distanceTo(drill)).toBeGreaterThan(.1)
    expect(pose(16, .016).distanceTo(manual)).toBeLessThan(1e-7)
    expect(pose(26).distanceTo(manual)).toBeLessThan(1e-7)
    rig.reset()
    expect(pose(26).distanceTo(flag)).toBeLessThan(1e-7)
    rig.applyViewInput(.1, 0, 0)
    rig.update(frame, plane)
    expect(pose(5).distanceTo(pose(20))).toBeGreaterThan(1)
    rig.dispose()
  })

  it('环绕在 4–15 km 连续拉远，越过 6 km 和裁剪面边界无闪切，整月态不平移', () => {
    const { rig, pointer } = setup()
    rig.setMode('ORBIT')
    const camera = rig.getActiveCameras()[0].camera as THREE.PerspectiveCamera
    const centre = new THREE.Vector3(0, -MOON_BODY.equatorialRadius, 0)
    const pose = (h: number) => {
      rig.update({ ...frame, profile: 'CE4_FULL_DESCENT', position: V.create(0, 0, h), altitudeM: h }, plane)
      const { position, fov, near, far } = camera
      expect(position.distanceTo(centre)).toBeGreaterThan(MOON_BODY.equatorialRadius)
      return { position: position.clone(), fov, near, far }
    }
    expect(pose(4000).fov).toBe(43)
    expect(pointer('contextmenu')).toBe(true)
    for (const h of [4000, 6000, 9500, 12000, 15000]) {
      const before = pose(h - .001), after = pose(h + .001)
      expect(before.position.distanceTo(after.position)).toBeLessThan(h === 6000 ? .1 : 10)
      expect(Math.abs(before.fov - after.fov)).toBeLessThan(.0001)
      expect(Math.abs(before.near - after.near)).toBeLessThan(.001)
      expect(Math.abs(before.far - after.far)).toBeLessThan(10)
    }
    for (let h = 4000; h <= 15000; h += 100) {
      const { position, far } = pose(h)
      expect(position.distanceTo(new THREE.Vector3(0, h, 0))).toBeLessThan(far)
    }
    expect(camera.near).toBe(1000)
    expect(camera.position.distanceTo(centre)).toBeCloseTo(20_000_000)
    expect(pointer('contextmenu')).toBe(false)
    rig.applyViewInput(0, 0, -20)
    const nearGlobe = pose(15000).position
    expect(nearGlobe.distanceTo(centre)).toBeCloseTo(MOON_BODY.equatorialRadius + 150_000)
    expect(nearGlobe.y).toBeCloseTo(centre.y)
    rig.dispose()
  })

  it('下降广角构图下大幅俯仰仍在月面以上，跨过高低空切换边界保持连续', () => {
    const { rig, pointer, wheel } = setup()
    const camera = rig.getActiveCameras()[0].camera
    const update = (height: number) => {
      rig.update({ ...frame, profile: 'CE4_FULL_DESCENT', position: { x: 0, y: 0, z: height }, altitudeM: height }, plane)
      return camera.position.clone()
    }
    pointer('pointerdown')
    pointer('pointermove', 135, -40)
    wheel(160)
    for (const height of [5500, 2400, 1000, 450, 200, 110]) {
      const before = update(height + .001)
      expect(before.y).toBeGreaterThan(0)
      expect(update(height - .001).distanceTo(before)).toBeLessThan(.1)
    }
    rig.dispose()
  })

  it.each(['FOLLOW', 'ORBIT', 'SURFACE'] as const)('%s 对跖侧可拉远和旋转，变更原点不改变取景，低空不穿地', mode => {
    const { rig, pointer, wheel } = setup()
    const radius = MOON_BODY.equatorialRadius
    const high = { ...frame, profile: 'CE4_ORBITAL_DESCENT' as const, altitudeM: 100000,
      position: { x: 0, y: 0, z: -2 * radius - 100000 } }
    const anchor = new THREE.Vector3(0, high.position.z, 0)
    const focus = new THREE.Vector3(0, mode === 'ORBIT' ? -radius - anchor.y : .42, 0)
    rig.setMode(mode)
    rig.update(high, plane, anchor)
    const camera = rig.getActiveCameras()[0].camera
    const original = camera.position.clone()
    pointer('pointerdown')
    pointer('pointermove', 150, 115)
    pointer('pointerup')
    for (let i = 0; i < 9; i++) wheel(160)
    rig.update(high, plane, anchor)
    const distance = camera.position.distanceTo(focus)
    expect(distance).toBeGreaterThan(Math.max(120, original.distanceTo(focus)))
    expect(camera.far).toBeGreaterThan(distance + radius)
    expect(camera.position.x).not.toBeCloseTo(original.x)
    if (mode === 'FOLLOW') expect(camera.position.y).toBeLessThan(original.y)
    const absolute = camera.position.clone().add(anchor)
    rig.update(high, plane)
    expect(camera.position.distanceTo(absolute)).toBeLessThan(1e-6)
    rig.reset()
    rig.update(high, plane, anchor)
    expect(camera.position.distanceTo(original)).toBeLessThan(1e-6)
    pointer('pointerdown')
    pointer('pointermove', 100, -100)
    wheel(160)
    rig.update(frame, createFlatPadTerrain(3))
    expect(camera.position.y).toBeGreaterThan(3)
    rig.dispose()
  })
})

describe('月球域基础场景', () => {
  it('从同一个 ENU 地形场取高程，保留朝上的可见表面', () => {
    const terrain: TerrainField = {
      ...createFlatPadTerrain(), heightAt: (x, y) => 0.12 * x - 0.06 * y + 1,
    }
    const world = new LunarWorld()
    world.setTerrain(terrain)
    world.object.updateMatrixWorld(true)
    const hit = new THREE.Raycaster(new THREE.Vector3(2, 10, -4), new THREE.Vector3(0, -1, 0))
      .intersectObject(world.object, true).find(hit => hit.object instanceof THREE.Mesh)
    expect(hit?.point.y).toBeCloseTo(terrain.heightAt(2, 4), 6)
    expect(world.surfaceHeightAt(2, -4)).toBeCloseTo(terrain.heightAt(2, 4), 12)
    world.dispose()
    expect(world.object.children).toHaveLength(0)
  })

  it('细分网格能在格点之间保留窄巨石的真实顶部', () => {
    const obstacle = { id: 'small', kind: 'BOULDER' as const, x: 10.125, y: 3.125, radiusM: 0.11, heightM: 0.32, azimuthRad: 0 }
    const field = new LunarTerrainField({ terrainPreset: 'VON_KARMAN_NOMINAL', seed: 123, customObstacles: [obstacle] })
    const world = new LunarWorld()
    world.setTerrain(field)
    const hit = new THREE.Raycaster(new THREE.Vector3(obstacle.x, 10, -obstacle.y), new THREE.Vector3(0, -1, 0))
      .intersectObject(world.object, true).find(result => result.object instanceof THREE.Mesh)
    expect(hit?.point.y).toBeCloseTo(field.heightAt(obstacle.x, obstacle.y), 6)
    world.dispose()
  })

  it('完整下降的高空追踪画面同时取景米级着陆器与球面月表', () => {
    const position = { x: -400_000, y: 0, z: -31_265 }
    const highFrame: LunarRenderFrame = { ...frame, profile: 'CE4_FULL_DESCENT', phase: 'MAIN_BRAKING',
      position, altitudeM: 15_000, sphericalAltitudeM: 15_000 }
    const plane = createFlatPadTerrain()
    const model = new Change4Model()
    const rig = new LunarCameraRig(model)
    const world = new LunarWorld()
    model.update(highFrame)
    rig.update(highFrame, plane)
    const { camera } = rig.getActiveCameras()[0]
    expect(camera.position.distanceTo(model.object.position)).toBeLessThan(25)

    world.setCurvedHorizon(true)
    world.update(camera)
    world.object.updateMatrixWorld(true)
    camera.updateMatrixWorld(true)
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(0, -0.65), camera)
    const hit = ray.intersectObject(world.object, true).find(({ object }) => object.visible && object instanceof THREE.Mesh)
    expect(hit?.distance).toBeGreaterThan(15_000)
    expect(hit?.distance).toBeLessThan(camera.far)
    ray.setFromCamera(new THREE.Vector2(0, 0.9), camera)
    expect(ray.intersectObject(world.object, true).some(({ object }) => object.visible && object instanceof THREE.Mesh)).toBe(false)

    rig.update(frame, plane)
    world.setCurvedHorizon(false)
    world.update(camera)
    expect(camera.far).toBe(3400)
    expect(world.object.getObjectByName('lunar-horizon-shell')?.visible).toBe(false)
    world.dispose()
    rig.dispose()
    model.dispose()
  })

  it('完整剖面的地面网格在外环保留同一个高程场', () => {
    const plane = { ...createFlatPadTerrain(), halfExtentM: 400, heightAt: (x: number) => x / 20 }
    const world = new LunarWorld()
    world.setTerrain(plane)
    world.object.updateMatrixWorld(true)
    const ray = new THREE.Raycaster(new THREE.Vector3(300, 50, -10), new THREE.Vector3(0, -1, 0))
    expect(ray.intersectObject(world.object, true).find(({ object }) => object instanceof THREE.Mesh)?.point.y).toBeCloseTo(15)
    world.dispose()
  })

  it('四足 ENU 足印随四元数转动，压缩时只有对应足垫沿载具体 +z 位移', async () => {
    const model = new Change4Model()
    const attitude = Q.fromEuler(Math.PI / 2, 0, 0)
    model.update({ ...frame, attitude, legCompression: [0.14, 0, 0.09, 0] })
    expect(model.object.position.toArray()).toEqual([1, 20, -2])
    for (const [index, angle] of LUNAR_FOOT_ANGLES.entries()) {
      const node = model.object.getObjectByName(CHANGE4_GLB_NODES.footpads[index])!
      const azimuth = angle + Math.PI / 2
      const compression = [0.14, 0, 0.09, 0][index]
      const world = node.getWorldPosition(new THREE.Vector3())
      expect(world.x).toBeCloseTo(frame.position.x + LUNAR_LANDER.footpadRadiusM * Math.cos(azimuth), 10)
      expect(world.y).toBeCloseTo(frame.position.z + LUNAR_LANDER.footpadZ + compression, 10)
      expect(world.z).toBeCloseTo(-frame.position.y - LUNAR_LANDER.footpadRadiusM * Math.sin(azimuth), 10)
    }
    expect(await model.loadGlb('/models/change4.glb')).toBe(false)
    expect(model.object.getObjectByName(CHANGE4_GLB_NODES.footpads[0])).toBeTruthy()
    model.dispose()
  })

  it('GLB 的嵌套足垫仍沿载具体轴压缩，LCAM 随模型姿态和挂点旋转', async () => {
    const scene = new THREE.Group()
    const exportedRoot = new THREE.Group()
    exportedRoot.rotation.z = Math.PI / 5
    scene.add(exportedRoot)
    const feet = CHANGE4_GLB_NODES.footpads.map(name => {
      const foot = new THREE.Object3D()
      foot.name = name
      foot.position.set(1.5, -1.1, 1.5)
      exportedRoot.add(foot)
      return foot
    })
    const lcam = new THREE.Object3D()
    lcam.name = CHANGE4_GLB_NODES.landingCamera
    lcam.position.set(0.65, -0.7, -0.6)
    lcam.rotation.x = 0.12
    exportedRoot.add(lcam)
    const nozzle = new THREE.Object3D()
    nozzle.name = 'CE4_RCS_X_A_POS_150'
    nozzle.position.set(-0.2, 0.1, 1.25)
    nozzle.rotation.y = 0.4
    exportedRoot.add(nozzle)
    const localNozzle = nozzle.getWorldPosition(new THREE.Vector3())
    loadModel.mockResolvedValueOnce({ scene })
    vi.stubGlobal('document', {})
    const model = new Change4Model()
    try {
      expect(await model.loadGlb('/models/change4.glb')).toBe(true)
      model.update(frame)
      const rested = feet[2].getWorldPosition(new THREE.Vector3())
      model.update({ ...frame, legCompression: [0, 0, 0.18, 0] })
      const displacement = feet[2].getWorldPosition(new THREE.Vector3()).sub(rested)
      expect(displacement.toArray()).toEqual([expect.closeTo(0), expect.closeTo(0.18), expect.closeTo(0)])
      expect(model.getLandingCameraPose().position.toArray()).toEqual(lcam.getWorldPosition(new THREE.Vector3()).toArray())
      expect(model.getLandingCameraPose().direction.y).toBeGreaterThan(-0.95)
      const plume = new LunarPlume(model)
      plume.update({ ...frame, rcsThrottle: { x: 0.7, y: 0, z: 0 } }, createFlatPadTerrain())
      const rcsExhaust = plume.object.getObjectByName('CE4_RCS_X_A_POS_150-exhaust')!
      expect(rcsExhaust.visible).toBe(true)
      expect(rcsExhaust.position.toArray()).toEqual(localNozzle.toArray())
      expect(plume.object.getObjectByName('CE4_RCS_X_A_POS_10-exhaust')?.visible).toBe(true)
      expect(plume.object.getObjectByName('CE4_RCS_X_A_NEG_150-exhaust')?.visible).toBe(false)
      plume.dispose()
    } finally {
      model.dispose()
      vi.unstubAllGlobals()
    }
  })

  it('激光扫掠和靶心随重置及回放收起，月尘采样由仿真帧决定', () => {
    const plane = createFlatPadTerrain(2)
    const hda = new HdaVisualizer()
    hda.update({ ...frame, t: 4.1, scanStartedAt: 4 }, plane)
    expect(hda.object.getObjectByName('lunar-lidar-fan')?.visible).toBe(true)
    const target = { x: 5, y: 6, z: 2, yawRad: Math.PI / 3, cost: 0.2, fuelKg: 1, marginM: 1.8, safe: true, slopeRad: 0, roughnessM: 0 }
    hda.update({ ...frame, t: 4.3, scanStartedAt: 4, target }, plane)
    expect(hda.object.getObjectByName('lunar-lidar-fan')?.visible).toBe(false)
    expect(hda.object.getObjectByName('lunar-target')?.visible).toBe(true)
    hda.update(frame, plane)
    expect(hda.object.getObjectByName('lunar-target')?.visible).toBe(false)
    hda.dispose()

    const plume = new LunarPlume()
    const hover = { ...frame, t: 20, altitudeM: 4.5, mainThrottle: 0.32 }
    plume.update(hover, plane)
    const dust = plume.dust.geometry.getAttribute('position')
    const snapshot = Array.from(dust.array)
    plume.update({ ...hover, t: 19 }, plane)
    expect(Array.from(dust.array)).not.toEqual(snapshot)
    plume.update(hover, plane)
    expect(Array.from(dust.array)).toEqual(snapshot)
    expect(plume.dust.visible).toBe(true)
    plume.update(frame, plane)
    expect(plume.dust.visible).toBe(false)
    plume.dispose()
  })

  it('三维热力覆盖和网格线共享当前月面高程，LCAM 隐去这些导引层', () => {
    const hda = new HdaVisualizer()
    const plane = createFlatPadTerrain(3)
    hda.update({ ...frame, hazardMap: {
      width: 2, height: 2, originX: 1, originY: 2, spacingM: 1,
      elevation: Float64Array.of(2, 2, 2, 2), slopeRad: new Float64Array(4), roughnessM: new Float64Array(4),
      marginM: Float64Array.of(0.8, 1, 1.1, 0), occlusion: Float64Array.of(0, 0, 0, 0.7), safe: Uint8Array.of(1, 1, 1, 0),
    } }, plane)
    const mesh = hda.object.getObjectByName('lunar-hazard-overlay') as THREE.Mesh
    const grid = hda.object.getObjectByName('lunar-hazard-grid') as THREE.LineSegments
    expect(mesh.geometry.getAttribute('position').getY(0)).toBeCloseTo(3.11, 6)
    expect(grid.visible).toBe(true)
    expect(grid.geometry.getIndex()?.count).toBeGreaterThan(0)
    expect(grid.layers.mask).not.toBe(1)
    hda.dispose()
  })

  it('光学俯瞰投影对齐半像元边缘和粗选靶点，进入精避障后收起', () => {
    const plane = createFlatPadTerrain(3)
    const hda = new HdaVisualizer()
    const coarseFrame: LunarRenderFrame = { ...frame, profile: 'CE4_FULL_DESCENT', phase: 'COARSE_AVOIDANCE',
      opticalScan: { t: 0, position: { x: 16, y: 26, z: 2000 }, altitudeM: 2000, resolution: 2,
        originX: 11, originY: 21, spacingM: 10, grayscale: new Float32Array(4) },
      coarseTarget: { x: 15, y: 25 },
    }
    hda.update(coarseFrame, plane)
    const footprint = hda.object.getObjectByName('lunar-optical-footprint') as THREE.LineSegments
    const target = hda.object.getObjectByName('lunar-coarse-target')
    expect(footprint?.visible).toBe(true)
    expect(target?.visible).toBe(true)
    const position = footprint.geometry.getAttribute('position')
    expect(position.getX(0)).toBeCloseTo(6)
    expect(position.getZ(0)).toBeCloseTo(-16)
    expect(position.getY(0)).toBeGreaterThan(3)
    hda.update({ ...coarseFrame, phase: 'APPROACH_DESCENT' }, plane)
    expect(footprint.visible).toBe(false)
    expect(target?.visible).toBe(false)
    hda.update(coarseFrame, plane)
    expect(footprint.visible).toBe(true)
    hda.dispose()
  })

  it('以单独色段高亮二次改道，中间没有虚假的连接线', () => {
    const hda = new HdaVisualizer()
    hda.update({ ...frame, plannedPath: [{ x: 0, y: 0, z: 100 }, { x: 7, y: 8, z: 45 },
      { x: 6, y: 7, z: 44 }, { x: 1, y: 9, z: 30 }], plannedPathBreaks: [2] }, createFlatPadTerrain())
    const first = hda.object.getObjectByName('lunar-divert-0') as THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>
    const second = hda.object.getObjectByName('lunar-divert-1') as THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>
    expect(first.geometry.getAttribute('position').count).toBe(2)
    expect(second.geometry.getAttribute('position').count).toBe(2)
    expect(second.geometry.getAttribute('position').getX(0)).toBe(6)
    expect(first.material.color.getHex()).not.toBe(second.material.color.getHex())
    hda.dispose()
  })

  it('对跖侧使用相对坐标，参考轨道和实飞线与机位同步，复位不丢失轨迹', () => {
    const scene = new THREE.Scene(), sun = new THREE.DirectionalLight()
    const canvas = new EventTarget()
    const controller = new LunarSceneController({
      scene, sun, shadowRig: new ShadowRig(sun, new THREE.Vector3(1, 1, 0)),
      renderer: { shadowMap: {}, domElement: canvas } as THREE.WebGLRenderer,
      setNightMode: vi.fn(), setLightingProfile: vi.fn(), setQuality: vi.fn(),
      steelEnvironment: vi.fn(), resize: vi.fn(), dispose: vi.fn(),
    }, { renderViewport: vi.fn(), releaseSlotsFrom: vi.fn(), setQuality: vi.fn(), dispose: vi.fn() })
    controller.resize(1280, 720)
    const radius = MOON_BODY.equatorialRadius
    const position = { x: 0, y: 0, z: -2 * radius - 100000.03125 }
    const previous = { ...position, x: -4, z: position.z + .0625 }
    const high: LunarRenderFrame = { ...frame, position, t: 10, altitudeM: 100000, profile: 'CE4_ORBITAL_DESCENT',
      phase: 'ORBIT_COAST', referenceOrbits: { circular: [previous, position], transfer: [position, V.create(0, 0, 15000)] } }
    const withTrail = { ...high, trajectory: [{ position: previous, t: 8, phase: high.phase }] }
    controller.setCameraMode('SPLIT')
    controller.render(withTrail)
    const [follow, lcam] = controller.cameras.getActiveCameras().map(view => view.camera)
    expect(controller.model.object.position.length()).toBe(0)
    expect(controller.plume.object.parent).toBe(controller.model.object)
    for (const object of [controller.world.object, controller.plume.dust, controller.hda.object]) {
      expect(object.position.y).toBe(-position.z)
    }
    expect(follow.position.length()).toBeLessThan(25)
    expect(follow.up.y).toBeCloseTo(-1, 8)
    expect(lcam.position.length()).toBeLessThan(12)
    expect(lcam.getWorldDirection(new THREE.Vector3()).y).toBeCloseTo(1, 7)
    expect(follow.far).toBeGreaterThanOrEqual(6000000)
    expect(follow.near).toBeCloseTo(1.2)
    const lines = ['lunar-circular-orbit', 'lunar-transfer-orbit', 'lunar-descent-trail']
      .map(name => scene.getObjectByName(name) as THREE.Line)
    for (const line of [lines[0], lines[2]]) {
      const vertices = line.geometry.getAttribute('position')
      expect(vertices.getY(0)).toBe(.0625)
      expect(vertices.getY(1)).toBe(0)
    }
    controller.setCameraMode('ORBIT')
    controller.render(withTrail)
    const camera = controller.cameras.getActiveCameras()[0].camera
    const centre = new THREE.Vector3(0, -radius - position.z, 0)
    const distance = camera.position.distanceTo(centre)
    // Even the lowest part of the ellipse projects beyond the lunar silhouette.
    const limb = radius / Math.sqrt(1 - (radius / distance) ** 2)
    expect(limb).toBeLessThan(radius + 15000)
    expect(camera.far).toBeGreaterThan(distance + radius)
    expect(lines.every(line => line.visible)).toBe(true)
    const original = camera.position.clone()
    canvas.dispatchEvent(Object.assign(new Event('wheel'), { deltaMode: 0, deltaY: 80 }))
    controller.render(withTrail)
    expect(camera.position.distanceTo(centre)).toBeGreaterThan(distance)
    expect(camera.far).toBeGreaterThan(camera.position.distanceTo(centre) + radius)
    controller.resetView()
    controller.setTrajectoryVisible(false)
    controller.setHdaOverlayVisible(false)
    controller.render(withTrail)
    expect(camera.position.distanceTo(original)).toBeLessThan(1e-7)
    expect(lines.every(line => !line.visible)).toBe(true)
    expect(controller.hda.object.visible).toBe(false)
    controller.setTrajectoryVisible(true)
    controller.setHdaOverlayVisible(true)
    controller.render(withTrail)
    expect(lines.every(line => line.visible)).toBe(true)
    expect(lines[2].geometry.drawRange.count).toBe(2)
    controller.render(frame)
    expect(lines.every(line => !line.visible)).toBe(true)
    expect(controller.world.object.position.length()).toBe(0)
    expect(controller.hda.object.visible).toBe(true)
    const lander = controller.model
    controller.render({ ...frame, vehicle: 'CHANGE5', mainThrottle: .7 })
    const stack = controller.model
    expect(stack).toBeInstanceOf(Change5StackModel)
    expect(lander.object.parent).toBeNull()
    expect(controller.plume.object.parent).toBe(stack.object)
    expect(controller.plume.object.getObjectByName('lunar-main-expansion')!.position.y).toBeCloseTo(-.60)
    controller.render(frame)
    expect(controller.model).toBe(lander)
    expect(stack.object.parent).toBeNull()
    expect(controller.plume.object.parent).toBe(lander.object)
    controller.dispose()
    expect(stack.object.children).toHaveLength(0)
    expect(scene.children).toHaveLength(0)
  })

  it('小窗复用离屏缓冲，跟随机载位姿或绕月旋转，读回失败也恢复主视口', () => {
    const scene = new THREE.Scene(), sun = new THREE.DirectionalLight()
    const previous = new THREE.WebGLRenderTarget()
    const renderer = {
      shadowMap: { enabled: true }, autoClear: false, domElement: new EventTarget(),
      getRenderTarget: () => previous, getActiveCubeFace: () => 2, getActiveMipmapLevel: () => 1,
      setRenderTarget: vi.fn(), render: vi.fn(), readRenderTargetPixels: vi.fn(),
    }
    const controller = new LunarSceneController({
      scene, sun, shadowRig: new ShadowRig(sun, new THREE.Vector3(1, 1, 0)),
      renderer: renderer as unknown as THREE.WebGLRenderer, setNightMode: vi.fn(), setLightingProfile: vi.fn(),
      setQuality: vi.fn(), steelEnvironment: vi.fn(), resize: vi.fn(), dispose: vi.fn(),
    }, { renderViewport: vi.fn(), releaseSlotsFrom: vi.fn(), setQuality: vi.fn(), dispose: vi.fn() })
    const drawing = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: vi.fn() }
    const canvas = { isConnected: true, width: 288, height: 180, clientWidth: 288, clientHeight: 180,
      getContext: () => drawing } as unknown as HTMLCanvasElement
    const angles = { azimuth: 0, elevation: 0 }
    const high: LunarRenderFrame = { ...frame, profile: 'CE4_ORBITAL_DESCENT', phase: 'TRANSFER_COAST',
      position: V.create(0, 0, 100000), altitudeM: 100000, referenceOrbits: { circular: [frame.position], transfer: [frame.position] } }
    controller.resize(1280, 800)
    controller.render(high)
    const stars = scene.getObjectByName('lunar-stars')!
    const snapshot = () => [stars.position.clone(), stars.scale.clone(), scene.children.map(obj => obj.visible)]
    const original = snapshot()
    const helpers = ['lunar-circular-orbit', 'lunar-transfer-orbit', 'lunar-descent-trail', 'lunar-lander-marker']
    const checkRestored = () => {
      expect(snapshot()).toEqual(original)
      expect(helpers.every(name => (scene.getObjectByName(name) as THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>).material.depthTest)).toBe(true)
      expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(previous, 2, 1)
      expect(renderer.autoClear).toBe(false)
      expect(renderer.shadowMap.enabled).toBe(true)
    }
    renderer.render.mockImplementationOnce((_: THREE.Scene, camera: THREE.PerspectiveCamera) => {
      expect(helpers.every(name => !scene.getObjectByName(name)!.visible)).toBe(true)
      expect(controller.model.object.visible).toBe(false)
      expect(camera.position).toEqual(controller.model.getLandingCameraPose().position)
      expect(camera.far).toBeGreaterThan(100000)
    })
    const clock = vi.spyOn(performance, 'now').mockReturnValue(100)
    renderer.readRenderTargetPixels.mockImplementationOnce((_target, _x, _y, _width, _height, pixels) => { pixels[0] = 77 })
    expect(controller.renderCameraInset(canvas, 'LCAM', angles)).toBe(true)
    expect(drawing.putImageData.mock.calls[0][0].data[(canvas.height - 1) * canvas.width * 4]).toBe(77)
    clock.mockReturnValue(179)
    expect(controller.renderCameraInset(canvas, 'LCAM', angles)).toBe(false)
    expect(renderer.render).toHaveBeenCalledOnce()
    checkRestored()
    const lcam = renderer.render.mock.calls[0][1] as THREE.PerspectiveCamera
    const initial = lcam.quaternion.clone()
    expect(controller.renderCameraInset(canvas, 'LCAM', { azimuth: .2, elevation: -.2, zoom: .6 })).toBe(true)
    expect(lcam.fov).toBeCloseTo(44 * .6)
    expect(lcam.quaternion.angleTo(initial)).toBeGreaterThan(.2)
    const target = renderer.setRenderTarget.mock.calls[0][0] as THREE.WebGLRenderTarget
    const dispose = vi.spyOn(target, 'dispose')
    renderer.render.mockImplementationOnce((_: THREE.Scene, camera: THREE.PerspectiveCamera) => {
      expect(helpers.every(name => scene.getObjectByName(name)!.visible)).toBe(true)
      expect(camera.position.distanceTo(new THREE.Vector3(0, -MOON_BODY.equatorialRadius - 100000, 0))).toBeCloseTo(5600000)
    })
    controller.renderCameraInset(canvas, 'ORBIT_3D', angles)
    expect(drawing.putImageData).toHaveBeenCalledTimes(3)
    checkRestored()
    renderer.readRenderTargetPixels.mockImplementationOnce(() => { throw new Error('readback') })
    angles.azimuth = 1
    expect(() => controller.renderCameraInset(canvas, 'ORBIT_3D', angles)).toThrow('readback')
    checkRestored()
    clock.mockRestore()
    controller.dispose()
    expect(dispose).toHaveBeenCalledOnce()
    previous.dispose()
  })

  it('通过深空后处理管线同步渲染追踪和 LCAM 两路，切回单路释放分屏资源', () => {
    const scene = new THREE.Scene(), sun = new THREE.DirectionalLight()
    const context = {
      scene, sun, shadowRig: new ShadowRig(sun, new THREE.Vector3(1, 1, 0)),
      renderer: { shadowMap: {} } as THREE.WebGLRenderer,
      setNightMode: vi.fn(), setLightingProfile: vi.fn(), setQuality: vi.fn(),
      steelEnvironment: vi.fn(), resize: vi.fn(), dispose: vi.fn(),
    }
    const pipeline = { renderViewport: vi.fn(), releaseSlotsFrom: vi.fn(), setQuality: vi.fn(), dispose: vi.fn() }
    const controller = new LunarSceneController(context, pipeline)
    controller.resize(800, 400)
    controller.setCameraMode('SPLIT')
    controller.render(frame)
    expect(context.setLightingProfile.mock.calls[0][0]).toBe('DEEP_SPACE')
    expect(pipeline.renderViewport.mock.calls.map(([, , viewport]) => viewport)).toEqual([
      { x: 0, y: 0, width: 400, height: 400 },
      { x: 400, y: 0, width: 400, height: 400 },
    ])
    const lcam = pipeline.renderViewport.mock.calls[1][1] as THREE.Camera
    expect(lcam.getWorldDirection(new THREE.Vector3()).y).toBeCloseTo(-1, 10)
    expect(pipeline.releaseSlotsFrom).toHaveBeenLastCalledWith(2)
    controller.setCameraMode('HEATMAP')
    controller.render(frame)
    expect(pipeline.releaseSlotsFrom).toHaveBeenLastCalledWith(1)
    controller.setCameraMode('FOLLOW')
    const high: LunarRenderFrame = { ...frame, t: 2, phase: 'MAIN_BRAKING', profile: 'CE4_FULL_DESCENT',
      sphericalAltitudeM: 15000, altitudeM: 15000, mainThrottle: 1, position: { x: -410000, y: 5, z: -38000 } }
    controller.render(high)
    const trail = scene.getObjectByName('lunar-descent-trail') as THREE.Line
    const engine = controller.plume.object.getObjectByName('lunar-main-expansion')!
    const length = engine.scale.y
    expect(trail.visible).toBe(true)
    expect(sun.castShadow || controller.plume.dust.visible).toBe(false)
    controller.render({ ...high, t: 550, phase: 'COARSE_AVOIDANCE', position: { x: 86, y: 42, z: 2000 },
      altitudeM: 2000, sphericalAltitudeM: 2000 })
    const vertices = trail.geometry.getAttribute('position'), color = trail.geometry.getAttribute('color')
    expect(trail.geometry.drawRange.count).toBe(2)
    expect([vertices.getX(0), vertices.getY(1), vertices.getZ(1)]).toEqual([-410000, 2000, -42])
    expect(color.getX(0)).toBeGreaterThan(color.getX(1))
    expect(engine.scale.y).toBeLessThan(length)
    controller.render(high)
    expect(trail.geometry.drawRange.count).toBe(1)
    controller.render(frame)
    expect(sun.castShadow).toBe(true)
    expect(trail.visible).toBe(false)
    controller.dispose()
    expect(scene.children).toHaveLength(0)
    expect(context.dispose).toHaveBeenCalledOnce()
    expect(pipeline.dispose).toHaveBeenCalledOnce()
  })
})

it('幽灵轨迹沿用 HDA 坐标和图层，重置、关闭和销毁释放几何体和材质', () => {
  const hda = new HdaVisualizer()
  const terrain = createFlatPadTerrain()
  const ghost = { strategy: 'BASELINE_COST', active: true, outcome: 'TIP_OVER',
    landingPosition: V.zero(), path: [frame.position, V.zero()] } as const
  for (const clear of [() => hda.reset(), () => hda.setStrategyGhosts([], terrain), () => hda.dispose()]) {
    hda.setStrategyGhosts([ghost], terrain)
    const line = hda.object.getObjectByName('ghost-BASELINE_COST') as THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>
    expect(line.layers.mask).toBe(2)
    expect(Array.from(line.geometry.attributes.position.array)).toEqual([1, 20, -2, 0, 0, 0])
    const release = line.parent!.children.flatMap(item => {
      const child = item as typeof line
      return [vi.spyOn(child.geometry, 'dispose'), vi.spyOn(child.material, 'dispose')]
    })
    clear()
    expect(release.every(spy => spy.mock.calls.length === 1)).toBe(true)
    expect(line.parent).toBeNull()
  }
})

it('幽灵俯瞰覆盖完整 200 m 下降和原点 ±35 m 靶区', () => {
  const rig = new LunarCameraRig({ getLandingCameraPose: () => ({
    position: new THREE.Vector3(), direction: new THREE.Vector3(0, -1, 0), up: new THREE.Vector3(0, 0, -1),
  }) })
  rig.resize(800, 450)
  rig.setMode('HEATMAP')
  rig.update(frame, createFlatPadTerrain(), new THREE.Vector3(), true)
  const camera = rig.getActiveCameras()[0].camera as THREE.OrthographicCamera
  expect(camera.top).toBeGreaterThanOrEqual(35)
  expect(camera.position.y).toBeGreaterThan(200)
  rig.dispose()
})

it('交会镜头跟踪双体、切换光学相机，离开交会后恢复着上组合体', () => {
  const scene = new THREE.Scene(), sun = new THREE.DirectionalLight()
  const controller = new LunarSceneController({
    scene, sun, shadowRig: new ShadowRig(sun, new THREE.Vector3(1, 1, 0)),
    renderer: { shadowMap: {} } as THREE.WebGLRenderer,
    setNightMode: vi.fn(), setLightingProfile: vi.fn(), setQuality: vi.fn(),
    steelEnvironment: vi.fn(), resize: vi.fn(), dispose: vi.fn(),
  }, { renderViewport: vi.fn(), releaseSlotsFrom: vi.fn(), setQuality: vi.fn(), dispose: vi.fn() })
  controller.resize(1100, 700)
  const attitude = Q.fromAxisAngle(V.create(0, 1, 0), -Math.PI / 2)
  const rendezvous = {
    stage: 'APPROACH', sensor: 'LIDAR', rangeM: 100, closingRateMps: 0, lateralErrorM: 0, attitudeErrorRad: 0,
    orbiterPosition: V.create(0, 0, 200000), orbiterAttitude: attitude, relativePosition: V.create(100), relativeVelocity: V.zero(),
    clawProgress: 0, transferMm: 0, docked: false,
  } as const
  const current = { ...frame, vehicle: 'CHANGE5', phase: 'LOR_APPROACH', profile: 'CE5_ORBITAL_RENDEZVOUS',
    altitudeM: 200000, position: V.create(100, 0, 200000), attitude, rendezvous } as const
  controller.render(current)
  expect(scene.getObjectByName('CE5_LANDER')!.visible).toBe(false)
  const orbiter = scene.getObjectByName('CE5_ORBITER')!
  expect(orbiter.position.x).toBe(-100)
  for (const [w, h] of [[1280, 760], [390, 800]]) {
    controller.resize(w, h)
    controller.render(current)
    const follow = controller.cameras.getActiveCameras()[0].camera
    follow.updateMatrixWorld()
    for (const object of [orbiter, scene.getObjectByName('CE5_ASCENDER')!]) {
      const screen = object.getWorldPosition(new THREE.Vector3()).project(follow)
      expect(Math.max(Math.abs(screen.x), Math.abs(screen.y))).toBeLessThan(.95)
    }
  }
  expect(controller.plume.object.parent!.name).toBe('CE5_ASCENDER')
  controller.setCameraMode('DOCKING_OPTICAL')
  controller.render(current)
  const camera = controller.cameras.getActiveCameras()[0].camera
  expect(camera.getWorldDirection(new THREE.Vector3()).x).toBeCloseTo(1, 8)
  controller.setCameraMode('FOLLOW')
  controller.render(launchFrame)
  expect(scene.getObjectByName('CE5_ORBITER')!.visible).toBe(false)
  expect(scene.getObjectByName('CE5_LANDER')!.visible).toBe(true)
  controller.dispose()
  expect(scene.children).toHaveLength(0)
})

it('用主视口相机反算月面 ENU，忽略辅助层和画布外点击', () => {
  const scene = new THREE.Scene(), sun = new THREE.DirectionalLight()
  const domElement = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 30, top: 20, width: 400, height: 200 }),
  })
  const controller = new LunarSceneController({
    scene, sun, shadowRig: new ShadowRig(sun, new THREE.Vector3(1, 1, 0)),
    renderer: { domElement, shadowMap: {} } as unknown as THREE.WebGLRenderer,
    setNightMode: vi.fn(), setLightingProfile: vi.fn(), setQuality: vi.fn(),
    steelEnvironment: vi.fn(), resize: vi.fn(), dispose: vi.fn(),
  }, { renderViewport: vi.fn(), releaseSlotsFrom: vi.fn(), setQuality: vi.fn(), dispose: vi.fn() })
  controller.resize(800, 400)
  controller.setTerrain(createFlatPadTerrain())
  expect(controller.pickGroundPoint(230, 120)).toBeUndefined()
  for (const mode of ['HEATMAP', 'FOLLOW', 'SURFACE', 'ORBIT'] as const) {
    controller.setCameraMode(mode)
    controller.render(frame)
    const camera = controller.cameras.getActiveCameras()[0].camera
    camera.position.set(0, 40, 20)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()
    const ndc = new THREE.Vector3(3, 0, -4).project(camera)
    const hit = controller.pickGroundPoint(230 + 200 * ndc.x, 120 - 100 * ndc.y)
    expect(hit?.x).toBeCloseTo(3, 5)
    expect(hit?.y).toBeCloseTo(4, 5)
  }
  expect(controller.pickGroundPoint(29, 120)).toBeUndefined()
  controller.dispose()
  expect(controller.pickGroundPoint(230, 120)).toBeUndefined()
})

it('人工靶环和脚印贴地，按需显示 AI 靶环，独立清理对比虚线和落点', () => {
  const hda = new HdaVisualizer(), terrain = createFlatPadTerrain(2)
  const target = { x: 4, y: 2, z: 0, safe: true, marginM: 2, cost: 0, padResidualM: .01,
    yawRad: 0, slopeRad: .01, roughnessM: .01, fuelKg: 1 }
  const site = { awaiting: true, preview: { ...target, x: -5 }, aiTarget: target }
  const get = (name: string) => hda.object.getObjectByName(name) as THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>
  hda.update({ ...frame, target, manualSite: site }, terrain)
  const preview = get('lunar-manual-preview')
  expect(preview.visible).toBe(true)
  const points = preview.geometry.getAttribute('position')
  expect(points.count).toBeGreaterThan(200)
  expect(points.getY(0)).toBeCloseTo(2.21)
  for (const key of ['lunar-target', 'lunar-footpad-preview', 'lunar-safety-margin']) expect(get(key).visible).toBe(false)
  hda.update({ ...frame, manualSite: { ...site, showAiHint: true } }, terrain)
  expect(get('lunar-target').visible && get('lunar-footpad-preview').visible).toBe(true)
  const aiComparison = { path: [frame.position, V.zero()], landingPosition: V.zero(), outcome: 'SAFE_TOUCHDOWN' } as const
  const release = vi.spyOn(preview.material, 'dispose')
  for (const clear of [() => hda.update(frame, terrain), () => hda.reset(), () => hda.dispose()]) {
    hda.update({ ...frame, manualSite: { awaiting: false, aiComparison } }, terrain)
    hda.setStrategyGhosts([], terrain)
    expect(preview.visible).toBe(false)
    const line = get('lunar-ai-path'), marker = get('lunar-ai-landing')
    expect(line.material).toBeInstanceOf(THREE.LineDashedMaterial)
    expect(Array.from(line.geometry.attributes.position.array)).toEqual([1, 20, -2, 0, 0, 0])
    const releases = [line, marker].flatMap(item => [vi.spyOn(item.geometry, 'dispose'), vi.spyOn(item.material, 'dispose')])
    clear()
    for (const spy of releases) expect(spy).toHaveBeenCalledOnce()
    expect(line.parent).toBeNull()
  }
  expect(release).toHaveBeenCalledOnce()
})
