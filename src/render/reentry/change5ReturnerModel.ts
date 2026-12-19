import * as THREE from 'three'
import { CHANGE5_RETURNER_CHUTES, CHANGE5_RETURNER_SPEC as spec } from '@/core/reentry/change5Returner'
import type { SkipReentryRenderFrame } from '@/core/reentry/types'
import { enuToThreeVector3 } from '../adapters'
import { createParachuteCluster } from '../capsuleChute'
import { disposeModel } from '../lunar/change4Model'
import { reentryAppearance } from '../reentryPlasma'
import { canvasColorMap, hash2 } from '../textures'

const { smoothstep } = THREE.MathUtils
const radius = spec.diameterM / 2, half = spec.heightM / 2
const [drogue, main] = CHANGE5_RETURNER_CHUTES.stages
const fabric = { canopyCount: 1, primaryColor: 0xe02118, secondaryColor: 0xfffaf0 }
const up = new THREE.Vector3(0, 1, 0)

function lathe(profile: number[][], segments = 32) {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments)
}

// 中央圆片和六块扇区共用平面 UV，接缝不在球冠极点挤成一团。
function heatShield() {
  const geometry = lathe(Array.from({ length: 9 }, (_, i) => {
    const r = radius * i / 8
    return [r, spec.noseRadiusM - Math.sqrt(spec.noseRadiusM ** 2 - r * r) - half]
  }), 40)
  const { position, uv } = geometry.attributes
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, .5 + position.getX(i) / spec.diameterM, .5 + position.getZ(i) / spec.diameterM)
  }
  const map = canvasColorMap(512, 512, 0xaaaaaa, ctx => {
    ctx.translate(256, 256)
    ctx.strokeStyle = '#303030'
    ctx.lineWidth = 3
    for (let i = 0; i < 6; i++) {
      const shade = 166 + 16 * (i % 3)
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.arc(0, 0, 365, 0, Math.PI / 3)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      ctx.rotate(Math.PI / 3)
    }
    ctx.fillStyle = '#cbcbcb'
    ctx.beginPath()
    ctx.arc(0, 0, 89, 0, 2 * Math.PI)
    ctx.fill()
    ctx.stroke()
    for (let i = 0; i < 8000; i++) {
      const size = 1 + 13 * hash2(i, 2, 5) ** 5
      ctx.fillStyle = i % 3 ? '#170d0621' : '#ffebd51c'
      ctx.fillRect(hash2(i, 0, 5) * 512 - 256, hash2(i, 1, 5) * 512 - 256, size, size * .63)
    }
  })
  const relief = map.clone()
  relief.colorSpace = THREE.NoColorSpace
  const material = new THREE.MeshStandardMaterial({
    map, bumpMap: relief, bumpScale: .003, roughnessMap: relief, roughness: .87,
  })
  // 与 heatShieldEmission 相同的局部入射角加热，保留分区纹理和背风面的暗部。
  const air = new THREE.Vector3()
  material.onBeforeCompile = shader => {
    shader.uniforms.uAirDir = { value: air }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uAirDir; varying float vIncidence;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvIncidence = dot(normal, uAirDir);')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vIncidence;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance *= smoothstep(0.18, 1.0, vIncidence) * (0.55 + sampledDiffuseColor.r);`)
  }
  return { mesh: new THREE.Mesh(geometry, material), air }
}

