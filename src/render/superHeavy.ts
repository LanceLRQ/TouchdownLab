/**
 * 超重助推器模型（docs/13 §6.3），顶上挂飞船作为上面级。尺寸取 docs/13 §3.2 的
 * V3 参数（2026-10 查阅），外形细节为渲染层视觉估计。
 *
 * 本地坐标：原点 = 尾裙底面（`derived.enuPosition` 对应的"箭底"），+Y 箭头。坐在
 * 发射台上时这个面贴着台面，33 台发动机的喷管伸进台面内孔；捕获时它在捕获面上。
 *
 * 33 台发动机分三环：中心 3 台、中环 10 台可摆（共 13 台），外环 20 台固定。排气
 * 挂点索引 0~2 中心、3~12 中环、13~32 外环——点火台数 3 / 13 / 33 正好取前 n 个。
 *
 * 3 片 V3 栅格舵常驻展开，采用非对称 T 形布局。两只捕获硬点集成在 ±X 舵根下方，
 * 第三片位于 −Z，捕获时背向塔架。
 */

import * as THREE from 'three'
import type { ActuatorState, DerivedState, EngineCount, Phase, VehicleState } from '@/types'
import { BOOSTER_CATCH_PIN_HEIGHT } from '@/core/constants'
import { RAPTOR_RINGS as ENGINE_RINGS } from '@/vehicle/superHeavy'
import { vehicleSpec } from '@/vehicle/spec'
import { attitudeToThreeQuaternion, enuFrameToThreeQuaternion, enuToThreeVector3 } from './adapters'
import {
  annularCollarGeometry, axialFairingGeometry, catchHardpointGeometry, detailedNozzleGeometry,
  gridFinGeometry, gridFinHingeY, heatShieldGeometry, tankDomeGeometry,
} from './rocketGeometry'
import { beamGeometry, mergeAll } from './structureGeometry'
import { createParticleBillboards } from './particles'
import { LENGTH_VACUUM_BOOST, PlumeSystem, type PlumeShield } from './plume'
import { SHIP_LENGTH, StarshipBody, STARSHIP_PLUME, stainlessMaterial } from './starshipBody'
import { engineMetalMaterial } from './textures'
import type { PlumeProfile, VehicleModel } from './vehicleModel'

export const BOOSTER_LENGTH = 72.3 // [docs/13 §3.2]
export const BOOSTER_RADIUS = 4.5 // [docs/13 §3.2] 直径 9 m
const AFT_SKIRT_TOP = 4.2
/** 一体式热分离桁架的轴向高度，单位 m。 */
const HOT_STAGE_RING_HEIGHT = 3.6
const RING_BAYS = 16
const PUFFS_PER_WINDOW = 14
const PUFF_INTERVAL = 0.02 // s，首片贴在窗口，其余 13 片按仿真时钟轮换
const VENT_WINDOWS = Array.from({ length: RING_BAYS * 2 }, (_, i) => {
  const upper = i % 2 === 0
  const angle = (Math.floor(i / 2) + (upper ? 0.3 : 0.7)) * 2 * Math.PI / RING_BAYS
  return { x: Math.cos(angle), z: -Math.sin(angle), y: upper ? 0.45 : -0.45 }
})
const DOME_BASE_Y = BOOSTER_LENGTH - HOT_STAGE_RING_HEIGHT + 0.18
const DOME_HEIGHT = 1.75
const DOME_TOP_Y = DOME_BASE_Y + DOME_HEIGHT
const TRUSS_RADIUS = BOOSTER_RADIUS - 0.18
// 斜撑跨过圆周的一段弦，向内再留方梁半对角线。不能用上环梁内径代替窗口净空。
const TRUSS_INSIDE = TRUSS_RADIUS * Math.cos(Math.PI / RING_BAYS) - 0.32 * Math.SQRT1_2
const TRUSS_OUTSIDE = TRUSS_RADIUS + 0.34 * Math.SQRT1_2 + 0.01 // 含 1 cm 遮挡余量
// 中心线及两圈错开的采样线。xy 为喷口截面坐标，z 为相对轴线的扩散斜率。
const JET_RAYS = Array.from({ length: 13 }, (_, i) => {
  const angle = i * Math.PI / 3 + (i > 6 ? Math.PI / 6 : 0)
  const r = i === 0 ? 0 : i <= 6 ? 0.45 : 0.9
  return new THREE.Vector3(r * Math.cos(angle), r * Math.sin(angle), 0.075)
})
export { BOOSTER_CATCH_PIN_HEIGHT }
/** V3 栅格舵的渲染尺寸与方位，铰链在集成桁架下方。 */
const GRIDFIN_MOUNT_Y = 67.45
const GRIDFIN_SPAN = 5.2
const GRIDFIN_CHORD = 4.6
const GRIDFIN_DEPTH = 0.62
const GRIDFIN_PIVOT_OFFSET = 0.18
// 径向传动轴跨过凸耳，活动叉耳从半径 5.366 m 起，避开 5.30 m 的承力垫外缘。
const GRIDFIN_SHAFT_LENGTH = 0.86

