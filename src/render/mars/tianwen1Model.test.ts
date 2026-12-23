import * as THREE from 'three'
import { beforeAll, expect, it } from 'vitest'
import { defaultMarsConfig, MarsTerrainField, TIANWEN1_SPEC as spec } from '@/core/mars'
import { marsFrame } from './marsFrame.fixture'
import { MarsCameraRig } from './marsCameras'
import { LANDER_RCS, NOZZLE_Y, SHELL_RCS, SHIELD_TIP_Y, Tianwen1Model } from './tianwen1Model'

const terrain = new MarsTerrainField(defaultMarsConfig({ terrainPreset: 'FLAT_CALIBRATION' }))
const ground = { x: 0, y: 0, z: 0 }
const down = new THREE.Vector3(0, -1, 0)
let model: Tianwen1Model
beforeAll(() => {
  model = new Tianwen1Model(terrain)
  return () => model.dispose()
}, 20000)
const part = (name: string) => model.group.getObjectByName(name)!
const surface = (name: string) => part(name) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>

it('球锥切点两侧法线连续，蜂窝格平面投影，内衬、热环和十二道筋独立存在', () => {
  const { geometry, material } = surface('sphere-cone-TPS')
  expect(geometry).toBeInstanceOf(THREE.LatheGeometry)
  expect((geometry as THREE.LatheGeometry).parameters.segments).toBe(64)
  geometry.computeBoundingBox()
  const box = geometry.boundingBox!
  expect(box.min.y).toBeCloseTo(SHIELD_TIP_Y)
  expect(box.max.x - box.min.x).toBeCloseTo(spec.diameterM)
  const { position, uv, normal } = geometry.attributes
  const n = new THREE.Vector3()
  for (let i = 0; i < position.count; i += 13) {
    const x = position.getX(i), z = position.getZ(i)
    expect(uv.getX(i)).toBeCloseTo(.5 + x / spec.diameterM, 6)
    expect(uv.getY(i)).toBeCloseTo(.5 + z / spec.diameterM, 6)
    n.fromBufferAttribute(normal, i)
    expect(n.length()).toBeCloseTo(1, 6)
    const slope = Math.min(Math.sin(THREE.MathUtils.degToRad(20)), Math.hypot(x, z) / spec.noseRadiusM)
    expect(n.dot(down)).toBeCloseTo(Math.sqrt(1 - slope ** 2), 6)
  }
  expect((material.map as THREE.DataTexture).image.width).toBe(1024)
  expect(part('thermal-ring')).toBeDefined()
  expect(model.heatshield.children.filter(c => c.name.startsWith('shield-rib-'))).toHaveLength(12)
})

it('防热大底与配平翼材质共享逐帧气流、热流和炭化进度，三组背罩喷口与四组平台喷口随动', () => {
  const frame = marsFrame({ heatFluxWpm2: 770000, wallTempK: 1990, charProgress: .48, trimWingDeploy: .5 })
  model.update(frame)
  expect(part('trim-wing').rotation.x).toBeCloseTo(THREE.MathUtils.degToRad(17.5))
  expect(SHELL_RCS).toHaveLength(12)
  expect(LANDER_RCS).toHaveLength(26)
  expect(model.backshell.children.filter(n => n.name.startsWith('recessed-pod'))).toHaveLength(3)
  expect(model.lander.children.filter(n => n.name === 'RCS-250N')).toHaveLength(20)
  for (const name of ['sphere-cone-TPS', 'trim-TPS']) {
    const { material } = surface(name)
    const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as THREE.WebGLProgramParametersWithUniforms
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer)
    expect(shader.fragmentShader).toContain('heatRadiation(localHeat)')
    expect(shader.uniforms.uAirDir.value.distanceTo(down)).toBe(0)
    expect(shader.uniforms.uChar.value).toBe(.48)
    expect(material.emissiveIntensity).toBeGreaterThan(1)
  }
  model.update({ ...frame, heatFluxWpm2: 0, trimWingDeploy: 1 })
  expect(surface('sphere-cone-TPS').material.emissiveIntensity).toBe(0)
  expect(part('trim-wing').rotation.x).toBeCloseTo(THREE.MathUtils.degToRad(35))
})

