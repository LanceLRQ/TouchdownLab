import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { marsFootpadGeometry, TIANWEN1_SPEC as spec, type MarsRenderFrame, type MarsTerrainField } from '@/core/mars'
import { LANDER_PORTS, SHELL_PORTS } from '@/core/mars/tianwen1Rcs'
import { enuToThreeVector3 } from '../adapters'
import { applyShadowFlags, isMesh } from '../shadowRig'
import { HEAT_RADIATION_GLSL } from '../reentryPlasma'
import { createSpacecraftPlume, updateSpacecraftPlume } from '../spacecraftPlume'
import { tileableNoiseTexture } from '../textures'
import { MarsTextures } from './marsTextures'
import { MARS_SUN } from './marsSky'
import { buildDgb } from './tianwen1Chute'

const { smoothstep, lerp, degToRad } = THREE.MathUtils
const up = new THREE.Vector3(0, 1, 0), down = new THREE.Vector3(0, -1, 0)
const tau = Math.PI * 2, radius = spec.diameterM / 2, nose = spec.noseRadiusM
const { deckHeightM, rampStartM, rampEndM, trackWidthM } = spec.rover
export const SHIELD_TIP_Y = -1.12
export const NOZZLE_Y = -.8
export const NOZZLE_RADIUS = .245
export const LCAM_ORIGIN = new THREE.Vector3(.44, -.355, .31)
const angle = degToRad(90 - spec.halfConeDeg), joinR = nose * Math.sin(angle)
const joinY = SHIELD_TIP_Y + nose * (1 - Math.cos(angle))
export const rimY = joinY + (radius - joinR) * Math.tan(angle)
const lipY = rimY + .049

function ports(layout: typeof SHELL_PORTS) {
  return layout.map(({ position, exhaust, ratedN }) => ({
    position: enuToThreeVector3(position, new THREE.Vector3()),
    direction: enuToThreeVector3(exhaust, new THREE.Vector3()),
    small: ratedN === 25,
  }))
}

export const SHELL_RCS = ports(SHELL_PORTS)
export const LANDER_RCS = ports(LANDER_PORTS)

const dockAxis = new THREE.Vector3(), exhaust = new THREE.Vector3()
const slew = new THREE.Quaternion()
const mounting = new THREE.Quaternion().setFromAxisAngle(up, 2.25)

/** 两器轨迹共用解锁参考点。固定安装偏置沿解锁轴保留，转姿只绕环绕器自身中心。 */
export function placeOrbiter(node: THREE.Object3D, frame: MarsRenderFrame) {
  const o = frame.orbiter!
  const q = o.releaseAttitudeEnu ?? frame.attitudeEnu
  const attitude = node.quaternion.set(q.x, q.z, -q.y, q.w).multiply(mounting)
  dockAxis.copy(up).applyQuaternion(attitude)
  enuToThreeVector3(o.positionEnu, node.position)
  if (o.separated) {
    const gap = node.position.distanceTo(enuToThreeVector3(frame.positionEnu, exhaust))
    enuToThreeVector3(o.burnDirectionEnu, exhaust).normalize().negate()
    slew.setFromUnitVectors(dockAxis, exhaust).multiply(attitude)
    attitude.slerp(slew, smoothstep(gap, 3.4, 15))
  }
  node.position.addScaledVector(dockAxis, 2.943)
}

function disposeMeshes(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>()
  root.traverse(child => {
    if (!isMesh(child)) return
    geometries.add(child.geometry)
    if (Array.isArray(child.material)) child.material.forEach(mat => materials.add(mat))
    else materials.add(child.material)
  })
  for (const geometry of geometries) geometry.dispose()
  for (const material of materials) material.dispose()
}

function group(parent: THREE.Object3D, name: string, x = 0, y = 0, z = 0) {
  const node = new THREE.Group()
  node.name = name
  node.position.set(x, y, z)
  parent.add(node)
  return node
}

function mesh<G extends THREE.BufferGeometry, M extends THREE.Material>(parent: THREE.Object3D,
  geometry: G, material: M, x = 0, y = 0, z = 0) {
  const node = new THREE.Mesh(geometry, material)
  node.position.set(x, y, z)
  parent.add(node)
  return node
}

function box(parent: THREE.Object3D, material: THREE.Material,
  w: number, h: number, d: number, x: number, y: number, z: number) {
  return mesh(parent, new THREE.BoxGeometry(w, h, d), material, x, y, z)
}

function cylinder(parent: THREE.Object3D, material: THREE.Material, r: number, h: number,
  x: number, y: number, z: number, segments = 20) {
  return mesh(parent, new THREE.CylinderGeometry(r, r, h, segments), material, x, y, z)
}

function lathe(profile: number[][], segments = 40) {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments)
}

function batch(parts: THREE.BufferGeometry[]) {
  const combined = mergeGeometries(parts)!
  for (const g of parts) g.dispose()
  return combined
}

// 连杆在局部 +Y 上从 0 延伸至 1，每次由两个球铰的实际位置反求旋转和长度。
const delta = new THREE.Vector3()
function link(rod: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) {
  rod.position.copy(a)
  delta.subVectors(b, a)
  rod.scale.y = delta.length()
  rod.quaternion.setFromUnitVectors(up, delta.normalize())
}

function tube(parent: THREE.Object3D, material: THREE.Material, r: number) {
  return mesh(parent, new THREE.CylinderGeometry(r, r, 1, 10).translate(0, .5, 0), material)
}

function bell(r: number, length: number, segments = 20) {
  return lathe([[1, 0], [.82, .18], [.56, .55], [.39, .94], [.4, 1], [.32, 1],
    [.33, .91], [.52, .54], [.78, .17], [.96, 0], [1, 0]].map(([u, v]) => [r * u, length * v]), segments)
}

