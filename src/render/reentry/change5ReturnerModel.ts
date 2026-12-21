import * as THREE from 'three'
import { CHANGE5_RETURNER_CHUTES, CHANGE5_RETURNER_SPEC as spec } from '@/core/reentry/change5Returner'
import type { SkipReentryRenderFrame } from '@/core/reentry/types'
import { enuToThreeVector3 } from '../adapters'
import { createParachuteCluster } from '../capsuleChute'
import { disposeModel } from '../lunar/change4Model'
import { foilNormals } from '../lunar/change4Textures'
import { createParticleBillboards } from '../particles'
import { HEAT_RADIATION_GLSL, REENTRY_IONIZATION_START, reentryAppearance } from '../reentryPlasma'
import { applyShadowFlags } from '../shadowRig'
import { paintedMetalTextures, returnerShieldTextures, stainlessSteelTextures } from '../textures'
import { createReturnerPlasma } from './returnerPlasma'

const { smoothstep } = THREE.MathUtils
const radius = spec.diameterM / 2, half = spec.heightM / 2
const [drogue, main] = CHANGE5_RETURNER_CHUTES.stages
const fabric = { canopyCount: 1, primaryColor: 0xe02118, secondaryColor: 0xfffaf0 }
const up = new THREE.Vector3(0, 1, 0)
const puffsPerJet = 10

function lathe(profile: number[][], segments = 40) {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments)
}

// 中央圆片和六块扇区共用平面 UV，接缝不在球冠极点挤成一团。
function heatShield() {
  const geometry = lathe(Array.from({ length: 7 }, (_, i) => {
    const r = radius * i / 6
    return [r, spec.noseRadiusM - Math.sqrt(spec.noseRadiusM ** 2 - r * r) - half]
  }))
  const { position, uv, normal } = geometry.attributes
  for (let i = 0; i < position.count; i++) {
    // 球冠法线直接取自曲率中心，消除旋转体极点和边缘的折痕。
    normal.setXYZ(i, position.getX(i) / spec.noseRadiusM, (position.getY(i) + half) / spec.noseRadiusM - 1,
      position.getZ(i) / spec.noseRadiusM)
    uv.setXY(i, .5 + position.getX(i) / spec.diameterM, .5 + position.getZ(i) / spec.diameterM)
  }
  const material = new THREE.MeshStandardMaterial({ ...returnerShieldTextures(), emissive: 0xffffff })
  return { mesh: new THREE.Mesh(geometry, material), air: new THREE.Vector3() }
}

/** 机体原点在舱体中点，+Y 对应物理机体 +Z（伞舱端）。 */
export class Change5ReturnerModel {
  readonly object = new THREE.Group()
  readonly body = new THREE.Group()
  readonly shield = heatShield()
  private readonly flow = createReturnerPlasma()
  readonly plasma = this.flow.mesh
  private readonly char = { value: 0 }
  private readonly temperature = { value: 0 }
  readonly cover = new THREE.Group()
  readonly drogue = createParachuteCluster({ ...fabric, pattern: 'stripes', canopyRadius: Math.sqrt(drogue.referenceArea / Math.PI), riserLength: 4.4 })
  readonly main = createParachuteCluster({ ...fabric, pattern: 'rings', canopyRadius: Math.sqrt(main.referenceArea / Math.PI), riserLength: 10.5 })
  private readonly exhaust = createParticleBillboards(4 * puffsPerJet, this.flow.noise)
  private readonly ports: { mouth: THREE.Vector3; direction: THREE.Vector3; side: number }[] = []
  private readonly pilot = new THREE.Group()
  private readonly inverse = new THREE.Quaternion()
  private readonly inverseFlow = new THREE.Vector3()
  private readonly steel = new THREE.MeshStandardMaterial({ ...stainlessSteelTextures({ width: 512, height: 32,
    rings: 1, seamColumns: 12 }), metalness: .82, roughness: .86 })
  private readonly cold = new THREE.Color(0x77797d)
  private readonly burnt = new THREE.Color(0x1c1512)
  private disposed = false