const EXIT_RADIUS = 0.6
const NOZZLE_HEIGHT = 1.8
const NOZZLE_MOUNT_Y = 1.05

/**
 * 上面级（飞船）挂在箭顶的阶段，与 physics/rigidbody.ts 的上面级附着阶段一致：热分离段
 * 飞船已经点火、但还压在箭顶（docs/13 §7.3）。
 */
const UPPER_STAGE_ATTACHED: ReadonlySet<Phase> = new Set<Phase>([
  'PRELAUNCH',
  'LIFTOFF',
  'PITCH_KICK',
  'GRAVITY_TURN',
  'MECO',
  'HOT_STAGING',
])
/** 分离后飞船的示意性加速度 (m/s²)：6 台满推力对约 1,700 t 上面级，扣掉重力分量 */
const UPPER_STAGE_ACCELERATION = 8

export const SUPER_HEAVY_PLUME: PlumeProfile = {
  propellant: 'METHANE',
  clustered: true,
  exitRadii: Array.from({ length: 33 }, () => EXIT_RADIUS),
  minLength: 8,
  maxLength: 60,
  firingIndices: vehicleSpec('SUPER_HEAVY').firingNozzles,
  perEngineIntensity: (count: EngineCount) => (count >= 33 ? 0.32 : count >= 13 ? 0.5 : count >= 3 ? 0.85 : 1),
}

interface EngineRig {
  gimbalPivot?: THREE.Object3D
  exhaustExit: THREE.Object3D
}

interface GridfinRig {
  deflectPivot: THREE.Object3D
}

export class SuperHeavyModel implements VehicleModel {
  readonly object = new THREE.Group()
  readonly plumeProfile = SUPER_HEAVY_PLUME

  private readonly stage = new THREE.Group()
  // 堆叠构型的喷口收至尾裙底面，避免横向分离时扫过上环梁。
  private readonly upper = new StarshipBody(0)
  /** 上面级自己的尾焰：热分离时飞船点火，由本模型驱动，不经外层 PlumeSystem */
  private readonly upperPlume: PlumeSystem
  private readonly shield: PlumeShield = {
    envelope: new THREE.Vector4(TRUSS_OUTSIDE, DOME_TOP_Y, BOOSTER_LENGTH, TRUSS_INSIDE),
    rotation: new THREE.Matrix3(),
    jets: this.upper.engines.map(() => ({ origin: new THREE.Vector3(), open: 0, power: 0 })),
    open: 0,
    transmission: 0,
  }
  private readonly inverseStage = new THREE.Quaternion()
  private readonly relativeRotation = new THREE.Matrix4()
  private readonly rayStart = new THREE.Vector3()
  private readonly rayDirection = new THREE.Vector3()
  private readonly gridfin = new THREE.MeshStandardMaterial({ color: 0x42474c, metalness: 0.74, roughness: 0.56 })
  private readonly dome = new THREE.MeshStandardMaterial({ color: 0x3b4046, metalness: 0.72, roughness: 0.64 })
  private readonly ringSteel = new THREE.MeshStandardMaterial({ color: 0x8d8e8e, metalness: 0.78, roughness: 0.43 })
  private readonly vents = createParticleBillboards(VENT_WINDOWS.length * PUFFS_PER_WINDOW)
  private readonly ventFlux = new Float32Array(VENT_WINDOWS.length)
  private readonly ventLayers = Array.from({ length: PUFFS_PER_WINDOW }, () => ({
    birth: -Infinity, origin: new THREE.Vector3(), velocity: new THREE.Vector3(), rotation: new THREE.Quaternion(),
    flux: new Float32Array(VENT_WINDOWS.length), power: 0, opening: 0,
  }))
  private readonly ventCenter = new THREE.Vector3()
  private readonly ventRotation = new THREE.Quaternion()
  private readonly puffPosition = new THREE.Vector3()
  private lastVentTime = Infinity
  private readonly upperActuator: ActuatorState = {
    throttleActual: 1,
    enginesFiring: 6,
    gimbalPitch: 0,
    gimbalYaw: 0,
    gridfinActual: [0, 0, 0, 0],
    rcsTorque: { x: 0, y: 0, z: 0 },
    rcsFiring: false,
    legDeployRatio: 0,
    gridfinDeployRatio: 0,
  }
  private readonly upperActuatorOff: ActuatorState = { ...this.upperActuator, throttleActual: 0, enginesFiring: 0 }
  private readonly ownedGeometries: THREE.BufferGeometry[] = []
  private readonly materials: THREE.Material[] = []
  private readonly textures: THREE.Texture[] = []
  private readonly engines: EngineRig[] = []
  private readonly fixedNozzles: THREE.InstancedMesh
  private readonly gridfins: GridfinRig[] = []
  private readonly rcsMounts: THREE.Object3D[] = []