export class Tianwen1Model {
  readonly group = new THREE.Group()
  readonly heatshield = group(this.group, 'heatshield')
  readonly backshell = group(this.group, 'backshell')
  readonly lander = group(this.group, 'landing-platform')
  readonly rover = group(this.group, 'Zhurong')
  readonly orbiter = group(this.group, 'orbiter')
  readonly selfieCamera = group(this.group, 'wireless-camera')
  readonly mastCamera = new THREE.Object3D()
  private readonly textures = new MarsTextures()
  private readonly gold = new THREE.MeshStandardMaterial({ ...this.textures.gold, metalness: .72, roughness: .88,
    normalScale: new THREE.Vector2(2.1, 2.1) })
  private readonly silver = new THREE.MeshStandardMaterial({ ...this.textures.silver, metalness: .64,
    normalScale: new THREE.Vector2(1.74, 1.74) })
  private readonly solar = new THREE.MeshStandardMaterial({ ...this.textures.solar, metalness: .57,
    color: new THREE.Color(.38, .8, 2.7), envMapIntensity: .54 })
  private readonly steel = new THREE.MeshStandardMaterial({ color: 0xbfbdb6, roughness: .34, metalness: .57 })
  private readonly dark = new THREE.MeshStandardMaterial({ color: 0x353337, roughness: .56, metalness: .35 })
  private readonly optical = new THREE.MeshStandardMaterial({ color: 0x131f31, roughness: .13, metalness: .57 })
  private readonly white = new THREE.MeshStandardMaterial({ color: 0xf3f1e9, roughness: .49 })
  private readonly flag = new THREE.MeshStandardMaterial({ map: this.textures.flag, roughness: .61 })
  private readonly badge = new THREE.MeshStandardMaterial({ map: this.textures.insignia, roughness: .58 })
  private readonly noise = tileableNoiseTexture({ seed: 20210515 })
  private readonly thermal = {
    uChar: { value: 0 }, uTemperature: { value: 0 }, uNoise: { value: this.noise },
    uAirDir: { value: new THREE.Vector3() },
  }
  private readonly shield = this.buildShield()
  private readonly updateShell: (frame: MarsRenderFrame, glow: number) => void
  private readonly rails: THREE.Vector3[] = []
  private readonly updatePlatform = this.buildPlatform()
  private readonly updateRover = this.buildRover()
  private orbiterWings!: THREE.Object3D
  private readonly updateOrbiter = this.buildOrbiter()
  private readonly inverse = new THREE.Quaternion()
  private readonly release = new THREE.Quaternion()
  private readonly point = new THREE.Vector3()
  private readonly axis = new THREE.Vector3()
  private disposed = false

  constructor(private readonly terrain: MarsTerrainField) {
    this.group.name = 'Tianwen-1'
    this.updateShell = this.buildShell()
    for (const port of [...SHELL_RCS, ...LANDER_RCS]) {
      const shell = SHELL_RCS.includes(port)
      const mount = group(shell ? this.backshell : this.lander, port.small ? 'RCS-25N' : 'RCS-250N')
      mount.position.copy(port.position)
      mount.quaternion.setFromUnitVectors(down, port.direction)
      const r = port.small ? .027 : .044, h = port.small ? .066 : .103
      mesh(mount, bell(r, h), this.steel)
      cylinder(mount, this.dark, .38 * r, .025, 0, h, 0)
    }
    const camera = this.selfieCamera
    box(camera, this.white, .136, .119, .106, 0, 0, 0)
    cylinder(camera, this.dark, .046, .022, 0, 0, .062).rotation.x = Math.PI / 2
    cylinder(camera, this.optical, .032, .012, 0, 0, .076).rotation.x = Math.PI / 2
    for (let i = 0; i < 3; i++) {
      const leg = tube(camera, this.steel, .009), yaw = i * tau / 3
      link(leg, new THREE.Vector3(0, -.043, 0), new THREE.Vector3(.18 * Math.cos(yaw), -.45, .18 * Math.sin(yaw)))
    }
    applyShadowFlags(this.group)
  }