it('弹射抽直、主吊带、开孔盘面、真实缝口、48 个三角锯齿及各伞绳末端对齐', () => {
  const frame = marsFrame({ chuteAttached: true, chuteTimeS: 10, mortarCapEjected: true, t: 10.5 })
  model.update(frame)
  expect(part('mortar-bag').position.y).toBeCloseTo(.5 * spec.chute.mortarSpeedMps)
  expect(part('mortar-cap').position.y).toBeGreaterThan(2)
  model.update({ ...frame, chuteInflation: 1, t: 20, chuteSwingRad: .1 })
  const rig = part('DGB'), disk = surface('DGB-disk'), band = surface('DGB-sawtooth-band')
  expect(part('mortar-bag').visible).toBe(false)
  expect(part('DGB-main-riser').scale.y).toBeCloseTo(spec.chute.riserM)
  expect(rig.rotation.z).toBeCloseTo(-.1)
  const position = band.geometry.attributes.position, diskPositions = disk.geometry.attributes.position
  let vent = Infinity, diskFloor = Infinity
  for (let i = 0; i < diskPositions.count; i++) {
    vent = Math.min(vent, Math.hypot(diskPositions.getX(i), diskPositions.getZ(i)))
    diskFloor = Math.min(diskFloor, diskPositions.getY(i))
  }
  expect(vent).toBeGreaterThan(.4)
  expect(diskFloor).toBeGreaterThan(position.getY(0) + .4)
  const lines = rig.children.filter(c => c.name.startsWith('DGB-line-'))
  expect(lines).toHaveLength(48)
  const p = new THREE.Vector3(), q = new THREE.Vector3()
  for (const [i, line] of lines.entries()) {
    const edge = position.count - 1 - 48 * 8 + i * 8
    expect(position.getY(edge) + .6).toBeLessThan(position.getY(edge + 4))
    band.localToWorld(p.fromBufferAttribute(position, edge))
    line.localToWorld(q.set(0, .5, 0))
    expect(p.distanceTo(q)).toBeLessThan(1e-6)
  }
})

it('伞盘投影随开伞力首峰扩张再回缩，回拨到同一伞龄得到相同半径', () => {
  const frame = marsFrame({ chuteAttached: true, chuteTimeS: 10, chuteInflation: 1, t: 10 + spec.chute.inflationS })
  const canopy = part('DGB-disk').parent!
  model.update(frame)
  const peak = canopy.scale.x
  expect(peak).toBeGreaterThan(1.05)
  model.update({ ...frame, t: frame.t + .25 })
  expect(canopy.scale.x).toBeLessThan(1)
  model.update(frame)
  expect(canopy.scale.x).toBe(peak)
})

it('大底和背罩按独立坐标落地，主伞在抛离后保持充气并在着陆后倒伏，回拨可复现', () => {
  const releaseAttitudeEnu = { ...ground, w: 1 }
  const frame = marsFrame({ t: 30, heatshieldAttached: false, backshellAttached: false,
    heatshieldDebris: { positionEnu: { x: 25, y: 3, z: 12 }, velocityEnu: ground, kind: 'HEATSHIELD', releasedAtS: 10, releaseAttitudeEnu },
    backshellDebris: { positionEnu: { x: 46, y: 7, z: 20 }, velocityEnu: ground, kind: 'BACKSHELL', releasedAtS: 20, releaseAttitudeEnu } })
  model.update(frame)
  expect(model.heatshield.position.toArray()).toEqual([25, 12, -3])
  expect(model.backshell.position.toArray()).toEqual([46, 20, -7])
  const disk = surface('DGB-disk'), start = disk.geometry.attributes.position.array.slice()
  expect(part('DGB').visible).toBe(true)
  expect(disk.parent!.scale.x).toBeGreaterThan(.9)
  const impact = { impactEnu: ground, impactTimeS: 31 }
  const landed = { ...frame, t: 40, heatshieldDebris: { ...frame.heatshieldDebris!, ...impact },
    backshellDebris: { ...frame.backshellDebris!, ...impact } }
  model.update(landed)
  const pos = disk.geometry.getAttribute('position') as THREE.BufferAttribute
  const version = pos.version
  model.update({ ...landed, windEnu: { x: 4, y: 1e-7, z: 0 } })
  expect(pos.version).toBe(version)
  model.update({ ...landed, windEnu: { x: 0, y: 4, z: 0 } })
  expect(pos.version).toBeGreaterThan(version)
  expect(model.heatshield.position.y + SHIELD_TIP_Y).toBeCloseTo(0)
  model.group.updateMatrixWorld(true)
  const rest = new THREE.Box3().setFromObject(disk, true)
  expect(rest.min.y).toBeGreaterThan(0)
  expect(rest.max.y).toBeLessThan(.5)
  model.update(frame)
  expect(disk.geometry.attributes.position.array).toEqual(start)
})