  private upperSeparated = false
  /** 自上次 reset 以来是否已更新过——首帧就已在分离后阶段时，视为早已分离 */
  private updatedSinceReset = false
  private upperSeparationTime = 0
  private readonly upperSeparationPosition = new THREE.Vector3()
  private readonly upperSeparationQuaternion = new THREE.Quaternion()
  private readonly upperDriftVelocity = new THREE.Vector3()
  private readonly upperNose = new THREE.Vector3()
  private readonly boosterAxis = new THREE.Vector3()
  private readonly stageOffset = new THREE.Vector3()
  private readonly bodyPositionScratch = new THREE.Vector3()

  constructor() {
    this.fixedNozzles = this.build()
    this.object.add(this.stage)
    this.object.add(this.upper.group)
    this.upper.setFlapAngles([0.18, 0.18, 0.22, 0.22])
    this.upperPlume = new PlumeSystem({
      plumeProfile: { ...STARSHIP_PLUME, clustered: true },
      getEngineExhaustMounts: () => this.upper.engines.map((e) => e.exhaustExit),
    }, this.shield)
  }

  private add(geometry: THREE.BufferGeometry, material: THREE.Material, name: string, parent: THREE.Object3D = this.stage): THREE.Mesh {
    this.ownedGeometries.push(geometry)
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = name
    parent.add(mesh)
    return mesh
  }