  constructor() {
    const { object, body, cover, pilot, plasma, steel } = this
    object.name = 'CE5_RETURNER'
    body.name = 'bell'
    this.shield.mesh.name = 'seven-panel-shield'
    cover.name = 'chute-cover'
    pilot.name = 'cover-chute'
    this.drogue.object.name = 'drogue'
    this.main.object.name = 'main'
    object.add(body, plasma, cover, this.drogue.object, this.main.object)
    body.add(this.shield.mesh)
    const gold = new THREE.MeshStandardMaterial({ color: 0xe7ab53, metalness: .77, roughness: .41,
      normalMap: foilNormals(), normalScale: new THREE.Vector2(.49, .49) })
    const dark = new THREE.MeshStandardMaterial({ color: 0x36373b, metalness: .42, roughness: .66 })
    const graphite = new THREE.MeshStandardMaterial({ color: 0x565453, metalness: .43, roughness: 1,
      map: steel.map, normalMap: steel.normalMap, roughnessMap: steel.roughnessMap })
    const skin = new THREE.MeshStandardMaterial({ ...paintedMetalTextures({ baseColor: 0xd8d0ba,
      width: 1024, height: 384, seamRows: [.19, .49, .79], seamColumns: 12, grime: .72, seed: 51 }),
      roughness: 1, normalScale: new THREE.Vector2(.52, .52) })
    const thermal = { uAirDir: { value: this.shield.air }, uChar: this.char, uTemperature: this.temperature,
      uNoise: this.flow.uniforms.uNoise, uGlow: this.flow.uniforms.energy }
    this.shield.mesh.material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, thermal)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vShieldNormal;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShieldNormal = normal;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          ${HEAT_RADIATION_GLSL}
          uniform vec3 uAirDir;
          uniform float uChar, uTemperature;
          uniform sampler2D uNoise;
          varying vec3 vShieldNormal;`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          vec4 grain = texture2D(uNoise, vMapUv * 1.8);
          float wind = max(0., dot(normalize(vShieldNormal), uAirDir));
          float patchiness = .56 * grain.r + .29 * grain.b + .15 * grain.a;
          float charred = smoothstep(.13, .74, uChar * (1.0 + patchiness) + .32 * (patchiness - .5));
          diffuseColor.rgb *= mix(vec3(1.), vec3(.29,.21,.17), charred);
          roughnessFactor = mix(roughnessFactor, .98, charred);
          float joints = smoothstep(.025, .32, sampledDiffuseColor.r);
          float incidence = pow(wind, 3.8);
          float localHeat = uTemperature * incidence * (.67 + .67 * patchiness);
          totalEmissiveRadiance *= heatRadiation(localHeat) * (.21 * incidence)
            * mix(.15, 1., joints) * (.46 + .93 * grain.a);`)
    }
    skin.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, thermal)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform float uGlow, uChar;
          uniform vec3 uAirDir;
          uniform sampler2D uNoise;`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          vec2 uv = vMapUv;
          vec4 soot = texture2D(uNoise, uv * vec2(5., .81));
          vec4 pores = texture2D(uNoise, uv * vec2(13., 4.));
          float streak = dot(soot.rgb - .5, vec3(.46,.25,.19)) + (pores.a - .5) * .18;
          float load = uChar * (1.3 - uv.y) + streak * 1.65 * uChar;
          float burnt = smoothstep(.12, .72, load);
          float rim = 1. - smoothstep(.04, .52, uv.y);
          float seam = abs(fract(uv.x * 12. + .5) - .5);
          float studs = length(vec2((seam - .046) * .28, abs(fract(uv.y * 9. + .5) - .5) / 9.));
          diffuseColor.rgb *= (.89 + .31 * streak + .21 * (pores.g - .5))
            * mix(.4, 1., smoothstep(.004, .024, seam))
            * mix(.24, 1., smoothstep(.003, .006, studs));
          diffuseColor.rgb *= mix(vec3(1.), vec3(.31,.15,.075), smoothstep(.02,.39,load));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.034,.026,.022) * (.56 + pores.b), burnt);
          roughnessFactor = clamp(roughnessFactor + .28 + .2 * pores.a + .19 * burnt, .5, .98);
          vec2 radial = vec2(sin(uv.x * 2. * PI), cos(uv.x * 2. * PI));
          float wrap = .52 + dot(radial, uAirDir.xz);
          totalEmissiveRadiance += vec3(2.7,.39,.055) * uGlow * rim * wrap * (.68 + soot.g);`)
    }
    const rim = spec.noseRadiusM - Math.sqrt(spec.noseRadiusM ** 2 - radius ** 2) - half
    const shell = lathe([[radius, rim], [.627, -.36], [.59, -.18], [.49, .16],
      [.413, .38], [.363, .47], [.30, .52], [.245, .54], [0, .54]])
    const wall = new THREE.Mesh(shell, skin)
    wall.name = 'thermal-skin'
    // 按高度展开，避免不同长度的母线段拉伸缝线与烧蚀纹。
    for (let i = 0; i < shell.attributes.position.count; i++) {
      shell.attributes.uv.setY(i, (shell.attributes.position.getY(i) - rim) / (.54 - rim))
    }
    const lip = new THREE.Mesh(lathe([[radius, rim], [radius, rim + .066], [.627, rim + .069]]), dark)
    lip.name = 'shield-rim'
    body.add(wall, lip)
    for (const [r, y, h, slope, mat] of [
      [.627, -.336, .033, .006, steel], [.512, .096, .077, .023, graphite],
      [.487, .177, .039, .013, steel], [.393, .426, .044, .025, gold],
    ] as const) body.add(new THREE.Mesh(lathe([[r, y], [r - slope, y + h]]), mat))
    const nozzle = new THREE.CylinderGeometry(.043, .022, .085, 8, 1, true)
    const { mesh, spin } = this.exhaust
    mesh.name = 'roll-exhaust'
    mesh.material.blending = THREE.AdditiveBlending
    mesh.visible = false
    mesh.geometry.instanceCount = spin.count
    for (let i = 0; i < spin.count; i++) spin.setXY(i, i * 2.4, i * .618)
    object.add(mesh)
    for (let i = 0; i < 4; i++) {
      const pod = new THREE.Group()
      pod.name = 'roll-rcs'
      pod.rotation.y = i * Math.PI / 2
      pod.position.y = .302
      pod.translateZ(.443)
      body.add(pod)
      pod.add(new THREE.Mesh(new THREE.BoxGeometry(.12, .129, .081), dark))
      for (const side of [-1, 1]) {
        const port = new THREE.Mesh(nozzle, steel)
        port.position.x = side * .084
        port.rotation.z = -side * Math.PI / 2
        pod.add(port)
        const mouth = port.localToWorld(new THREE.Vector3(0, nozzle.parameters.height / 2, 0))
        this.ports.push({ mouth, direction: up.clone().transformDirection(port.matrixWorld), side })
      }
    }
    body.add(new THREE.Mesh(lathe([[.22, .54], [.22, .558], [0, .558]]), dark))
    const lid = new THREE.Mesh(lathe([[.245, 0], [.24, .036], [.19, .067], [0, .08]], 24), gold)
    const { uv, position } = lid.geometry.attributes
    for (let i = 0; i < position.count; i++) uv.setXY(i, .5 + position.getX(i) * 2, .5 + position.getZ(i) * 2)
    cover.add(lid, pilot)
    cover.position.y = .54
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(.006, .009, .128, 6), dark)
    antenna.position.set(.314, .515, 0)
    body.add(antenna)
    const r = Math.sqrt(1 / Math.PI)
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 5, 0, 2 * Math.PI, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: fabric.secondaryColor, roughness: .94 }))
    canopy.scale.y = .62
    canopy.position.y = 2.2
    pilot.add(canopy)
    for (let i = 0; i < 4; i++) {
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(.005, .005, Math.hypot(2.2, r), 3, 1, true), dark)
      const a = i * Math.PI / 2
      cord.position.set(.5 * r * Math.sin(a), 1.1, .5 * r * Math.cos(a))
      cord.quaternion.setFromUnitVectors(up, cord.position.clone().normalize())
      pilot.add(cord)
    }
    pilot.visible = false
    pilot.scale.setScalar(0)
    this.drogue.object.position.y = this.main.object.position.y = .56
    applyShadowFlags(body)
    applyShadowFlags(lid)
  }

  update(frame: SkipReentryRenderFrame) {
    const { t, attitudeEnu: q, heatFluxWpm2, charProgress, rcsThrottle } = frame
    const { object, shield, plasma, cover } = this
    enuToThreeVector3(frame.positionEnu, object.position)
    object.position.y += half
    object.quaternion.set(q.x, q.z, -q.y, q.w)
    enuToThreeVector3(frame.airflowDirectionEnu, shield.air).applyQuaternion(this.inverse.copy(object.quaternion).conjugate())
    // 首峰约 2.55 MW/m²，采用连续压缩曲线给峰值和超限轨迹保留余量。
    const flux = Math.max(0, heatFluxWpm2 - REENTRY_IONIZATION_START)
    const heat = flux / (flux + 950000)
    this.char.value = charProgress
    this.steel.color.setRGB(1 - .65 * charProgress, 1 - .88 * charProgress, 1 - .97 * charProgress)
    this.steel.roughness = .86 + .14 * charProgress
    this.temperature.value = smoothstep(frame.wallTemperatureK, 950, 3000)
    const tile = shield.mesh.material
    tile.color.copy(this.cold).lerp(this.burnt, charProgress)
    tile.normalScale.setScalar(.67 + .68 * charProgress)
    tile.emissiveIntensity = 6 * heat
    const appearance = reentryAppearance({ heatFlux: heatFluxWpm2, dynamicPressure: frame.dynamicPressurePa, altitude: frame.altitudeM }, heat)
    // 避免星舰色阶在两次再入都饱和，保留第二峰较冷、较暗的尾迹。
    appearance.warmth *= .52 + .48 * smoothstep(heat, .1, .72)
    const strength = appearance.intensity * (.65 + .35 * smoothstep(heat, .12, .72)) * smoothstep(frame.mach, 3, 12)
      * (1 - smoothstep(frame.altitudeM, 90000, 100000)) * (.94 + .06 * Math.sin(t * 22))
    this.flow.update(t, appearance, strength)
    plasma.quaternion.setFromUnitVectors(up, this.inverseFlow.copy(shield.air).negate())
    const { mesh, positionSize, colorAlpha } = this.exhaust
    const power = Math.abs(rcsThrottle)
    mesh.visible = !frame.coverSeparated && power > .01
    if (mesh.visible) {
      const expansion = smoothstep(frame.altitudeM, 2000, 30000)
      const pulse = Math.sqrt(power) * (.92 + .08 * Math.sin(t * 43))
      let i = 0
      for (const { mouth, direction, side } of this.ports) {
        // 正倾侧对应绕机体 -Y 转动，喷气方向与反作用力相反。
        if (side * rcsThrottle < 0) continue
        for (let j = 0; j < puffsPerJet; j++, i++) {
          const age = j === 0 ? 0 : (j + .35 * Math.sin(t * 31 - i * 1.7)) / puffsPerJet
          const d = age * (.24 + .24 * expansion) * pulse
          const size = .078 + d * (.16 + .27 * expansion)
          positionSize.setXYZW(i, mouth.x + d * direction.x, mouth.y, mouth.z + d * direction.z, size)
          colorAlpha.setXYZW(i, .92 - age * .6, 1.12 - age * .42, 1.42, pulse * (.48 + .35 * Math.exp(-age * 15)) * (1 - age) ** 2.3)
        }
      }
      positionSize.needsUpdate = colorAlpha.needsUpdate = true
    }
    const age = frame.deploymentS
    cover.visible = age < 25 && frame.mainInflation === 0
    cover.position.set(age * 2.3, .54 + 2 * age + 3 * Math.sqrt(age), Math.sin(age * 2) * .65)
    cover.rotation.z = .28 * Math.sin(age * 2)
    this.pilot.visible = frame.coverSeparated
    this.pilot.scale.setScalar(smoothstep(age, 0, .8))
    this.drogue.update(frame.mainInflation > 0 ? 0 : frame.drogueInflation, t)
    this.main.update(frame.mainInflation, t)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    for (const chute of [this.drogue, this.main]) {
      chute.object.removeFromParent()
      chute.dispose()
    }
    this.flow.noise.dispose()
    disposeModel(this.object)
    this.object.clear()
  }
}
