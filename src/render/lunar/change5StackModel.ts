import * as THREE from 'three'
import { ASCENDER_PODS, CHANGE5_SPEC as spec } from '@/core/lunar/lunarVehicles'
import type { LunarRenderFrame } from '@/core/lunar/types'
import { DEG } from '@/core/math'
import { enuToThreeVector3 } from '../adapters'
import { applyShadowFlags } from '../shadowRig'
import { bellShape, buildLandingGear, CHANGE4_GLB_NODES, CHANGE4_RCS_NOZZLES, cylinder, disposeModel, updateLegs } from './change4Model'
import { flagTexture, foilNormals, solarCells } from './change4Textures'

const { smoothstep, lerp } = THREE.MathUtils

/** 几何与喷焰共用唇缘坐标。 */
export const ASCENDER_PORTS = ASCENDER_PODS.flatMap((ports, pod) => ports.map(({ arm, exhaust, duty }, i) => {
  const direction = enuToThreeVector3(exhaust)
  return {
    name: 'CE5_ASCENT_RCS_' + pod + '_' + i, direction, duty,
    position: enuToThreeVector3(arm).multiplyScalar(.94).setY(.5).addScaledVector(direction, .148 + .055 * .75),
    rotation: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), direction),
  }
}))

/** Y-up, metres from the stack COM. The articulated hardware stays on the landing stage. */
export class Change5StackModel {
  readonly object = new THREE.Group()
  readonly landerGroup = new THREE.Group()
  readonly ascenderGroup = new THREE.Group()
  private readonly legs: ReturnType<typeof buildLandingGear>
  private readonly drill = new THREE.Group()
  private readonly chips = new THREE.Group()
  private readonly turret = new THREE.Group()
  private readonly shoulder = new THREE.Group()
  private readonly elbow = new THREE.Group()
  private readonly wrist = new THREE.Group()
  private readonly mast = new THREE.Group()
  private readonly extension = new THREE.Group()
  private readonly flag = new THREE.Group()
  private readonly camera = new THREE.Object3D()
  private readonly pose = { position: new THREE.Vector3(), direction: new THREE.Vector3(), up: new THREE.Vector3() }
  private readonly nozzle = {
    position: new THREE.Vector3(0, spec.footpadZ + spec.nozzleClearanceM, 0), rotation: new THREE.Quaternion(),
  }