  private build(): THREE.InstancedMesh {
    const { gridfin, dome, ringSteel } = this
    const steel = stainlessMaterial(36)
    const skirt = new THREE.MeshStandardMaterial({ color: 0x8e9196, metalness: 0.85, roughness: 0.42 })
    const aftShield = new THREE.MeshStandardMaterial({ color: 0x1d1e21, roughness: 0.9 })
    const pinSteel = new THREE.MeshStandardMaterial({ color: 0x8a8e93, metalness: 0.85, roughness: 0.35 })
    const nozzleMetal = engineMetalMaterial('raptor')
    this.materials.push(steel.material, skirt, ringSteel, dome, aftShield, gridfin, pinSteel, nozzleMetal)
    this.textures.push(...steel.textures)
    if (nozzleMetal.map) this.textures.push(nozzleMetal.map)

    const ringBottom = BOOSTER_LENGTH - HOT_STAGE_RING_HEIGHT
    const cylinder = (y0: number, y1: number, radius = BOOSTER_RADIUS): THREE.BufferGeometry => {
      const g = new THREE.CylinderGeometry(radius, radius, y1 - y0, 64, 1, true)
      g.translate(0, (y0 + y1) / 2, 0)
      return g
    }
    this.add(cylinder(AFT_SKIRT_TOP, ringBottom), steel.material, 'booster-body')
    this.add(cylinder(0, AFT_SKIRT_TOP, BOOSTER_RADIUS + 0.02), skirt, 'booster-aft-skirt')
    const domeGeometry = tankDomeGeometry(BOOSTER_RADIUS - 0.05, DOME_HEIGHT, 64)
    domeGeometry.translate(0, DOME_BASE_Y, 0)
    this.add(domeGeometry, dome, 'booster-forward-dome')

    // 宽环梁与 16 组立柱、斜撑围成排气窗。
    const beamHeight = 0.48
    const trussRadius = TRUSS_RADIUS
    const ringParts = [
      annularCollarGeometry(BOOSTER_RADIUS - 0.43, BOOSTER_RADIUS + 0.05, ringBottom, ringBottom + beamHeight, 64),
      // 上环梁内缘对齐桁架中心线，给半径延伸至 4.25 m 的真空喷口留出净空。
      annularCollarGeometry(trussRadius, BOOSTER_RADIUS + 0.05, BOOSTER_LENGTH - beamHeight, BOOSTER_LENGTH, 64),
    ]
    const ringNode = (i: number, y: number): THREE.Vector3 => {
      const angle = i * Math.PI * 2 / RING_BAYS
      return new THREE.Vector3(trussRadius * Math.cos(angle), y, -trussRadius * Math.sin(angle))
    }
    for (let i = 0; i < RING_BAYS; i++) {
      const low = ringNode(i, ringBottom + beamHeight / 2)
      const high = BOOSTER_LENGTH - beamHeight / 2
      ringParts.push(beamGeometry(low, ringNode(i, high), 0.34), beamGeometry(low, ringNode(i + 1, high), 0.32))
    }
    this.add(mergeAll(ringParts), ringSteel, 'hot-stage-ring')

    const { mesh, spin, noise } = this.vents
    mesh.name = 'hot-stage-vents'
    mesh.visible = false
    mesh.position.y = BOOSTER_LENGTH - HOT_STAGE_RING_HEIGHT / 2
    mesh.material.blending = THREE.AdditiveBlending
    mesh.geometry.instanceCount = spin.count
    for (let i = 0; i < spin.count; i++) spin.setXY(i, i * 2.4, i * 0.37)
    this.stage.add(mesh)
    this.ownedGeometries.push(mesh.geometry)
    this.materials.push(mesh.material)
    this.textures.push(noise)

    const chines = [60, 240].map(deg => axialFairingGeometry({
      angle: THREE.MathUtils.degToRad(deg), y0: 1.2, y1: 22.5, width: 1.55, taperLength: 4.2,
      radiusAt: y => y < AFT_SKIRT_TOP ? BOOSTER_RADIUS + 0.02 : BOOSTER_RADIUS,
      riseAt: () => 0.50,
    }))
    this.add(mergeAll(chines), steel.material, 'booster-chines')

    const raceways = [45, 130].map(deg => axialFairingGeometry({
      angle: THREE.MathUtils.degToRad(deg), y0: AFT_SKIRT_TOP, y1: ringBottom - 0.5, width: 0.45, taperLength: 3,
      radiusAt: () => BOOSTER_RADIUS, riseAt: () => 0.155,
    }))
    this.add(mergeAll(raceways), skirt, 'booster-raceways')

    // ---- 尾部：开孔底板 + 33 台喷管 ----
    const positions: Array<[number, number]> = []
    for (const ring of ENGINE_RINGS) {
      for (let k = 0; k < ring.count; k++) {
        const angle = ring.phase + (k / ring.count) * Math.PI * 2
        positions.push([ring.radius * Math.cos(angle), -ring.radius * Math.sin(angle)])
      }
    }
    this.add(heatShieldGeometry(BOOSTER_RADIUS, positions, positions.map((_, i) => i < 13 ? 0.45 : 0.51)).translate(0, 0.7, 0),
      aftShield, 'booster-aft-shield')
    const nozzle = detailedNozzleGeometry({ height: NOZZLE_HEIGHT, throatRadius: 0.22, exitRadius: EXIT_RADIUS, radialSegments: 24 }, 'raptor')
    this.ownedGeometries.push(nozzle)
    const outerRing = ENGINE_RINGS[2]
    const fixedNozzles = new THREE.InstancedMesh(nozzle, nozzleMetal, outerRing.count)
    fixedNozzles.name = 'booster-nozzle'
    const translation = new THREE.Matrix4()
    let index = 0
    for (const ring of ENGINE_RINGS) {
      for (let k = 0; k < ring.count; k++) {
        const [x, z] = positions[index++]!
        const mount = new THREE.Group()
        mount.position.set(x, NOZZLE_MOUNT_Y, z)
        if (ring.gimbaled) {
          const mesh = new THREE.Mesh(nozzle, nozzleMetal)
          mesh.name = 'booster-nozzle'
          mount.add(mesh)
        } else {
          fixedNozzles.setMatrixAt(k, translation.makeTranslation(x, NOZZLE_MOUNT_Y, z))
        }
        const exhaustExit = new THREE.Object3D()
        exhaustExit.position.y = -NOZZLE_HEIGHT
        mount.add(exhaustExit)
        this.stage.add(mount)
        this.engines.push(ring.gimbaled ? { gimbalPivot: mount, exhaustExit } : { exhaustExit })
      }
    }
    fixedNozzles.instanceMatrix.needsUpdate = true
    fixedNozzles.computeBoundingSphere()
    this.stage.add(fixedNozzles)

    // ---- 栅格翼（不折叠，常驻展开态）----
    const finGeometry = gridFinGeometry({
      profile: 'superHeavy',
      span: GRIDFIN_SPAN - GRIDFIN_SHAFT_LENGTH,
      chord: GRIDFIN_CHORD,
      depth: GRIDFIN_DEPTH,
      frameWidth: 0.17,
      plateThickness: 0.035,
      cellPitch: 0.54,
    })
    this.ownedGeometries.push(finGeometry)
    const housings: THREE.BufferGeometry[] = []
    for (const azimuth of vehicleSpec('SUPER_HEAVY').gridFin.azimuths!) {
      // 模型本地 +X = BODY −Y，+Z = BODY +Z。
      const angle = azimuth - Math.PI
      const mountPivot = new THREE.Object3D()
      const radius = BOOSTER_RADIUS + GRIDFIN_PIVOT_OFFSET
      mountPivot.position.set(radius * Math.cos(angle), GRIDFIN_MOUNT_Y, -radius * Math.sin(angle))
      mountPivot.rotation.y = angle
      this.stage.add(mountPivot)
      const deployPivot = new THREE.Object3D()
      deployPivot.rotation.z = -Math.PI / 2
      mountPivot.add(deployPivot)
      const deflectPivot = new THREE.Object3D()
      deployPivot.add(deflectPivot)
      const fin = new THREE.Mesh(finGeometry, [gridfin, pinSteel])
      fin.position.y = GRIDFIN_SHAFT_LENGTH - gridFinHingeY(GRIDFIN_DEPTH)
      fin.name = 'booster-grid-fin'
      deflectPivot.add(fin)
      this.gridfins.push({ deflectPivot })
      housings.push(
        axialFairingGeometry({
          angle, y0: GRIDFIN_MOUNT_Y - 0.67, y1: GRIDFIN_MOUNT_Y + 0.68,
          width: 1.48, taperLength: 0.36, radiusAt: () => BOOSTER_RADIUS, riseAt: () => 0.26,
        }),
        new THREE.CylinderGeometry(0.20, 0.20, 1.48, 24).rotateX(Math.PI / 2)
          .translate(radius, GRIDFIN_MOUNT_Y, 0).rotateY(angle),
        new THREE.CylinderGeometry(0.085, 0.085, GRIDFIN_SHAFT_LENGTH, 16).rotateZ(Math.PI / 2)
          .translate(radius + GRIDFIN_SHAFT_LENGTH / 2, GRIDFIN_MOUNT_Y, 0).rotateY(angle),
      )
    }
    this.add(mergeAll(housings), pinSteel, 'booster-gridfin-housings')

    // ---- 捕获凸耳与栅格翼下方的承重底座 ----
    const hardpointHeight = GRIDFIN_MOUNT_Y - BOOSTER_CATCH_PIN_HEIGHT
    const pins = catchHardpointGeometry(BOOSTER_RADIUS, BOOSTER_RADIUS, hardpointHeight)
    this.add(pins, pinSteel, 'booster-catch-pins').position.y = BOOSTER_CATCH_PIN_HEIGHT

    // ---- RCS：热分离环下方，方位与栅格翼错开 ----
    for (const deg of [30, 150, 270, 0]) {
      const angle = ((deg + 15) * Math.PI) / 180
      const mount = new THREE.Object3D()
      mount.position.set(BOOSTER_RADIUS * Math.cos(angle), ringBottom - 2, -BOOSTER_RADIUS * Math.sin(angle))
      mount.rotation.y = angle
      this.stage.add(mount)
      this.rcsMounts.push(mount)
    }
    return fixedNozzles
  }

