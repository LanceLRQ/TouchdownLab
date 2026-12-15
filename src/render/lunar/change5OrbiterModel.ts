import * as THREE from 'three'
import type { LunarRendezvous } from '@/core/lunar/types'
import { CHANGE5_SPEC } from '@/core/lunar/lunarVehicles'
import { applyShadowFlags } from '../shadowRig'
import { bellShape, cylinder, disposeModel } from './change4Model'
import { foilNormals, solarCells } from './change4Textures'

const { smoothstep } = THREE.MathUtils
const spec = CHANGE5_SPEC.rendezvous

/** Metres, Y up. Both docking frames use the ascender origin at hard dock. */
export class Change5OrbiterModel {
  readonly object = new THREE.Group()
  readonly bus = new THREE.Group()
  private readonly arms: THREE.Group[] = []
  private readonly doors: THREE.Mesh[] = []
  private readonly canister = new THREE.Group()
  private readonly pusher = new THREE.Group()

  constructor() {
    this.object.name = 'CE5_ORBITER'
    this.object.add(this.bus)
    const foil = new THREE.MeshStandardMaterial({ color: 0xe5e8e9, metalness: .36, roughness: .42,
      normalMap: foilNormals(), normalScale: new THREE.Vector2(.32, .32) })
    const steel = new THREE.MeshStandardMaterial({ color: 0xc9d6e3, metalness: .58, roughness: .32 })
    const dark = new THREE.MeshStandardMaterial({ color: 0x303743, metalness: .34, roughness: .55 })
    const gold = new THREE.MeshStandardMaterial({ color: 0xe8a13d, metalness: .49, roughness: .32 })
    const cells = new THREE.MeshStandardMaterial({ color: 0x89adfc, map: solarCells(), metalness: .24, roughness: .4 })
    const cube = new THREE.BoxGeometry()
    function box(parent: THREE.Object3D, material: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) {
      const part = new THREE.Mesh(cube, material)
      part.position.set(x, y, z)
      part.scale.set(w, h, d)
      parent.add(part)
      return part
    }

    const bus = this.bus
    cylinder(bus, foil, 1.07, 1.07, 1.42, 0, 3.48, 0, 32)
    cylinder(bus, steel, 1.07, .74, .46, 0, 2.54, 0, 32)
    cylinder(bus, dark, .78, 1.07, .38, 0, 4.38, 0, 32)
    for (const y of [2.8, 3.07, 4.17]) cylinder(bus, gold, 1.085, 1.085, .053, 0, y, 0, 32)
    const engine = new THREE.Mesh(bellShape(.37, .47), dark)
    engine.position.y = 5.04
    engine.rotation.x = Math.PI
    bus.add(engine)
    for (let i = 0; i < 12; i++) {
      const rail = box(bus, steel, .042, 1.3, .046, 0, 3.48, 0)
      rail.rotation.y = i * Math.PI / 6
      rail.translateZ(1.072)
    }
    for (const side of [-1, 1]) {
      cylinder(bus, gold, .09, .09, 1.2, side * 1.57, 3.54, 0).rotation.z = Math.PI / 2
      const wing = new THREE.Group()
      wing.position.set(side * 2, 3.54, 0)
      wing.rotation.x = .86
      bus.add(wing)
      for (let j = 0; j < 4; j++) {
        const x = side * (.81 + 1.65 * j)
        box(wing, steel, 1.62, .056, 2.12, x, 0, 0)
        box(wing, cells, 1.55, .063, 2.04, x, 0, 0)
        box(wing, dark, .10, .085, .86, side * j * 1.65, 0, 0)
      }
    }

    const returner = new THREE.Group()
    returner.name = 'CE5_RETURNER'
    bus.add(returner)
    // Annular heat shield and open neck leave a clear 32 cm transfer bore.
    const shell = new THREE.LatheGeometry([[.16, 1.48], [.40, 1.48], [.48, 1.53], [.76, 2.11], [.8, 2.24],
      [.76, 2.31], [.16, 2.31], [.16, 1.48]].map(p => new THREE.Vector2(...p)), 32)
    returner.add(new THREE.Mesh(shell, foil))
    cylinder(returner, dark, .77, .82, .13, 0, 2.28, 0, 32)
    cylinder(returner, gold, .8, .78, .045, 0, 2.15, 0, 32)
    for (const side of [-1, 1]) this.doors.push(box(returner, dark, .16, .025, .34, side * .08, 1.463, 0))

    for (let i = 0; i < 3; i++) {
      const claw = new THREE.Group()
      claw.name = 'CE5_CLAW_' + i
      claw.rotation.y = i * 2 * Math.PI / 3
      claw.position.y = 1.02
      claw.translateZ(.63)
      this.object.add(claw)
      box(claw, dark, .65, .10, .16, 0, .42, 0)
      box(claw, gold, .21, .82, .13, 0, .86, .13).rotation.x = .14
      for (const side of [-1, 1]) {
        const arm = new THREE.Group()
        arm.name = side < 0 ? 'LEFT' : 'RIGHT'
        arm.position.set(.27 * side, .4, 0)
        claw.add(arm)
        this.arms.push(arm)
        box(arm, steel, .07, .45, .082, 0, -.22, 0)
        box(arm, gold, .055, .098, .10, 0, -.434, 0)
        const pad = box(arm, dark, .045, .087, .075, -.030 * side, -.427, 0)
        pad.rotation.z = side * .418
        box(arm, dark, .049, .21, .105, .09 * side, -.17, 0).rotation.z = side * .8
        cylinder(arm, gold, .06, .06, .195, 0, 0, 0, 12).rotation.x = Math.PI / 2
        cylinder(arm, steel, .032, .032, .20, 0, 0, 0, 8).rotation.x = Math.PI / 2
      }
    }
    this.canister.name = 'CE5_TRANSFER_CANISTER'
    this.pusher.name = 'CE5_TRANSFER_PUSHER'
    this.object.add(this.canister, this.pusher)
    cylinder(this.canister, gold, .137, .137, .207, 0, 0, 0)
    for (const y of [-.087, .087]) cylinder(this.canister, steel, .142, .142, .027, 0, y, 0)
    cylinder(this.pusher, steel, .044, .044, 1, 0, .5, 0)
    this.pusher.position.y = .972
    applyShadowFlags(this.object)
  }

  update(frame: LunarRendezvous) {
    const { orbiterPosition: p, orbiterAttitude: q, transferMm } = frame
    this.object.position.set(p.x, p.z, -p.y)
    this.object.quaternion.set(q.x, q.z, -q.y, q.w)
    const t = frame.clawProgress * (spec.clawCaptureS + spec.clawAlignS + spec.clawLockS)
    const close = smoothstep(t, 0, 1), align = smoothstep(t, 1, 11), lock = smoothstep(t, 11, 21)
    this.arms.forEach((arm, i) => {
      const side = i % 2 ? 1 : -1
      arm.rotation.z = -side * (.37 * close + .032 * align + .016 * lock)
      arm.position.y = .38 + .02 * align
    })
    this.doors.forEach((door, i) => { door.position.x = (i ? 1 : -1) * (.08 + .17 * lock) })
    this.canister.visible = this.pusher.visible = frame.docked
    this.canister.position.y = 1.1 + transferMm / 1000
    this.pusher.scale.y = this.canister.position.y - 1.076
  }

  dispose() {
    disposeModel(this.object)
    this.arms.length = this.doors.length = 0
    this.bus.clear()
    this.object.clear()
  }
}