  constructor() {
    const lander = this.landerGroup, ascender = this.ascenderGroup
    this.object.name = 'change5-stack'
    lander.name = 'CE5_LANDER'
    ascender.name = 'CE5_ASCENDER'
    this.object.add(lander, ascender)
    const gold = new THREE.MeshStandardMaterial({
      color: 0xe2ac4a, metalness: .62, roughness: .38, normalMap: foilNormals(), normalScale: new THREE.Vector2(.62, .62),
    })
    const silver = new THREE.MeshStandardMaterial({ color: 0xe4e1d5, roughness: .36, metalness: .47 })
    const graphite = new THREE.MeshStandardMaterial({ color: 0x373a43, roughness: .5, metalness: .44 })
    const copper = new THREE.MeshStandardMaterial({ color: 0xca8834, roughness: .5, metalness: .54 })
    const solar = new THREE.MeshStandardMaterial({ color: 0x96bcff, map: solarCells(), roughness: .35, metalness: .26 })
    const cube = new THREE.BoxGeometry()
    function box(parent: THREE.Object3D, mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) {
      const mesh = new THREE.Mesh(cube, mat)
      mesh.scale.set(w, h, d)
      mesh.position.set(x, y, z)
      parent.add(mesh)
      return mesh
    }

    box(lander, gold, spec.bodySizeM.x, .99, spec.bodySizeM.y, 0, .19, 0).name = 'CE5_BUS'
    for (const y of [-.32, .71]) box(lander, silver, 2.43, .052, 2.43, 0, y, 0)
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        cylinder(lander, gold, .21, .21, .91, side * .84, .19, end * 1.13)
        for (const y of [-.13, .51]) cylinder(lander, copper, .216, .216, .042, side * .84, y, end * 1.13)
        cylinder(lander, silver, .068, .10, .68, side * .55, 1.04, end * .54)
      }
      box(lander, graphite, .38, .36, .08, side * .45, .13, -1.22)
      box(lander, silver, .32, .22, .09, side * .45, .16, -1.23)
      box(lander, gold, .53, .18, 1.24, side * .87, -.42, 0)
    }
    const main = new THREE.Mesh(bellShape(spec.nozzleRadiusM, .31), graphite)
    main.position.copy(this.nozzle.position)
    main.name = 'CE5_MAIN_NOZZLE'
    lander.add(main)
    const rcs = new THREE.CylinderGeometry(.023, .054, .11, 8)
    for (const mount of CHANGE4_RCS_NOZZLES) {
      const jet = new THREE.Mesh(rcs, graphite)
      jet.position.copy(mount.position)
      jet.quaternion.copy(mount.rotation)
      if (mount.ratedN === 10) jet.scale.setScalar(.58)
      jet.translateY(.055 * jet.scale.y)
      lander.add(jet)
    }
    this.legs = buildLandingGear(lander, spec, copper, silver, graphite)
    cylinder(lander, silver, .035, .51, .32, 0, .90, 0, 32).name = 'CE5_DEFLECTOR'
    this.camera.position.set(.84, -.56, -.72)
    this.camera.name = 'CE5_LCAM'
    box(lander, graphite, .17, .16, .18, .84, -.47, -.72)
    lander.add(this.camera)

    // The octagonal bus, engine, arrays and three optical targets share the ascender origin.
    ascender.position.y = spec.ascenderOffsetM
    const engine = new THREE.Mesh(bellShape(.177, .24), graphite)
    engine.name = 'CE5_ASCENT_NOZZLE'
    engine.position.y = -.23
    ascender.add(engine)
    cylinder(ascender, gold, .88, .88, .82, 0, .41, 0, 8).rotation.y = Math.PI / 8
    for (const y of [0, .22, .82]) cylinder(ascender, silver, .90, .90, .055, 0, y, 0, 8).rotation.y = Math.PI / 8
    cylinder(ascender, graphite, .27, .3, .09, 0, .89, 0).name = 'CE5_SAMPLE_HATCH'
    cylinder(ascender, silver, .19, .19, .06, 0, .94, 0)
    for (let i = 0; i < 3; i++) {
      const angle = i * 2 * Math.PI / 3
      const x = .63 * Math.sin(angle), z = .63 * Math.cos(angle)
      cylinder(ascender, silver, .038, .052, .35, x, 1.02, z).name = 'CE5_DOCK_ROD_' + i
      cylinder(ascender, graphite, .091, .091, .04, x, 1.2, z)
      cylinder(ascender, silver, .05, .05, .015, x, 1.227, z)
    }
    for (let i = 0; i < 4; i++) {
      const pod = new THREE.Group()
      pod.rotation.y = Math.PI * (.25 + i / 2)
      ascender.add(pod)
      box(pod, silver, .25, .22, .2, 0, .5, .89)
    }
    for (const port of ASCENDER_PORTS) {
      const nozzle = new THREE.Mesh(rcs, graphite)
      nozzle.name = port.name
      nozzle.position.copy(port.position)
      nozzle.quaternion.copy(port.rotation)
      nozzle.scale.setScalar(.75)
      nozzle.translateY(.055 * nozzle.scale.y)
      ascender.add(nozzle)
    }
    for (const side of [-1, 1]) {
      box(ascender, silver, .56, .095, .14, side * 1.04, .44, 0)
      const wing = new THREE.Group()
      wing.name = side < 0 ? 'CE5_SOLAR_PORT' : 'CE5_SOLAR_STARBOARD'
      wing.position.set(side * 1.28, .44, 0)
      wing.rotation.x = .56
      ascender.add(wing)
      box(wing, silver, 2.12, .055, 1.16, side * 1.06, 0, 0)
      for (let i = 0; i < 2; i++) {
        box(wing, solar, 1.01, .062, 1.10, side * (.53 + i * 1.06), 0, 0)
      }
    }

    // Telescoping drill feed and ejecta, all driven by the same sampled depth.
    box(lander, graphite, .22, 1.54, .27, -1.27, .32, -.38)
    for (const z of [-.54, -.22]) cylinder(lander, silver, .03, .03, 1.64, -1.4, .30, z)
    cylinder(lander, gold, .18, .16, .47, -1.4, .69, -.38)
    this.drill.name = 'CE5_DRILL'
    this.drill.position.set(-1.4, .47, -.38)
    lander.add(this.drill, this.chips)
    cylinder(this.drill, silver, .067, .05, 1, 0, -.50, 0)
    box(this.drill, graphite, .023, .95, .019, .052, -.48, 0)
    cylinder(this.drill, graphite, .068, .022, .065, 0, -.99, 0)
    const chip = new THREE.OctahedronGeometry(.018)
    for (let i = 0; i < 20; i++) this.chips.add(new THREE.Mesh(chip, silver))

    // Four revolute joints, two 1.75 m links and a 20 cm scoop.
    this.turret.name = 'CE5_ARM'
    this.turret.position.set(0, .32, -1.36)
    lander.add(this.turret)
    this.turret.add(this.shoulder)
    this.shoulder.add(this.elbow)
    this.elbow.add(this.wrist)
    this.wrist.name = 'CE5_SCOOP'
    this.elbow.position.x = this.wrist.position.x = 1.75
    for (const joint of [this.shoulder, this.elbow, this.wrist]) {
      cylinder(joint, graphite, .115, .115, .19, 0, 0, 0).rotation.x = Math.PI / 2
      cylinder(joint, copper, .083, .083, .21, 0, 0, 0).rotation.x = Math.PI / 2
      if (joint === this.wrist) continue
      box(joint, silver, 1.66, .102, .105, .875, 0, 0)
      box(joint, gold, .74, .13, .14, .55, 0, 0)
    }
    box(this.wrist, silver, .26, .04, .27, .05, -.18, 0)
    box(this.wrist, graphite, .05, .16, .27, -.06, -.1, 0)
    for (const side of [-1, 1]) box(this.wrist, copper, .20, .11, .02, .05, -.12, side * .13)

    const bracket = new THREE.Group()
    bracket.position.set(-1.23, .54, 1.19)
    bracket.rotation.y = -2.36
    lander.add(bracket)
    bracket.add(this.mast)
    this.mast.add(this.extension)
    this.extension.position.y = 1.6
    for (const rod of [this.mast, this.extension]) {
      cylinder(rod, silver, .023, .031, 1.6, 0, .8, 0)
      cylinder(rod, graphite, .071, .071, .11, 0, 0, 0).rotation.x = Math.PI / 2
    }
    this.extension.add(this.flag)
    this.flag.name = 'CE5_FLAG'
    this.flag.position.y = 1.59
    const fabric = new THREE.MeshStandardMaterial({ map: flagTexture(444), roughness: .89, side: THREE.DoubleSide })
    const cloth = new THREE.Mesh(new THREE.PlaneGeometry(2, .9), fabric)
    cloth.position.set(1, -.45, 0)
    this.flag.add(cloth)
    box(this.flag, silver, 2, .025, .024, 1, .02, 0)
    applyShadowFlags(this.object)
    this.animate(undefined)
  }

  private animate(sample: LunarRenderFrame['sampling'], ascending = false) {
    const depth = sample?.drillDepthM ?? 0
    this.drill.scale.y = .91 + .73 * smoothstep(depth, 0, .2) + depth
    this.drill.rotation.y = 44 * depth
    this.chips.visible = sample?.stage === 'DRILL' && depth > .2
    if (this.chips.visible) this.chips.children.forEach((grain, i) => {
      const t = (depth * 3 + i * .618) % 1
      grain.position.set(-1.4 + .37 * t * Math.cos(i * 2.4), -1.16 + .61 * t * (1 - t), -.38 + .37 * t * Math.sin(i * 2.4))
    })

    const p = sample?.armProgress ?? 0
    const reach = smoothstep(p, 0, .28), dig = smoothstep(p, .28, .38)
    const lift = smoothstep(p, .38, .64), deliver = smoothstep(p, .64, .93)
    this.turret.rotation.y = DEG * (90 + 12 * reach - 12 * lift)
    this.shoulder.rotation.z = DEG * (78 - 69 * reach + 27 * lift + 41 * deliver)
    this.elbow.rotation.z = DEG * (-156 + 84 * reach + 72 * lift + 88 * deliver)
    this.wrist.rotation.z = DEG * (78 - 15 * reach - 48 * dig - 51 * lift - 88 * deliver + 74 * smoothstep(p, .93, 1))

    const f = ascending ? 1 : sample?.flagProgress ?? 0
    this.mast.rotation.z = lerp(-2.68, -.63, smoothstep(f, 0, .58))
    this.extension.rotation.z = -this.mast.rotation.z + .42 * (1 - smoothstep(f, 0, .69))
    this.flag.visible = f > .38
    this.flag.scale.x = Math.max(.001, smoothstep(f, .38, 1))
  }

  update(frame: Pick<LunarRenderFrame, 'position' | 'attitude' | 'legCompression' | 'sampling' | 'ascent' | 'rendezvous'>) {
    const { position, attitude, ascent } = frame
    const { object, landerGroup, ascenderGroup } = this
    landerGroup.visible = !frame.rendezvous
    if (frame.rendezvous) {
      object.position.set(position.x, position.z, -position.y)
      object.quaternion.set(attitude.x, attitude.z, -attitude.y, attitude.w)
      ascenderGroup.position.setScalar(0)
      ascenderGroup.quaternion.identity()
      return
    }
    if (ascent) {
      // The scene applies -anchor once to the common, unrotated root.
      object.position.setScalar(0)
      object.quaternion.identity()
      const { padPosition: p, padAttitude: q } = ascent
      landerGroup.position.set(p.x, p.z, -p.y)
      landerGroup.quaternion.set(q.x, q.z, -q.y, q.w)
      ascenderGroup.position.set(position.x, position.z, -position.y)
      ascenderGroup.quaternion.set(attitude.x, attitude.z, -attitude.y, attitude.w)
    } else {
      object.position.set(position.x, position.z, -position.y)
      object.quaternion.set(attitude.x, attitude.z, -attitude.y, attitude.w)
      landerGroup.position.setScalar(0)
      landerGroup.quaternion.identity()
      ascenderGroup.position.set(0, spec.ascenderOffsetM, 0)
      ascenderGroup.quaternion.identity()
    }
    updateLegs(this.legs, frame.legCompression, ascent ? undefined : spec.legStrokeM)
    this.animate(frame.sampling, !!ascent)
  }

  getLandingCameraPose() {
    this.camera.getWorldPosition(this.pose.position)
    this.pose.direction.set(0, -1, 0).applyQuaternion(this.object.quaternion)
    this.pose.up.set(0, 0, -1).applyQuaternion(this.object.quaternion)
    return this.pose
  }

  getAssetNozzlePose(name: string) {
    return name === CHANGE4_GLB_NODES.mainNozzle ? this.nozzle : undefined
  }

  dispose() {
    disposeModel(this.object)
    this.landerGroup.clear()
    this.ascenderGroup.clear()
    this.object.clear()
  }
}