  // 温度与累计炭化分别驱动即时辐射、残留炭层。局部法向在顶点着色器变到世界坐标。
  private heating(surface: THREE.MeshStandardMaterial, flap = false) {
    surface.emissive.setHex(0xffffff)
    surface.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, this.thermal)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTpsNormal;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTpsNormal = mat3(modelMatrix) * normal;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          ${HEAT_RADIATION_GLSL}
          uniform vec3 uAirDir;
          uniform float uChar, uTemperature;
          uniform sampler2D uNoise;
          varying vec3 vTpsNormal;`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          vec4 grain = texture2D(uNoise, vMapUv * 1.8);
          float patchiness = dot(grain.rba, vec3(.56,.29,.15));
          float burnt = smoothstep(.13, .74, uChar * (1.0 + patchiness) + .32 * (patchiness - .5));
          diffuseColor.rgb *= mix(vec3(1.), vec3(.13,.089,.065), burnt * ${flap ? '.42' : '1.'});
          roughnessFactor = mix(roughnessFactor, .98, burnt);
          float wind = dot(normalize(vTpsNormal), uAirDir);
          float incidence = ${flap ? '.09 + .54 * abs(wind)' : 'pow(max(0.,wind), 3.8)'};
          float localHeat = uTemperature * incidence * (.67 + .67 * patchiness);
          totalEmissiveRadiance *= heatRadiation(localHeat) * (.21 * incidence)
            * smoothstep(.02,.32,sampledDiffuseColor.r) * (.46 + .93 * grain.a);`)
    }
    surface.customProgramCacheKey = () => flap ? 'TW1-flap' : 'TW1-shield'
    return surface
  }

  private buildShield() {
    const { heatshield: body, steel, gold, dark } = this
    // 球冠与直锥在法线偏离轴线 20° 处相切，不能把 0.85 m 球冠直接延伸到 1.7 m。
    const profile = Array.from({ length: 13 }, (_, i) => {
      const t = i / 12 * angle
      return [nose * Math.sin(t), SHIELD_TIP_Y + nose * (1 - Math.cos(t))]
    })
    profile.push([radius, rimY])
    const outer = lathe(profile, 64)
    const { position, normal, uv } = outer.attributes
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), z = position.getZ(i), r = Math.hypot(x, z)
      const n = Math.max(nose, r / Math.sin(angle))
      normal.setXYZ(i, x / n, -Math.sqrt(1 - (r / n) ** 2), z / n)
      uv.setXY(i, .5 + x / spec.diameterM, .5 + z / spec.diameterM)
    }
    const skin = this.heating(new THREE.MeshStandardMaterial(this.textures.heatshield))
    mesh(body, outer, skin).name = 'sphere-cone-TPS'
    mesh(body, lathe([[radius, rimY], [radius, lipY], [1.65, lipY],
      ...profile.slice(0, -1).reverse().map(([r, y]) => [r, y + .078])], 64), this.silver)
    const ring = lathe([[.31, -1.003], [.31, -.92], [.265, -.92], [.265, -1.02]], 48)
    mesh(body, ring, gold).name = 'thermal-ring'
    const rib = batch([new THREE.BoxGeometry(.032, .069, 1.36),
      new THREE.BoxGeometry(.067, .012, 1.36).translate(0, .037, 0)])
    for (let i = 0; i < 12; i++) {
      const sector = group(body, 'shield-rib-' + i)
      sector.rotation.y = i * tau / 12
      mesh(sector, rib, steel, 0, -.719, .94).rotation.x = -angle
      box(sector, gold, .115, .08, .13, 0, -.52, 1.54)
      cylinder(sector, dark, .03, .072, 0, -.507, 1.54, 8)
    }
    return skin
  }

  private buildShell() {
    const { backshell: shell, dark, gold, steel, silver } = this
    const skin = new THREE.MeshStandardMaterial(this.textures.backshell)
    const profile = [[1.696, rimY + .067], [1.676, -.32], [1.6, .12], [1.48, .66],
      [1.35, .98], [1.193, 1.35], [1.08, 1.48], [.63, 1.69], [.335, 1.746], [0, 1.746]]
    const wall = lathe(profile, 96), { uv, position } = wall.attributes
    for (let i = 0; i < uv.count; i++) uv.setY(i, (position.getY(i) - rimY - .067) / (1.746 - rimY - .067))
    // 在外罩切出三个开口，内衬在凹舱底部连续封闭。
    const indices = Array.from(wall.index!.array)
    wall.setIndex(indices.filter((_, i) => {
      const face = Math.floor(i / 6)
      const sector = Math.floor(face / (profile.length - 1)) % 32
      return face % (profile.length - 1) !== 3 || sector < 14 || sector >= 18
    }))
    mesh(shell, wall, skin).name = 'backshell-TPS'
    mesh(shell, lathe(profile.map(([r, h]) => [Math.max(0, r - .074), h - .018]).reverse(), 96), silver)
    mesh(shell, lathe([[1.618, lipY], [1.697, lipY], [1.697, rimY + .093]], 96), dark).name = 'backshell-rim'
    for (let i = 0; i < 3; i++) {
      const pod = group(shell, 'recessed-pod-' + i)
      pod.rotation.y = (i + .5) * tau / 3
      const pocket = group(pod, 'recess', 0, .82, 1.38)
      pocket.rotation.x = -.386
      box(pocket, dark, .411, .36, .073, 0, 0, -.018)
      for (const side of [-1, 1]) {
        box(pocket, steel, .022, .36, .071, side * .188, 0, .021)
        box(pocket, steel, .378, .019, .071, 0, side * .168, .021)
      }
      box(pod, silver, .25, .146, .092, 0, .82, 1.397)
    }
    for (const [r, y, h] of [[1.68, -.38, .034], [1.207, 1.317, .027], [.35, 1.738, .038]]) {
      mesh(shell, lathe([[r + .009, y], [r, y + h]], 96), steel)
    }
    mesh(shell, lathe([[.322, 1.747], [.298, 1.85], [.282, 1.93], [.22, 1.93], [.22, 1.76], [0, 1.76]]), dark)
    const lid = mesh(shell, lathe([[0, 0], [.296, 0], [.291, .046], [.206, .088], [0, .108]]), gold)
    lid.name = 'mortar-cap'
    const pivot = group(shell, 'trim-wing', 0, .045, 1.653)
    const face = this.heating(new THREE.MeshStandardMaterial(this.textures.backshell), true)
    const wing = new THREE.BoxGeometry(1, 1, .023, 20), plate = wing.attributes.position
    for (let i = 0; i < plate.count; i++) {
      const a = .552 * plate.getX(i), v = plate.getY(i) + .5
      const r = 1.653 - .134 * v + plate.getZ(i)
      plate.setXYZ(i, r * Math.sin(a), .628 * v, r * Math.cos(a) - 1.653)
    }
    wing.computeVertexNormals()
    mesh(pivot, wing, face).name = 'trim-TPS'
    const actuators = [-.312, .312].map(x => {
      box(shell, steel, .08, .083, .136, x, .044, 1.576)
      cylinder(shell, dark, .045, .148, x, .045, 1.65).rotation.z = Math.PI / 2
      const arm = box(pivot, steel, .041, .58, .049, x, .275, -.118)
      arm.rotation.x = -.21
      const anchor = cylinder(shell, steel, .033, .074, x, .19, 1.561)
      const hinge = cylinder(pivot, dark, .03, .093, x, .507, -.169)
      anchor.rotation.z = hinge.rotation.z = Math.PI / 2
      const rod = tube(shell, steel, .014)
      cylinder(rod, gold, .021, .54, 0, .27, 0)
      return { rod, anchor: anchor.position, hinge: hinge.position }
    })
    const updateChute = buildDgb(shell, this.textures, this.terrain)
    return (f: MarsRenderFrame, glow: number) => {
      face.emissiveIntensity = glow
      pivot.rotation.x = degToRad(spec.trimWingAngleDeg) * f.trimWingDeploy
      for (const { rod, anchor, hinge } of actuators) {
        link(rod, anchor, this.point.copy(hinge).applyQuaternion(pivot.quaternion).add(pivot.position))
      }
      const age = f.mortarCapEjected ? f.t - (f.chuteTimeS ?? f.phaseStartedAtS) : 0
      lid.visible = age < 4
      lid.position.set(2.9 * age, 1.93 + 7 * age, -1.8 * age)
      lid.rotation.set(2.4 * age, 0, 4.2 * age)
      updateChute(f)
    }
  }

  private buildPlatform() {
    const { lander, gold, silver, dark, steel, white } = this
    for (const [r, h, y, mat] of [[.97, .097, -.185, dark], [1.115, .58, .15, gold],
      [1.125, .043, .444, steel], [1.04, .105, .511, silver], [1.108, .056, .586, dark]] as const) {
      const layer = cylinder(lander, mat, r, h, 0, y, 0, 8)
      layer.rotation.y = Math.PI / 8
      // 圆柱默认把整条周长包进一个 UV 周期，会把箔面折痕横向拉成条带。
      const uv = layer.geometry.attributes.uv
      for (let i = 0; i < 18; i++) uv.setXY(i, uv.getX(i) * 7, uv.getY(i) * h)
    }
    // 两排轮轨之间的分瓣隔热毯、检修盖与紧固圈。最高点低于轮轨承载面。
    const blankets = batch([-1, 1].flatMap(side => [-1, 1].map(end =>
      new THREE.BoxGeometry(.77, .009, .55).translate(.399 * end, .619, side * .287))))
    mesh(lander, blankets, silver)
    cylinder(lander, dark, .354, .009, 0, .628, 0, 48)
    cylinder(lander, gold, .294, .012, 0, .634, 0, 48)
    mesh(lander, batch(Array.from({ length: 16 }, (_, i) =>
      new THREE.CylinderGeometry(.013, .016, .01, 6)
        .translate(.324 * Math.cos(i * tau / 16), .637, .324 * Math.sin(i * tau / 16)))), steel)
    const louvers = batch(Array.from({ length: 9 }, (_, i) =>
      new THREE.BoxGeometry(.36, .015, .068).rotateX(.39).translate(0, .042 * i, 0)))
    for (let i = 0; i < 4; i++) {
      const panel = group(lander, 'side-panel-' + i)
      panel.rotation.y = i * Math.PI / 2
      box(panel, dark, .34, .205, .185, 0, .015, 1.11)
      box(panel, silver, .325, .176, .18, 0, .015, 1.118)
      box(panel, steel, .758, .239, .028, 0, .275, 1.042)
      mesh(panel, new THREE.PlaneGeometry(.30, .20), this.flag, -.206, .275, 1.058)
      mesh(panel, new THREE.PlaneGeometry(.366, .122), this.badge, .16, .275, 1.058)
      const corner = group(lander, 'radiator-' + i)
      corner.rotation.y = (i + .5) * Math.PI / 2
      box(corner, dark, .39, .4, .026, .197, .159, 1.037)
      mesh(corner, louvers, white, .197, -.012, 1.058)
      box(corner, silver, .204, .251, .046, -.241, .093, 1.049)
      for (const x of [-.286, -.192]) {
        cylinder(corner, dark, .034, .052, x, .099, 1.089, 12).rotation.x = Math.PI / 2
      }
      const conduit = new THREE.CatmullRomCurve3([new THREE.Vector3(-.191, .099, 1.115),
        new THREE.Vector3(-.205, -.071, 1.117), new THREE.Vector3(-.313, -.115, 1.083),
        new THREE.Vector3(-.363, -.189, .921)])
      mesh(corner, new THREE.TubeGeometry(conduit, 16, .015, 8), dark)
    }
    const throat = new THREE.MeshStandardMaterial({ color: 0x34241f, roughness: .84, emissive: 0xff4810 })
    const niobium = new THREE.MeshStandardMaterial({ color: 0x7d675c, roughness: .44, metalness: .71 })
    const nozzle = mesh(lander, bell(NOZZLE_RADIUS, .45, 48), niobium, 0, NOZZLE_Y, 0)
    nozzle.name = 'TW1-7500N'
    mesh(nozzle, lathe([[0, .45], [.078, .45], [.08, .41], [.12, .246], [.127, .217]], 48), throat)
    cylinder(lander, steel, .124, .147, 0, -.301, 0)
    for (const [r, y] of [[.243, .009], [.226, .044], [.14, .25], [.11, .36]]) {
      mesh(nozzle, lathe([[r - .008, -.007], [r + .005, -.006], [r + .005, .006], [r - .008, .007]], 48), steel, 0, y, 0)
    }
    const radar = group(lander, 'phased-array', -.524, -.269, 0)
    box(radar, silver, .425, .101, .594, 0, 0, 0)
    box(radar, dark, .381, .013, .566, 0, -.054, 0)
    mesh(radar, batch(Array.from({ length: 96 }, (_, i) => new THREE.BoxGeometry(.037, .016, .036)
      .translate(.046 * (i % 8 - 3.5), -.064, .046 * (Math.floor(i / 8) - 5.5)))), steel)
    box(lander, white, .40, .079, .31, .546, -.269, .31)
    for (const [x, r] of [[LCAM_ORIGIN.x, .072], [.635, .059]]) {
      cylinder(lander, dark, r, .047, x, -.325, LCAM_ORIGIN.z)
      cylinder(lander, this.optical, .78 * r, .015, x, -.341, LCAM_ORIGIN.z)
    }

    const foot = lathe([[0, 0], [.123, 0], [.222, .021], [.267, .065], [.255, .081],
      [.208, .044], [.086, .022], [.068, .101], [0, .101]], 36)
    const ball = new THREE.SphereGeometry(.063, 16, 10)
    const legs = Array.from({ length: spec.legCount }, (_, i) => {
      const a = (i + .5) * tau / spec.legCount
      const radial = new THREE.Vector3(Math.cos(a), 0, -Math.sin(a))
      const pad = mesh(lander, foot, steel)
      pad.name = 'footpad-' + i
      const knuckle = mesh(lander, ball, gold)
      const rods = [0, -1, 1].map(side => {
        const rod = group(lander, (side ? 'brace-' + side : 'strut') + '-' + i)
        const r = side ? .033 : .065
        // 主铰座装在平台底环，主支柱从背罩下口伸出，避开尚未分离的裙边。
        const anchor = radial.clone().multiplyScalar(side ? .89 : .97)
        anchor.x -= .394 * radial.z * side
        anchor.z += .394 * radial.x * side
        anchor.y = side ? -.127 : -.185
        const clevis = mesh(lander, ball, dark)
        clevis.position.copy(anchor)
        cylinder(rod, side ? steel : gold, r, .63, 0, .315, 0)
        cylinder(rod, side ? dark : steel, r * .7, .39, 0, .805, 0)
        cylinder(rod, dark, r * 1.17, .042, 0, .613, 0)
        if (!side) {
          for (const u of [.076, .281, .578, .946]) {
            cylinder(rod, steel, r * 1.15, .018, 0, u, 0)
          }
          cylinder(rod, dark, r * 1.22, .052, 0, .964, 0)
        }
        return { rod, anchor }
      })
      return { pad, knuckle, radial, rods }
    })
    // 六节有铰销的桁架叠在箱体侧面，两侧末端分别取真实地形高度。
    const guides = batch([-.108, .108].flatMap(z => [
      new THREE.BoxGeometry(1, .087, .014).translate(.5, -.009, z),
      new THREE.BoxGeometry(1, .012, .025).translate(.5, .032, z),
    ]))
    const rungs = batch(Array.from({ length: 12 }, (_, i) => {
      const x = (i + .5) / 12
      return [new THREE.BoxGeometry(.048, .009, .2).translate(x, -.007, 0),
        ...[-1, 1].map(sign => new THREE.BoxGeometry(.012, .004, .2).translate(x + sign * .015, -.002, 0))]
    }).flat())
    const channel = new THREE.BoxGeometry(1, .011, .211).translate(.5, -.016, 0)
    const ramps = [-trackWidthM / 2, trackWidthM / 2].map(z => {
      const start = new THREE.Vector3(rampStartM, deckHeightM, z), end = new THREE.Vector3(rampEndM, 0, z)
      this.rails.push(end)
      box(lander, steel, 2 * rampStartM, .048, .215, 0, deckHeightM - .024, z)
      const locks = [-.69, .69].map(x => box(lander, gold, .116, .115, .048, x, .684, z + .113 * Math.sign(z)))
      const links = Array.from({ length: 6 }, (_, i) => {
        const section = group(lander, 'egress-' + z + '-' + i)
        const beams = mesh(section, guides, steel)
        beams.name = 'guide-flange'
        mesh(section, channel, dark)
        mesh(section, rungs, silver).name = 'anti-slip-rungs'
        cylinder(section, dark, .023, .263, 0, -.03, 0, 12).rotation.x = Math.PI / 2
        if (i !== 3 && i !== 5) return { section, beams }
        const strut = tube(lander, steel, .026)
        cylinder(strut, dark, .036, .54, 0, .27, 0)
        const pad = cylinder(lander, steel, .128, .035, 0, 0, 0, 12)
        pad.name = 'ramp-foot'
        return { section, beams, strut, pad }
      })
      return { start, end, locks, links }
    })
    return (f: MarsRenderFrame) => {
      throat.emissiveIntensity = 4.8 * f.throttle
      const { radiusM, heightM } = marsFootpadGeometry(f.legDeployRatio)
      for (const [i, { pad, knuckle, radial, rods }] of legs.entries()) {
        pad.position.copy(radial).multiplyScalar(radiusM)
        pad.position.y = -heightM + f.legStrokes[i]
        if (f.touchdown) {
          const world = this.point.copy(pad.position).applyQuaternion(lander.quaternion).add(lander.position)
          const n = enuToThreeVector3(this.terrain.normalAt(world.x, -world.z), this.axis).applyQuaternion(this.inverse)
          pad.quaternion.setFromUnitVectors(up, n)
        } else pad.quaternion.identity()
        knuckle.position.copy(pad.position).addScaledVector(up, .105)
        for (const { rod, anchor } of rods) link(rod, anchor, knuckle.position)
      }
      for (const { start, end, locks, links } of ramps) {
        const u = f.rover.rampDeploy
        if (u) {
          end.y = 0
          const vertical = this.axis.copy(up).applyQuaternion(lander.quaternion).y
          for (let i = 0; i < 3; i++) {
            const p = this.point.copy(end).applyQuaternion(lander.quaternion).add(lander.position)
            end.y += (this.terrain.heightAt(p.x, -p.z) - p.y) / vertical
          }
        } else end.y = -spec.legHeightM
        for (const lock of locks) lock.position.y = .684 - .11 * u
        const length = start.distanceTo(end) / links.length
        const pitch = Math.atan2(end.y - start.y, end.x - start.x) * smoothstep(u, .42, 1)
        const fold = 1.531 * (1 - smoothstep(u, 0, .84))
        const p = this.point.copy(start)
        for (const [i, { section, beams, strut, pad }] of links.entries()) {
          const a = pitch + (i % 2 ? fold : -fold)
          section.position.copy(p)
          section.rotation.z = a
          section.scale.x = length
          beams.scale.y = .25 + .75 * smoothstep(u, .1, .6)
          if (strut && pad) {
            const extend = smoothstep(u, .8, 1)
            strut.visible = pad.visible = extend > 0
            if (!extend) {
              strut.position.copy(p)
              strut.scale.y = 0
              pad.position.copy(p)
            } else {
              // 以铰销为上支点，伸缩支腿沿当地竖直线下放，足板与地形切平面平行。
              const pin = this.axis.copy(p).addScaledVector(up, -.03)
              const world = pad.position.copy(pin).applyQuaternion(lander.quaternion).add(lander.position)
              const x = world.x, y = -world.z
              world.y += extend * (this.terrain.heightAt(x, y) + .0175 - world.y)
              pad.position.sub(lander.position).applyQuaternion(this.inverse)
              link(strut, pin, pad.position)
              const normal = enuToThreeVector3(this.terrain.normalAt(x, y), this.axis).applyQuaternion(this.inverse)
              pad.quaternion.setFromUnitVectors(up, normal)
            }
          }
          p.x += length * Math.cos(a)
          p.y += length * Math.sin(a)
        }
      }
    }
  }

  private dish(parent: THREE.Group, r: number) {
    const dish = group(parent, 'high-gain-antenna')
    const profile = Array.from({ length: 16 }, (_, i) => {
      const v = i / 15
      return [r * v, .34 * r * v * v]
    })
    mesh(dish, lathe([...profile, ...profile.slice().reverse().map(([x, y]) => [x, y + .038 * r])], 48), this.white)
    cylinder(dish, this.dark, .093 * r, .21 * r, 0, .74 * r, 0)
    for (let i = 0; i < 3; i++) {
      const arm = tube(dish, this.steel, .015 * r), a = i * tau / 3
      link(arm, new THREE.Vector3(.87 * r * Math.cos(a), .284 * r, .87 * r * Math.sin(a)),
        new THREE.Vector3(0, .79 * r, 0))
    }
    return dish
  }

  private buildRover() {
    const { rover, lander, gold, silver, dark, steel, white } = this
    const chassis = group(rover, 'chassis')
    // 车体正向为 +X；相机、天线、雷达与四个翼铰均固定在车身上。
    const hull = new THREE.Shape()
    for (const [i, [x, z]] of [[-.76, -.34], [-.642, -.47], [.62, -.47], [.77, -.33],
      [.77, .33], [.62, .47], [-.642, .47], [-.76, .34]].entries()) {
      if (!i) hull.moveTo(x, z)
      else hull.lineTo(x, z)
    }
    hull.closePath()
    for (const [h, y, mat] of [[.211, .287, gold], [.038, .507, white]] as const) {
      mesh(chassis, new THREE.ExtrudeGeometry(hull, { depth: h, bevelSize: .013, bevelThickness: .009,
        bevelSegments: 2 }).rotateX(-Math.PI / 2), mat, 0, y)
    }
    mesh(chassis, new THREE.PlaneGeometry(.23, .153), this.flag, .787, .398, 0).rotation.y = Math.PI / 2
    for (const sign of [-1, 1]) {
      box(chassis, silver, .131, .151, .137, -.784, .412, sign * .281).name = 'subsurface-radar'
      cylinder(chassis, dark, .014, .537, -.86, .436, sign * .28).rotation.x = sign * .72
      cylinder(chassis, dark, .041, .085, .797, .422, sign * .213).rotation.z = Math.PI / 2
      box(chassis, white, 1.16, .089, .035, 0, .46, sign * .476)
    }
    // 每翼为独立裁切的蜂窝板及略内收的单面晶硅阵面，展开后后翼向车尾斜掠。
    const wings = [-1, 1].flatMap(sign => [false, true].map(rear => {
      const node = group(chassis, rear ? 'swept-wing-' + sign : 'lateral-wing-' + sign,
        rear ? -.515 : 0, rear ? .58 : .625 + sign * .018, sign * (rear ? 0 : .435))
      const outline = rear ? [[0, .141], [-.81, .19], [-.951, .287], [-.885, .621], [-.31, .776], [0, .45]]
        : [[-.45, 0], [-.51, .613], [-.357, .858], [.294, .858], [.463, .613], [.45, 0]]
      const plate = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -sign * z)))
      const base = new THREE.ExtrudeGeometry(plate, { depth: .023, bevelEnabled: false })
      mesh(node, base.rotateX(-Math.PI / 2), steel, 0, -.012, 0)
      const cells = new THREE.ShapeGeometry(plate)
      const { position, uv } = cells.attributes
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, (position.getX(i) + (rear ? .96 : .52)) * .951, Math.abs(position.getY(i)) * 1.16)
      }
      const array = mesh(node, cells.rotateX(-Math.PI / 2), this.solar, rear ? -.012 : 0, .012, sign * .013)
      array.scale.set(.97, 1, .955)
      array.name = 'photovoltaic-array'
      const pin = cylinder(node, dark, .025, .294, 0, 0, rear ? sign * .293 : 0)
      if (rear) pin.rotation.x = Math.PI / 2
      else pin.rotation.z = Math.PI / 2
      box(chassis, gold, .087, .095, .086, node.position.x, .569, sign * (rear ? .31 : .434))
      return { rear, sign, node }
    }))
    const mast = group(chassis, 'rover-mast', .55, .70)
    cylinder(chassis, silver, .073, .17, .55, .626, 0)
    cylinder(mast, white, .045, 1.018, 0, .509, 0)
    for (const y of [.057, .596, .938]) cylinder(mast, dark, .052, .038, 0, y, 0)
    const head = group(mast, 'binocular-head', 0, 1.03)
    box(head, white, .162, .174, .474, 0, 0, 0)
    box(head, silver, .064, .086, .167, -.095, 0, 0)
    for (const z of [-.164, .164]) {
      cylinder(head, dark, .055, .04, .098, 0, z).rotation.z = Math.PI / 2
      cylinder(head, this.optical, .04, .009, .12, 0, z).rotation.z = Math.PI / 2
    }
    this.mastCamera.position.set(.141, 0, 0)
    head.add(this.mastCamera)
    const antenna = group(chassis, 'dish-boom', -.699, .569, 0)
    cylinder(antenna, steel, .02, .236, 0, .118, 0)
    const reflector = this.dish(antenna, .132)
    reflector.position.y = .226

    const tread = batch(Array.from({ length: 22 }, (_, i) => new THREE.BoxGeometry(.009, .012, .151)
      .rotateY((i % 2 ? 1 : -1) * .11).translate(0, spec.rover.wheelRadiusM - .006, 0).rotateZ(i * tau / 22)))
    const spokes = batch(Array.from({ length: 9 }, (_, i) => new THREE.BoxGeometry(.014, .107, .029)
      .translate(0, .075, 0).rotateZ(i * tau / 9)))
    const wheelRim = lathe([[.093, -.08], [.139, -.08], [.141, .076], [.138, .08], [.118, .08],
      [.116, .049], [.085, -.039], [.093, -.08]], 36).rotateX(Math.PI / 2)
    const sides = [-1, 1].map(sign => {
      const wheels = [-.679, 0, .679].map(x => {
        const wheel = group(rover, 'cleated-wheel', x, spec.rover.wheelRadiusM, sign * trackWidthM / 2)
        mesh(wheel, tread, dark)
        mesh(wheel, wheelRim, steel).rotation.y = sign > 0 ? 0 : Math.PI
        mesh(wheel, spokes, dark, 0, 0, sign * .04)
        cylinder(wheel, steel, .053, .166, 0, 0, 0).rotation.x = Math.PI / 2
        cylinder(wheel, dark, .035, .043, 0, 0, sign * .08, 8).rotation.x = Math.PI / 2
        return wheel
      })
      const fulcrum = new THREE.Vector3(.144, .38, sign * .47)
      const pivot = new THREE.Vector3(-.34, 0, sign * .52)
      const axle = cylinder(rover, gold, .048, .104, 0, 0, 0)
      axle.rotation.x = Math.PI / 2
      const arms = [steel, steel, silver, silver].map(mat => tube(rover, mat, .026))
      return { wheels, fulcrum, pivot, axle, arms }
    })
    const relative = new THREE.Quaternion(), origin = new THREE.Vector3(), mount = new THREE.Vector3()
    const travel = new THREE.Vector3()
    return (frame: MarsRenderFrame) => {
      const r = frame.rover, wheelRadius = spec.rover.wheelRadiusM
      if (r.phase === 'STOWED') {
        rover.position.copy(lander.position).add(this.axis.copy(up).applyQuaternion(lander.quaternion).multiplyScalar(deckHeightM))
        rover.quaternion.copy(lander.quaternion)
      } else {
        enuToThreeVector3(r.positionEnu, rover.position)
        const q = r.attitudeEnu
        rover.quaternion.set(q.x, q.z, -q.y, q.w)
      }
      mast.rotation.z = Math.PI / 2 * (1 - smoothstep(r.unfold, 0, .31))
      const scan = r.phase === 'SELFIE_CAMERA' ? 1 - smoothstep(frame.t - r.phaseStartedAtS, 0, 1) : 1
      head.rotation.y = .245 * Math.sin(frame.t * .49) * smoothstep(r.unfold, .76, 1) * scan
      for (const { node, sign, rear } of wings) {
        if (rear) node.rotation.z = lerp(-Math.PI, .14, smoothstep(r.unfold, .59, .94))
        else node.rotation.x = sign * lerp(-Math.PI, .204, smoothstep(r.unfold, sign > 0 ? .23 : .36, sign > 0 ? .56 : .69))
      }
      antenna.rotation.z = Math.PI / 2 * (1 - smoothstep(r.unfold, .55, 1))
      reflector.rotation.z = -.56 * smoothstep(r.unfold, .55, 1)
      const free = r.phase === 'RAMP_ROLLOFF' || r.rolloff === 1 || r.phase === 'SURFACE_ROAM' || r.phase === 'SELFIE_CAMERA'
      origin.subVectors(rover.position, lander.position).applyQuaternion(this.inverse)
      relative.multiplyQuaternions(this.inverse, rover.quaternion)
      travel.copy(up).applyQuaternion(relative)
      this.axis.copy(up).applyQuaternion(rover.quaternion)
      // 各轮独立接触甲板、斜坡或地面。由实际轮轴高度反解车架在坡顶、坡脚过渡时的姿态。
      const turn = r.tracks.length ? r.yawRad - r.tracks[0].yawRad : 0
      let lift = 0, pitch = 0
      for (const { wheels } of sides) {
        for (const wheel of wheels) {
          const hub = wheel.position
          wheel.rotation.z = -r.wheelSpinRad - hub.z * turn / wheelRadius
          hub.y = wheelRadius
          if (!free) continue
          const local = mount.set(hub.x, 0, hub.z).applyQuaternion(relative).add(origin)
          const p = this.point.set(hub.x, 0, hub.z).applyQuaternion(rover.quaternion).add(rover.position)
          const end = this.rails[local.z < 0 ? 0 : 1]
          hub.y = (this.terrain.heightAt(p.x, -p.z) + wheelRadius - p.y) / this.axis.y
          if (local.x >= -rampStartM && local.x < rampEndM + .2 && Math.abs(local.z - end.z) < .18) {
            // 轮心沿悬架轴线移动，与平板或斜板的法向距离须恰为车轮半径。
            const { x: vx, y: vy } = travel
            const dx = local.x - rampStartM, dy = local.y - deckHeightM
            const deck = (wheelRadius - dy) / vy
            if (dx + vx * deck <= 0) hub.y = deck
            else {
              const slope = (end.y - deckHeightM) / (rampEndM - rampStartM), norm = Math.hypot(1, slope)
              const rail = (slope * dx - dy + wheelRadius * norm) / (vy - slope * vx)
              const contact = dx + vx * rail + wheelRadius * slope / norm
              if (contact < 0) {
                // 坡顶转角：轮缘绕铰销滚动，求半径为 r 的圆与悬架轴线的交点。
                const projection = dx * vx + dy * vy, lengthSq = vx * vx + vy * vy
                const offset = projection ** 2 - lengthSq * (dx * dx + dy * dy - wheelRadius ** 2)
                hub.y = (Math.sqrt(Math.max(0, offset)) - projection) / lengthSq
              } else if (contact <= rampEndM - rampStartM) hub.y = Math.max(hub.y, rail)
            }
          }
          lift += (hub.y - wheelRadius) / 6
        }
        pitch += Math.atan2(wheels[2].position.y - wheels[0].position.y, 1.358) / 2
      }
      chassis.position.y = lift
      chassis.rotation.z = pitch
      for (const { wheels, arms, axle, fulcrum, pivot } of sides) {
        const [rear, mid, front] = wheels.map(wheel => wheel.position)
        pivot.y = .15 + (rear.y + mid.y) * .5
        axle.position.copy(pivot)
        mount.copy(fulcrum).applyQuaternion(chassis.quaternion).add(chassis.position)
        link(arms[0], mount, front)
        link(arms[1], mount, pivot)
        link(arms[2], pivot, rear)
        link(arms[3], pivot, mid)
      }
    }
  }

  private async loadOrbiter(fallback: THREE.Group) {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
    const { scene } = await new GLTFLoader().loadAsync(import.meta.env.BASE_URL + 'models/tianwen1-orbiter.glb')
    const wings = scene.getObjectByName('TW1_Wings')
    if (this.disposed || !wings) {
      disposeMeshes(scene)
      return
    }
    // GLB 只带几何与基础材质，电池栅和金色隔热毯沿用火星域的纹理。
    scene.traverse(node => {
      if (!isMesh(node) || Array.isArray(node.material)) return
      const mat = node.material
      if (mat.name === 'TW1_MLI') node.material = this.gold
      if (mat.name === 'TW1_Solar') node.material = this.solar
    })
    applyShadowFlags(scene)
    wings.rotation.x = this.orbiterWings.rotation.x
    this.orbiterWings = wings
    this.orbiter.add(scene)
    fallback.visible = false
  }

  private buildOrbiter() {
    const { orbiter, dark, steel, gold, silver } = this
    // 仅两器分离剖面请求高精模型。首帧和离线加载失败时保留轻量装配。
    let requested = false
    const bus = group(orbiter, 'orbiter-bus')
    const uv = cylinder(bus, gold, 1.045, 1.53, 0, 0, 0, 6).geometry.attributes.uv
    for (let i = 0; i < 14; i++) uv.setXY(i, uv.getX(i) * 4, uv.getY(i))
    for (const y of [-.785, .785]) cylinder(bus, silver, 1.064, .071, 0, y, 0, 6)
    for (let i = 0; i < 6; i++) {
      const a = i * tau / 6
      cylinder(bus, steel, .024, 1.59, 1.04 * Math.sin(a), 0, 1.04 * Math.cos(a), 12)
    }
    this.orbiterWings = group(bus, 'orbiter-wings', 0, .03, 0)
    for (const sign of [-1, 1]) {
      const wing = group(this.orbiterWings, 'orbiter-wing-' + sign)
      wing.rotation.y = sign < 0 ? Math.PI : 0
      for (const z of [-.49, .49]) {
        link(tube(wing, steel, .035), new THREE.Vector3(.87, 0, z * .4), new THREE.Vector3(1.45, 0, z))
      }
      for (let i = 0; i < 3; i++) {
        const panel = group(wing, 'orbiter-array', 2.245 + 1.655 * i, 0, 0)
        box(panel, silver, 1.62, .047, 1.83, 0, 0, 0)
        mesh(panel, new THREE.PlaneGeometry(1.576, 1.784), this.solar, 0, .026, 0).rotation.x = -Math.PI / 2
        for (const z of [-.63, .63]) {
          box(panel, dark, .15, .086, .09, -.81, 0, z)
          box(panel, steel, 1.6, .024, .021, 0, -.035, z)
        }
      }
    }
    const dish = this.dish(bus, 1.056)
    dish.position.set(0, 0, 1.171)
    dish.rotation.x = 1.28
    cylinder(bus, steel, .124, .34, 0, 0, 1.051).rotation.x = Math.PI / 2
    box(bus, silver, .75, .94, .274, 0, -.024, -.928)
    mesh(bus, new THREE.PlaneGeometry(.51, .17), this.badge, 0, .102, -1.07).rotation.y = Math.PI
    mesh(bus, lathe([[.52, -.818], [.548, -1.219], [.493, -1.219], [.471, -.818]]), steel).name = 'separation-ring'
    for (let i = 0; i < 12; i++) {
      cylinder(bus, gold, .033, .301, .527 * Math.sin(i * tau / 12), -1, .527 * Math.cos(i * tau / 12))
    }
    mesh(bus, bell(.328, .621, 40), dark, 0, 1.44, 0).rotation.x = Math.PI
    cylinder(bus, steel, .145, .12, 0, .853, 0)
    const plume = createSpacecraftPlume(this.noise)
    plume.rotation.x = Math.PI
    plume.position.y = 1.44
    orbiter.add(plume)
    plume.name = 'avoidance-plume'
    const { thrustN, ignitionS, cutoffS } = spec.orbiter
    return (f: MarsRenderFrame) => {
      const o = f.orbiter
      orbiter.visible = !!o
      if (!o) return
      if (!requested && typeof document !== 'undefined') {
        requested = true
        void this.loadOrbiter(bus).catch(error => console.warn('环绕器使用内置模型', error))
      }
      placeOrbiter(orbiter, f)
      // 两种模型共用翼根 X 轴，取太阳方向在转动平面上的投影。
      const sun = this.axis.copy(MARS_SUN).applyQuaternion(this.release.copy(orbiter.quaternion).conjugate())
      this.orbiterWings.rotation.x = Math.atan2(sun.z, sun.y)
      updateSpacecraftPlume(plume, { t: f.t, throttle: o.thrustN / thrustN, radius: .328, length: 7,
        ignitionS, cutoffS })
    }
  }

  update(frame: MarsRenderFrame) {
    const { lander, heatshield, backshell, thermal, shield } = this
    const { attitudeEnu: q, heatshieldDebris: plate, backshellDebris: shell, t } = frame
    enuToThreeVector3(frame.positionEnu, lander.position)
    lander.quaternion.set(q.x, q.z, -q.y, q.w)
    this.inverse.copy(lander.quaternion).conjugate()
    for (const [part, attached, debris] of [[heatshield, frame.heatshieldAttached, plate],
      [backshell, frame.backshellAttached, shell]] as const) {
      part.visible = attached || !!debris
      if (attached) {
        part.position.copy(lander.position)
        part.quaternion.copy(lander.quaternion)
      } else if (debris) {
        const age = t - debris.releasedAtS
        const landed = debris.impactEnu
        enuToThreeVector3(landed ?? debris.positionEnu, part.position)
        if (landed) {
          part.quaternion.identity()
          if (part === heatshield) {
            const normal = enuToThreeVector3(this.terrain.normalAt(landed.x, landed.y), this.axis)
            part.quaternion.setFromUnitVectors(up, normal)
            part.position.addScaledVector(normal, -SHIELD_TIP_Y)
          } else part.position.y -= lipY
        } else {
          // 分离后的摆动和翻滚始终相对解锁姿态，回拨时也不再跟随平台。
          const q = debris.releaseAttitudeEnu
          if (part === heatshield) {
            // 先沿分离方向退出止口，气动力矩再逐渐带起翻滚。
            const spin = age * smoothstep(age, 0, 1.2)
            part.rotation.set(spin * .81, spin * .31, .53 * Math.sin(spin * 1.23))
          } else part.rotation.set(.037 * Math.sin(age * 1.6), .037 * age * .31, .037 * .53 * Math.sin(age * 1.23))
          part.quaternion.multiplyQuaternions(this.release.set(q.x, q.z, -q.y, q.w), part.quaternion)
        }
      }
    }
    const flux = frame.heatshieldAttached ? frame.heatFluxWpm2 : 0
    const glow = 4.92 * flux / (flux + 410000)
    enuToThreeVector3(frame.airflowDirectionEnu, thermal.uAirDir.value)
    thermal.uChar.value = frame.charProgress
    thermal.uTemperature.value = smoothstep(frame.wallTempK, 780, 2280)
    shield.normalScale.setScalar(.67 + .68 * frame.charProgress)
    shield.emissiveIntensity = glow
    this.updateShell(frame, glow)
    this.updatePlatform(frame)
    this.updateRover(frame)
    this.updateOrbiter(frame)
    const { selfieCameraEnu } = frame.rover
    this.selfieCamera.visible = frame.rover.phase === 'SELFIE_CAMERA' && !!selfieCameraEnu
    if (selfieCameraEnu) {
      enuToThreeVector3(selfieCameraEnu, this.selfieCamera.position)
      this.selfieCamera.lookAt(this.point.lerpVectors(this.rover.position, lander.position, .5))
    }
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    disposeMeshes(this.group)
    this.noise.dispose()
    this.textures.dispose()
    this.group.clear()
    this.group.removeFromParent()
  }
}