  update(state: VehicleState, derived: DerivedState, actuator: ActuatorState, _dt: number): void {
    enuToThreeVector3(derived.enuPosition, this.stage.position)
    const frame = derived.localEnuFrame ?? derived.targetEnuFrame
    if (frame) {
      enuFrameToThreeQuaternion(frame, this.stage.quaternion)
    } else {
      this.stage.quaternion.copy(attitudeToThreeQuaternion(derived.pitch, derived.yaw, derived.roll))
    }
    for (const engine of this.engines) {
      if (!engine.gimbalPivot) continue
      engine.gimbalPivot.rotation.x = actuator.gimbalPitch
      engine.gimbalPivot.rotation.z = actuator.gimbalYaw
    }
    this.gridfins.forEach((fin, i) => {
      fin.deflectPivot.rotation.y = actuator.gridfinActual[i] ?? 0
    })
    this.updateUpperStage(state.phase, state.t, derived)
  }

  /**
   * 飞船分离前刚性挂在箭顶；分离后点火加速远离。契约里没有上面级自己的状态，
   * 分离后的运动是渲染层的示意：分离瞬间速度 + 沿机头方向的恒定加速度。
   */
  private updateUpperStage(phase: Phase, t: number, derived: DerivedState): void {
    if (phase !== 'HOT_STAGING' && phase !== 'FLIP' && this.vents.mesh.visible) this.clearVents()
    const attached = UPPER_STAGE_ATTACHED.has(phase)
    // 渲染器在飞行中途才创建（或中途切换任务）时，第一帧就已过了分离点：飞船早已
    // 飞远，不能在此刻才从箭顶"分离"出来
    const firstUpdate = !this.updatedSinceReset
    this.updatedSinceReset = true
    if (!attached && firstUpdate) {
      this.upperSeparated = true
      this.upper.group.visible = false
      this.upperPlume.update(derived, this.upperActuatorOff, t)
      return
    }
    if (attached && this.upperSeparated) {
      // 回拨越过分离点时恢复附着状态，再由当前阶段决定是否点火。
      this.upperSeparated = false
      this.upper.group.visible = true
      this.upperPlume.reset()
    }
    if (!this.upper.group.visible) return
    // 快进后可能回拨到首次绘制分离之前，不能沿旧锚点倒推飞船位置。
    if (!attached && (!this.upperSeparated || t < this.upperSeparationTime)) {
      this.upperSeparated = true
      this.upperSeparationTime = t
      this.upperSeparationQuaternion.copy(this.stage.quaternion)
      this.upperSeparationPosition.set(0, BOOSTER_LENGTH, 0).applyQuaternion(this.stage.quaternion).add(this.stage.position)
      this.upperDriftVelocity.copy(enuToThreeVector3(derived.enuVelocity))
    }
    if (!this.upperSeparated) {
      this.upper.group.position.set(0, BOOSTER_LENGTH, 0).applyQuaternion(this.stage.quaternion).add(this.stage.position)
      this.upper.group.quaternion.copy(this.stage.quaternion)
      // 热分离：飞船在箭体相连时点火，尾焰从级间格栅环喷出
      const actuator = phase === 'HOT_STAGING' ? this.upperActuator : this.upperActuatorOff
      if (phase === 'HOT_STAGING') this.updateShield(0)
      this.upperPlume.update(derived, actuator, t, false, BOOSTER_LENGTH - DOME_TOP_Y)
      if (phase === 'HOT_STAGING') this.updateVents(t, derived)
      return
    }
    const elapsed = t - this.upperSeparationTime
    this.upperNose.set(0, 1, 0).applyQuaternion(this.upperSeparationQuaternion)
    this.upper.group.position
      .copy(this.upperSeparationPosition)
      .addScaledVector(this.upperDriftVelocity, elapsed)
      .addScaledVector(this.upperNose, 0.5 * UPPER_STAGE_ACCELERATION * elapsed * elapsed)
    this.upper.group.quaternion.copy(this.upperSeparationQuaternion)
    // 沿飞船轴投影助推器实体包络，翻转时也为靠近喷口的一侧留出半径余量。
    const axis = this.boosterAxis.set(0, 1, 0).applyQuaternion(this.stage.quaternion)
    const offset = this.stageOffset.subVectors(this.upper.group.position, this.stage.position)
    const cos = axis.dot(this.upperNose)
    const extent = DOME_TOP_Y * Math.max(0, cos) + BOOSTER_RADIUS * Math.sqrt(Math.max(0, 1 - cos * cos))
    const axial = offset.dot(this.upperNose) - extent

    const gap = offset.addScaledVector(axis, -BOOSTER_LENGTH).length()
    this.updateShield(gap)
    this.upperPlume.update(derived, this.upperActuator, t, false, Math.max(0, axial))
    if (phase === 'FLIP') this.updateVents(t, derived)
  }