it('抛底后四腿穿过背罩下口，整个展开行程与罩沿留有净空', () => {
  const lip = (surface('backshell-rim').geometry as THREE.LatheGeometry).parameters.points[0]
  const a = new THREE.Vector3(), b = new THREE.Vector3()
  let clearance = Infinity
  for (let step = 0; step <= 40; step++) {
    model.update(marsFrame({ positionEnu: ground, heatshieldAttached: false, legDeployRatio: step / 40 }))
    model.group.updateMatrixWorld(true)
    for (const leg of model.lander.children.filter(o => /^(footpad|strut|brace)-/.test(o.name))) {
      leg.traverse(o => {
        if (!(o instanceof THREE.Mesh)) return
        const { index, attributes: { position } } = o.geometry
        // 长杆的两个端点都可能避开罩沿，须在罩沿平面截取三角边。
        for (let i = 0; i < index.count; i++) {
          a.fromBufferAttribute(position, index.getX(i)).applyMatrix4(o.matrixWorld)
          b.fromBufferAttribute(position, index.getX(i % 3 === 2 ? i - 2 : i + 1)).applyMatrix4(o.matrixWorld)
          if (a.y < lip.y && b.y < lip.y) continue
          if (a.y < lip.y) a.lerp(b, (lip.y - a.y) / (b.y - a.y))
          if (b.y < lip.y) b.lerp(a, (lip.y - b.y) / (a.y - b.y))
          clearance = Math.min(clearance, lip.x - Math.hypot(a.x, a.z), lip.x - Math.hypot(b.x, b.z))
        }
      })
    }
  }
  expect(Number.isFinite(clearance)).toBe(true)
  expect(clearance).toBeGreaterThan(.01)
})

it('大底与背罩从分离姿态继续转动，脱离后不跟着平台调姿，回拨可复现', () => {
  const releaseAttitudeEnu = { x: 0, y: 0, z: 1, w: 0 }
  const pose = { positionEnu: ground, velocityEnu: ground, releasedAtS: 30, releaseAttitudeEnu }
  const frame = marsFrame({ t: 30, heatshieldAttached: false, backshellAttached: false,
    heatshieldDebris: { ...pose, kind: 'HEATSHIELD' }, backshellDebris: { ...pose, kind: 'BACKSHELL' } })
  for (const part of [model.heatshield, model.backshell]) {
    model.update(frame)
    const start = part.quaternion.clone()
    expect(start.angleTo(new THREE.Quaternion(0, 1, 0, 0))).toBeCloseTo(0)
    model.update({ ...frame, t: 30.5 })
    const spin = part.quaternion.clone()
    expect(spin.angleTo(start)).toBeLessThan(part === model.backshell ? .06 : .8)
    model.update({ ...frame, t: 37 })
    model.update({ ...frame, t: 30.5, attitudeEnu: releaseAttitudeEnu })
    expect(part.quaternion.angleTo(spin)).toBeCloseTo(0)
  }
})