function plasmaShell() {
  // 迎风驻点在 -Y，尾流沿 +Y。整个壳体按实际气流方向旋转。
  const geometry = lathe([[0, -.82], [.32, -.78], [.59, -.67], [.8, -.47], [.94, -.18],
    [1, .25], [1.04, .86], [1.12, 1.7], [1.18, 3], [.98, 5], [.52, 7.6], [.05, 10]], 32)
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { energy: { value: 0 }, warmth: { value: 0 }, time: { value: 0 } },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform float energy, time;
      varying vec2 flow;
      varying float rim;
      void main() {
        vec3 p = position;
        flow = vec2(uv.x * 2.0 * PI, p.y);
        float wake = max(0.0, p.y - 0.4);
        p.xz *= 1.0 + wake * 0.021 * sin(5.0 * flow.x + p.y * 3.0 - time * 9.0);
        p.y += wake * (energy - 0.65) * 0.75;
        vec4 mv = modelViewMatrix * vec4(p, 1.);
        rim = 1.0 - abs(dot(normalize(mv.xyz), normalize(normalMatrix * normal)));
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float energy, warmth, time;
      varying vec2 flow;
      varying float rim;
      void main() {
        #include <logdepthbuf_fragment>
        float wake = smoothstep(-0.48, 1.6, flow.y);
        float streak = 0.5 + 0.5 * sin(flow.x * 13.0 + 1.6 * sin(flow.y * 3.0 - time * 13.0)
          + 2.0 * sin(5.0 * flow.x + flow.y * 1.3 - time * 5.0));
        float fade = (1.0 - smoothstep(0.0, 10.0, flow.y)) * mix(1.0, 0.1 + streak * streak, wake);
        vec3 glow = mix(vec3(0.94, 0.24, 2.6), vec3(3.7, 0.78, 0.12),
          clamp(warmth + 0.3 - 0.65 * wake + 0.2 * streak, 0.0, 1.0));
        gl_FragColor = vec4(glow, energy * fade * (0.11 + 0.85 * rim * rim));
      }`,
  })
  return new THREE.Mesh(geometry, material)
}

/** 机体原点在舱体中点，+Y 对应物理机体 +Z（伞舱端）。 */
export class Change5ReturnerModel {
  readonly object = new THREE.Group()
  readonly body = new THREE.Group()
  readonly shield = heatShield()
  readonly plasma = plasmaShell()
  readonly cover = new THREE.Group()
  readonly drogue = createParachuteCluster({ ...fabric, pattern: 'stripes', canopyRadius: Math.sqrt(drogue.referenceArea / Math.PI), riserLength: 4.4 })
  readonly main = createParachuteCluster({ ...fabric, pattern: 'rings', canopyRadius: Math.sqrt(main.referenceArea / Math.PI), riserLength: 10.5 })
  private readonly jets: THREE.Mesh[] = []
  private readonly pilot = new THREE.Group()
  private readonly inverse = new THREE.Quaternion()
  private readonly inverseFlow = new THREE.Vector3()
  private readonly cold = new THREE.Color(0x77797d)
  private readonly burnt = new THREE.Color(0x1c1512)
  private readonly orange = new THREE.Color(1, .092, .012)
  private readonly white = new THREE.Color(1, .74, .42)
  private coverTime?: number
  private disposed = false

  constructor() {
    const { object, body, cover, pilot, plasma } = this
    object.name = 'CE5_RETURNER'
    body.name = 'bell'
    this.shield.mesh.name = 'seven-panel-shield'
    plasma.name = 'bow-shock-wake'
    cover.name = 'chute-cover'
    pilot.name = 'cover-chute'
    this.drogue.object.name = 'drogue'
    this.main.object.name = 'main'
    object.add(body, plasma, cover, this.drogue.object, this.main.object)
    body.add(this.shield.mesh)
    const gold = new THREE.MeshStandardMaterial({ color: 0xe3a24d, metalness: .54, roughness: .38 })
    const dark = new THREE.MeshStandardMaterial({ color: 0x322f31, metalness: .37 })
    const skin = new THREE.MeshStandardMaterial({ color: 0xddd7c9, roughness: .6, metalness: .21 })
    const rim = spec.noseRadiusM - Math.sqrt(spec.noseRadiusM ** 2 - radius ** 2) - half
    body.add(new THREE.Mesh(lathe([[radius, rim], [.629, -.36], [.59, -.18], [.49, .16],
      [.413, .38], [.363, .47], [.30, .52], [.245, .54], [0, .54]]), skin))
    for (const [r, y, h, slope, mat] of [
      [.63, rim, .066, .002, dark], [.627, -.336, .033, .006, gold], [.512, .096, .077, .023, dark],
      [.487, .177, .039, .013, gold], [.393, .426, .044, .025, gold],
    ] as const) body.add(new THREE.Mesh(lathe([[r, y], [r - slope, y + h]]), mat))
    const nozzle = new THREE.CylinderGeometry(.043, .022, .085, 8, 1, true)
    const flame = new THREE.ConeGeometry(.038, 1, 8, 1, true).translate(0, .5, 0)
    const blue = new THREE.MeshBasicMaterial({ color: new THREE.Color(.48, 1.24, 2.1), transparent: true,
      opacity: .52, blending: THREE.AdditiveBlending, depthWrite: false })
    for (let i = 0; i < 4; i++) {
      const pod = new THREE.Group()
      pod.name = 'roll-rcs'
      pod.rotation.y = i * Math.PI / 2
      pod.position.y = .302
      pod.translateZ(.443)
      body.add(pod)
      pod.add(new THREE.Mesh(new THREE.BoxGeometry(.12, .129, .081), dark))
      for (const side of [-1, 1]) {
        const port = new THREE.Mesh(nozzle, gold)
        port.position.x = side * .084
        port.rotation.z = -side * Math.PI / 2
        const jet = new THREE.Mesh(flame, blue)
        jet.position.y = .042
        jet.scale.y = 0
        jet.visible = false
        port.add(jet)
        pod.add(port)
        this.jets.push(jet)
      }
    }
    body.add(new THREE.Mesh(lathe([[.22, .54], [.22, .558], [0, .558]]), dark))
    const lid = new THREE.Mesh(lathe([[.245, 0], [.24, .036], [.19, .067], [0, .08]], 24), gold)
    cover.add(lid, pilot)
    cover.position.y = .54
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(.006, .009, .128, 6), dark)
    antenna.position.set(.314, .515, 0)
    body.add(antenna)
    const r = Math.sqrt(1 / Math.PI)
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 5, 0, 2 * Math.PI, 0, Math.PI / 2), skin)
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
    plasma.visible = pilot.visible = false
    pilot.scale.setScalar(0)
    this.drogue.object.position.y = this.main.object.position.y = .56
    body.traverse(child => { if (child instanceof THREE.Mesh) child.castShadow = true })
  }

  update(frame: SkipReentryRenderFrame) {
    const { t, attitudeEnu: q, heatFluxWpm2, charProgress, bankRateDegS } = frame
    const { object, shield, plasma, cover } = this
    enuToThreeVector3(frame.positionEnu, object.position)
    object.position.y += half
    object.quaternion.set(q.x, q.z, -q.y, q.w)
    enuToThreeVector3(frame.airflowDirectionEnu, shield.air).applyQuaternion(this.inverse.copy(object.quaternion).conjugate())
    const heat = smoothstep(heatFluxWpm2, 12000, 1_350_000)
    const tile = shield.mesh.material
    tile.color.copy(this.cold).lerp(this.burnt, charProgress)
    tile.roughness = .79 + .21 * charProgress
    tile.bumpScale = .003 + .009 * charProgress
    tile.emissive.copy(this.orange).lerp(this.white, smoothstep(heat, .38, 1))
    tile.emissiveIntensity = 6 * Math.sqrt(heat)
    const appearance = reentryAppearance({ heatFlux: heatFluxWpm2, dynamicPressure: frame.dynamicPressurePa, altitude: frame.altitudeM }, heat)
    const u = plasma.material.uniforms
    u.energy.value = appearance.intensity * smoothstep(frame.mach, 3, 12)
      * (1 - smoothstep(frame.altitudeM, 90000, 100000)) * (.94 + .06 * Math.sin(t * 22))
    u.warmth.value = appearance.warmth
    u.time.value = t
    plasma.visible = u.energy.value > .001
    plasma.quaternion.setFromUnitVectors(up, this.inverseFlow.copy(shield.air).negate())
    this.jets.forEach((jet, i) => {
      const power = Math.abs(bankRateDegS) / spec.maxRollRateDegS
      const pulse = Math.sin(t * 32 + Math.floor(i / 2) * .4)
      jet.visible = !frame.coverSeparated && power > .01 && (i % 2 === 0) === (bankRateDegS > 0) && pulse > -.6
      jet.scale.y = .18 * power * (1 + .38 * pulse)
    })
    if (!frame.coverSeparated || t < (this.coverTime ?? t)) this.coverTime = undefined
    else this.coverTime ??= t
    const age = t - (this.coverTime ?? t)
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
    disposeModel(this.object)
    this.object.clear()
    this.jets.length = 0
  }
}