  /** 在助推器局部坐标裁切射线到箭体的高度区间，检查整段（包括翻转中的箭尾）。
   * 采样控制每束焰长和排气分配，实际发光区域由片元逐方向遮挡。 */
  private updateShield(gap: number): void {
    const { rotation, jets, envelope } = this.shield
    const inverse = this.inverseStage.copy(this.stage.quaternion).invert()
    const offset = this.stageOffset.subVectors(this.upper.group.position, this.stage.position).applyQuaternion(inverse)
    rotation.setFromMatrix4(this.relativeRotation.makeRotationFromQuaternion(inverse.multiply(this.upper.group.quaternion)))
    const range = STARSHIP_PLUME.maxLength * LENGTH_VACUUM_BOOST
    let total = 0
    for (let i = 0; i < jets.length; i++) {
      const jet = jets[i]!
      const mount = this.upper.engines[i]!.exhaustExit
      jet.origin.copy(mount.parent!.position).add(mount.position).applyMatrix3(rotation).add(offset)
      if (gap === 0 || gap > BOOSTER_LENGTH + range + 10) {
        jet.open = gap === 0 ? 0 : 1
        total += jet.open
        continue
      }
      const radius = STARSHIP_PLUME.exitRadii[i]!
      let free = 0
      for (const ray of JET_RAYS) {
        const p = this.rayStart.set(ray.x * radius, 0, ray.y * radius).applyMatrix3(rotation).add(jet.origin)
        const d = this.rayDirection.set(ray.x * ray.z, -1, ray.y * ray.z).applyMatrix3(rotation)
        const dy = Math.abs(d.y) < 1e-8 ? 1e-8 : d.y
        const a = -p.y / dy, b = (BOOSTER_LENGTH - p.y) / dy
        const start = Math.max(0, Math.min(a, b))
        const end = Math.min(range, Math.max(a, b))
        if (start > end) {
          free++
          continue
        }
        const nearest = THREE.MathUtils.clamp(-(p.x * d.x + p.z * d.z) / Math.max(1e-8, d.x ** 2 + d.z ** 2), start, end)
        const distance = Math.hypot(p.x + d.x * nearest, p.z + d.z * nearest)
        free += THREE.MathUtils.smoothstep(distance, envelope.x, envelope.x + 0.8)
      }
      jet.open = free / JET_RAYS.length
      total += jet.open
    }
    // 仍同轴时，拉开的缝隙也允许外焰展开，侧喷与外焰共用一组权重。
    this.shield.transmission = total / jets.length
    this.shield.open = 1 - (1 - this.shield.transmission) * (1 - THREE.MathUtils.smoothstep(gap, 0, 12))
  }