it('多连杆的十二根杆件在展开、独立缓冲、回退时精确落在足垫球铰上', () => {
  const legStrokes = [0, .04, .19, .28]
  for (const legDeployRatio of [0, .54, 1, .27]) {
    model.update(marsFrame({ legDeployRatio, legStrokes, throttle: .71 }))
    for (let i = 0; i < 4; i++) {
      const pad = part('footpad-' + i)
      if (legDeployRatio === 1) {
        expect(pad.position.y).toBeCloseTo(-spec.legHeightM + legStrokes[i])
        expect(Math.hypot(pad.position.x, pad.position.z)).toBeCloseTo(spec.footpadRadiusM)
      }
      const target = pad.position.clone().add(new THREE.Vector3(0, .105, 0))
      for (const rod of ['strut-', 'brace-1-', 'brace--1-']) {
        const node = part(rod + i)
        node.updateMatrix()
        expect(new THREE.Vector3(0, 1, 0).applyMatrix4(node.matrix).distanceTo(target)).toBeLessThan(1e-6)
      }
    }
  }
  expect(part('TW1-7500N').position.y).toBe(NOZZLE_Y)
  expect((part('TW1-7500N').children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>)
    .material.emissiveIntensity).toBeGreaterThan(2)
})

it('双轨首尾接合、末端贴地，车体收拢和四翼展开、双目桅杆、六轮及分离相机跟随姿态', () => {
  const frame = marsFrame({ positionEnu: { ...ground, z: 1.25 }, heatshieldAttached: false, backshellAttached: false })
  model.update(frame)
  expect(model.rover.position.y).toBeCloseTo(1.9)
  const folded = model.mastCamera.getWorldPosition(new THREE.Vector3())
  model.update({ ...frame, rover: { ...frame.rover, phase: 'ROVER_UNFOLD', rampDeploy: 1, unfold: 1 } })
  expect(spec.rover.trackWidthM).toBeLessThan(1.44)
  for (const z of [-spec.rover.trackWidthM / 2, spec.rover.trackWidthM / 2]) {
    const p = new THREE.Vector3(.92, 1.9, z)
    for (let i = 0; i < 6; i++) {
      const node = part('egress-' + z + '-' + i)
      expect(node.getWorldPosition(new THREE.Vector3()).distanceTo(p)).toBeLessThan(1e-6)
      const flange = node.getObjectByName('guide-flange')!
      expect(new THREE.Box3().setFromObject(flange, true).max.y).toBeGreaterThan(p.y)
      expect(node.getObjectByName('anti-slip-rungs')).toBeDefined()
      node.localToWorld(p.set(1, 0, 0))
    }
    expect(p.distanceTo(new THREE.Vector3(5, 0, z))).toBeLessThan(1e-6)
  }
  const feet = model.lander.getObjectsByProperty('name', 'ramp-foot')
  expect(feet).toHaveLength(4)
  for (const pad of feet) expect(new THREE.Box3().setFromObject(pad, true).min.y).toBeCloseTo(0, 5)
  expect(model.mastCamera.getWorldPosition(new THREE.Vector3()).y).toBeGreaterThan(folded.y + .8)
  const wings = model.rover.getObjectsByProperty('name', 'photovoltaic-array')
  expect(wings).toHaveLength(4)
  for (const wing of wings) {
    const normal = new THREE.Vector3().fromBufferAttribute((wing as THREE.Mesh).geometry.attributes.normal, 0)
      .applyQuaternion(wing.parent!.quaternion)
    expect(normal.y).toBeGreaterThan(.97)
  }
  const rover = { ...frame.rover, phase: 'SELFIE_CAMERA' as const, wheelSpinRad: 13.6, unfold: 1, rampDeploy: 1,
    positionEnu: { x: 8, y: 2, z: 0 }, selfieCameraEnu: { x: 14, y: 2, z: .25 } }
  model.update({ ...frame, rover })
  const wheels = model.rover.getObjectsByProperty('name', 'cleated-wheel')
  expect(wheels).toHaveLength(6)
  for (const wheel of wheels) {
    expect(wheel.rotation.z).toBe(-rover.wheelSpinRad)
    expect(Math.abs(wheel.position.z)).toBe(spec.rover.trackWidthM / 2)
    expect(wheel.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(.15)
  }
  expect(model.selfieCamera.visible).toBe(true)
  expect(model.selfieCamera.position.toArray()).toEqual([14, .25, -2])
  expect(model.selfieCamera.getWorldDirection(new THREE.Vector3()).x).toBeLessThan(-.98)
})

it('合影覆盖两侧平台足垫、桅杆与双翼，六个轮毂到镜头的射线不穿过任何滑轨或支腿', () => {
  const rig = new MarsCameraRig(terrain)
  const frame = marsFrame({ positionEnu: { ...ground, z: 1.24 }, phase: 'ROVER_EGRESS', legDeployRatio: 1,
    heatshieldAttached: false, backshellAttached: false, altitudeAglM: 1.24 })
  for (const sign of [-1, 1]) {
    const a = sign * THREE.MathUtils.degToRad(42)
    const eye = { x: 8.7 * Math.cos(a), y: 8.7 * Math.sin(a), z: .45 }
    const positionEnu = { x: 0, y: sign * 3.55, z: 0 }
    const yawRad = Math.atan2(eye.y - positionEnu.y, eye.x)
    const rover = { ...frame.rover, phase: 'SELFIE_CAMERA' as const, rolloff: 1, rampDeploy: 1, unfold: 1,
      yawRad, attitudeEnu: { ...ground, w: Math.cos(yawRad / 2), z: Math.sin(yawRad / 2) },
      selfieReady: true, positionEnu, selfieCameraEnu: eye }
    const photo = { ...frame, rover }
    model.update(photo)
    model.group.updateMatrixWorld(true)
    for (const [width, height] of [[1440, 900], [420, 900]]) {
      rig.resize(width, height)
      const camera = rig.update(photo)
      expect(rig.mode).toBe('SELFIE')
      for (const wheel of model.rover.getObjectsByProperty('name', 'cleated-wheel')) {
        const d = wheel.getWorldPosition(new THREE.Vector3()).sub(camera.position)
        const ray = new THREE.Raycaster(camera.position, d.clone().normalize(), .025, d.length())
        expect(ray.intersectObject(model.lander)).toHaveLength(0)
      }
      const objects = [model.rover, ...model.lander.children.filter(c => c.name.startsWith('footpad-'))]
      let max = 0
      for (const node of objects) node.traverse(child => {
        if (!(child instanceof THREE.Mesh)) return
        const vertices = child.geometry.attributes.position
        const p = new THREE.Vector3()
        for (let i = 0; i < vertices.count; i++) {
          p.fromBufferAttribute(vertices, i).applyMatrix4(child.matrixWorld).project(camera)
          max = Math.max(max, Math.abs(p.x), Math.abs(p.y))
        }
      })
      expect(max).toBeLessThan(.93)
    }
  }
})

it('环绕器展开两组三片太阳翼，抬轨羽流朝推力反向，离开剖面后隐藏', () => {
  const orbiter = { separated: true, thrustN: 3000, velocityEnu: ground, positionEnu: { ...ground, z: 125040 },
    burnDirectionEnu: { x: 1, y: 0, z: 0 } }
  model.update(marsFrame({ orbiter }))
  expect(model.orbiter.getObjectsByProperty('name', 'orbiter-array')).toHaveLength(6)
  expect(part('avoidance-plume').visible).toBe(true)
  expect(new THREE.Vector3(0, 1, 0).applyQuaternion(model.orbiter.quaternion).x).toBeCloseTo(-1)
  model.update(marsFrame())
  expect(model.orbiter.visible).toBe(false)
})

it('不同装配独立持有贴图，每件资源仅释放一次', () => {
  const other = new Tianwen1Model(terrain)
  const resources = new Set<THREE.BufferGeometry | THREE.Material | THREE.Texture>()
  other.group.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return
    resources.add(node.geometry)
    resources.add(node.material)
    for (const value of Object.values(node.material)) if (value instanceof THREE.Texture) resources.add(value)
  })
  let count = 0
  for (const resource of resources) resource.addEventListener('dispose', () => count++)
  const sibling = surface('sphere-cone-TPS').material.map!
  expect(resources.has(sibling)).toBe(false)
  other.dispose()
  other.dispose()
  expect(count).toBe(resources.size)
  expect(other.group.children).toHaveLength(0)
})

it('收拢平台、祝融号及滑轨全部包在球锥与背罩内，伞监镜头无遮挡', () => {
  model.update(marsFrame({ positionEnu: ground, chuteTimeS: 3, chuteAttached: true, chuteInflation: 1,
    mortarCapEjected: true, chuteSwingRad: .11 }))
  model.group.updateMatrixWorld(true)
  const profile = (surface('backshell-TPS').geometry as THREE.LatheGeometry).parameters.points
  const p = new THREE.Vector3()
  let max = -Infinity, offender = ''
  for (const root of [model.lander, model.rover]) {
    root.traverse(child => {
      if (!(child instanceof THREE.Mesh)) return
      const vertices = child.geometry.attributes.position
      for (let i = 0; i < vertices.count; i++) {
        p.fromBufferAttribute(vertices, i).applyMatrix4(child.matrixWorld)
        const j = profile.findIndex(point => point.y >= p.y)
        const a = profile[j - 1], b = profile[j]
        const r = j > 0 ? THREE.MathUtils.lerp(a.x, b.x, (p.y - a.y) / (b.y - a.y)) :
          1.7 + (p.y - profile[0].y) / Math.tan(THREE.MathUtils.degToRad(20))
        const d = Math.hypot(p.x, p.z) - r
        if (d > max) {
          max = d
          offender = [child.parent?.name, child.name, p.toArray().join(',')].join(' ')
        }
      }
    })
  }
  expect(max, offender).toBeLessThan(0)
  const eye = new THREE.Vector3(.74, 1.97, 0)
  const target = new THREE.Vector3(34 * Math.sin(.11), 1.93 + 34 * Math.cos(.11), 0)
  const ray = new THREE.Raycaster(eye, target.sub(eye).normalize(), .025, 27.5)
  expect(ray.intersectObjects([model.lander, model.rover, model.backshell])
    .filter(hit => hit.object.visible).map(hit => hit.object.name)).toEqual([])
})