  private clearVents(): void {
    this.lastVentTime = Infinity
    this.vents.mesh.visible = false
    this.ringSteel.emissive.setScalar(0)
    this.dome.emissive.setScalar(0)
    this.gridfin.emissive.setScalar(0)
  }

  /** 用受阻喷束在穹顶上的投影分配排气量，近侧的三角窗更亮。 */
  private updateVents(t: number, derived: DerivedState): void {
    const { mesh, positionSize, colorAlpha } = this.vents
    const power = this.upperPlume.emissionLevel
    const { open, rotation, jets } = this.shield
    const strength = power * (1 - open)
    if (!strength && !mesh.visible) return
    const glow = strength * (1 + 0.8 * Math.sin(Math.PI * power))
    this.ringSteel.emissive.setRGB(0.43, 0.105, 0.022).multiplyScalar(glow)
    this.dome.emissive.copy(this.ringSteel.emissive).multiplyScalar(1.6)
    this.gridfin.emissive.copy(this.ringSteel.emissive).multiplyScalar(0.11)

    const e = rotation.elements
    this.ventFlux.fill(0.22)
    for (const { origin, open: free, power: jetPower } of jets) {
      if (jetPower === 0 || free === 1) continue
      const run = Math.max(0, origin.y - DOME_TOP_Y) / Math.max(0.15, e[4])
      const hx = origin.x - run * e[3], hz = origin.z - run * e[5]
      const radius = Math.max(0.1, Math.hypot(hx, hz))
      for (let i = 0; i < VENT_WINDOWS.length; i++) {
        const { x, z } = VENT_WINDOWS[i]!
        const alignment = Math.max(0, (hx * x + hz * z) / radius)
        this.ventFlux[i]! += 0.68 * jetPower * (1 - free) * alignment ** 4
      }
    }

    // 每个时间片记录一次喷出时的姿态、平动速度与亮度。将惯性位置变回当前局部坐标，
    // 避免翻转时拖着离开窗口的气团旋转。回拨时按当前状态重建，暂停不推进。
    const inverse = this.inverseStage.copy(this.stage.quaternion).invert()
    const count = PUFFS_PER_WINDOW - 1
    const tick = Math.floor(t / PUFF_INTERVAL)
    mesh.visible = false
    for (let j = 0; j < PUFFS_PER_WINDOW; j++) {
      const layer = this.ventLayers[j]!
      const birth = j === 0 ? t : (tick - (tick + j - 1) % count) * PUFF_INTERVAL
      const age = t - birth
      if (j === 0 || layer.birth !== birth || t < this.lastVentTime) {
        layer.birth = birth
        layer.rotation.copy(this.stage.quaternion)
        enuToThreeVector3(derived.enuVelocity, layer.velocity)
        layer.origin.copy(this.stage.position).addScaledVector(layer.velocity, -age)
        layer.opening = open
        layer.power = power
        for (let i = 0; i < VENT_WINDOWS.length; i++) layer.flux[i] = glow * this.ventFlux[i]!
      }
      const center = this.ventCenter.copy(layer.origin).addScaledVector(layer.velocity, age).sub(this.stage.position).applyQuaternion(inverse)
      const orient = this.ventRotation.copy(inverse).multiply(layer.rotation)
      const s = age / (count * PUFF_INTERVAL)
      for (let i = 0; i < VENT_WINDOWS.length; i++) {
        const k = i * PUFFS_PER_WINDOW + j
        const flux = layer.flux[i]!
        if (flux === 0) {
          colorAlpha.setW(k, 0)
          continue
        }
        mesh.visible = true
        const { x, y, z } = VENT_WINDOWS[i]!
        const wave = Math.sin(birth * 21 + i * 3.7)
        const travel = s * layer.power * (12 + 3 * Math.sin(birth * 9 + i * 2.4) + 2 * wave)
        const radius = BOOSTER_RADIUS - 0.3 + travel
        const bend = Math.max(0, travel - 0.55) * (0.27 * wave - 0.18 * s - 0.65 * layer.opening)
        const p = this.puffPosition.set(x * radius, mesh.position.y + y + bend, z * radius)
          .applyQuaternion(orient).add(center).sub(mesh.position)
        positionSize.setXYZW(k, p.x, p.y, p.z, 0.82 + travel * (0.61 + 0.16 * wave))
        colorAlpha.setXYZW(k, 3 - 2.2 * s, 1.25 - s, 0.45 - 0.28 * s, flux * (1 - s) ** 2 * 0.235)
      }
    }
    this.lastVentTime = t
    positionSize.needsUpdate = true
    colorAlpha.needsUpdate = true
  }