it('驶离全程六个车轮同时与甲板、坡面或地面接触', () => {
  const base = marsFrame({ positionEnu: { ...ground, z: 1.25 }, heatshieldAttached: false, backshellAttached: false })
  const wheels = model.rover.getObjectsByProperty('name', 'cleated-wheel')
  const pitch = Math.atan2(1.9, 5) / 2
  const rail = new THREE.Line3(new THREE.Vector3(.92, 1.9), new THREE.Vector3(5, 0))
  const deck = new THREE.Line3(new THREE.Vector3(-.92, 1.9), new THREE.Vector3(.92, 1.9))
  const p = new THREE.Vector3(), q = new THREE.Vector3()
  let max = 0
  for (let i = 0; i <= 100; i++) {
    const rolloff = i / 100
    const tilt = i === 100 ? 0 : pitch
    model.update({ ...base, rover: { ...base.rover, phase: 'RAMP_ROLLOFF', rampDeploy: 1, unfold: 1,
      rolloff, positionEnu: { x: 5 * rolloff, y: 0, z: 1.9 * (1 - rolloff) },
      attitudeEnu: { ...ground, w: Math.cos(tilt), y: Math.sin(tilt) } } })
    for (const wheel of wheels) {
      wheel.getWorldPosition(p)
      p.z = 0
      const gap = Math.min(p.y, rail.closestPointToPoint(p, true, q).distanceTo(p),
        deck.closestPointToPoint(p, true, q).distanceTo(p))
      max = Math.max(max, Math.abs(gap - spec.rover.wheelRadiusM))
    }
  }
  expect(max).toBeLessThan(.002)
})