  reset(): void {
    this.upperSeparated = false
    this.updatedSinceReset = false
    this.upper.group.visible = true
    this.upperPlume.reset()
    this.clearVents()
    for (const fin of this.gridfins) fin.deflectPivot.rotation.y = 0
  }

  dispose(): void {
    this.fixedNozzles.dispose()
    for (const geometry of this.ownedGeometries) geometry.dispose()
    for (const material of this.materials) material.dispose()
    for (const texture of this.textures) texture.dispose()
    this.upper.dispose()
    this.upperPlume.dispose()
  }

  getEngineExhaustMounts(): THREE.Object3D[] {
    return this.engines.map((e) => e.exhaustExit)
  }

  getRcsMounts(): THREE.Object3D[] {
    return this.rcsMounts
  }

  get chaseSpanM(): number | undefined {
    return this.upperSeparated ? undefined : BOOSTER_LENGTH + SHIP_LENGTH
  }

  getBodyPosition(): THREE.Vector3 {
    return this.bodyPositionScratch.set(0, BOOSTER_LENGTH / 2, 0).applyQuaternion(this.stage.quaternion).add(this.stage.position)
  }

  getBasePosition(): THREE.Vector3 {
    return this.stage.position
  }

  getBodyQuaternion(): THREE.Quaternion {
    return this.stage.quaternion
  }

  /** 箭顶外侧回望箭尾，与猎鹰 9 号同一取意：横向 14 m、箭顶之上 18 m */
  getOnboardCameraOffset(): THREE.Vector3 {
    return new THREE.Vector3(14, BOOSTER_LENGTH / 2 + 18, 0)
  }

  getOnboardCameraAim(): THREE.Vector3 {
    return new THREE.Vector3(0, 0, 0)
  }
}
