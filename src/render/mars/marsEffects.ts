import * as THREE from 'three'
import { ATMOSPHERE } from '@/core/constants'
import type { MarsDebrisBody, MarsRenderFrame, MarsTerrainField } from '@/core/mars'
import { TIANWEN1_SPEC } from '@/core/mars'
import { enuToThreeVector3, threeToEnuVector3 } from '../adapters'
import { disposeModel } from '../lunar/change4Model'
import { createParticleBillboards, createRandom } from '../particles'
import { PLASMA_STREAM_GLSL, reentryAppearance } from '../reentryPlasma'
import { scorchDecalTexture, tileableNoiseTexture } from '../textures'
import { plumeExpansionFromDensity } from '../plume'
import { RcsExhaust } from '../rcsExhaust'
import { createSpacecraftPlume, updateSpacecraftPlume } from '../spacecraftPlume'
import { createMarsHda } from './marsHda'
import { LANDER_RCS, NOZZLE_RADIUS, NOZZLE_Y, rimY, SHELL_RCS, SHIELD_TIP_Y } from './tianwen1Model'

const { smoothstep } = THREE.MathUtils
const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }
const tau = 2 * Math.PI
const radius = TIANWEN1_SPEC.diameterM / 2

/** 激波依附球锥母线。尾迹从大底肩部起，随当地来流弯折，不随舱体一起刚性偏转。 */
function createEntryPlasma(noise: THREE.DataTexture) {
  const uniforms = {
    uNoise: { value: noise }, downstream: { value: new THREE.Vector3() },
    time: { value: 0 }, energy: { value: 0 }, warmth: { value: 0 },
  }
  const profile = [[0, SHIELD_TIP_Y - .2], [.22, SHIELD_TIP_Y - .178], [.47, SHIELD_TIP_Y - .11],
    [1.12, SHIELD_TIP_Y + .098], [1.55, rimY - .275], [1.78, rimY - .132], [1.9, rimY + .082],
    [1.98, rimY + .38], [2.04, rimY + .78]]
  const options = { ...additive, uniforms, side: THREE.DoubleSide, forceSinglePass: true }
  const shock = new THREE.Mesh(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 64),
    new THREE.ShaderMaterial({
      ...options,
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        uniform float energy;
        uniform vec3 downstream;
        varying vec3 vPoint, vView, vNormal;
        void main() {
          vPoint = position;
          vPoint.y -= .105 * (1. - energy) + .28 * dot(downstream.xz, position.xz);
          vec4 mv = modelViewMatrix * vec4(vPoint, 1.);
          vView = mv.xyz;
          vNormal = normalMatrix * normal;
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D uNoise;
        uniform float energy, warmth, time;
        varying vec3 vPoint, vView, vNormal;
        void main() {
          #include <logdepthbuf_fragment>
          float facing = abs(dot(normalize(vView),normalize(vNormal)));
          vec4 eddy = texture2D(uNoise, vPoint.xz * .32 - time * vec2(.12,.074));
          float arc = smoothstep(.0,.24,facing) * (1. - smoothstep(.24,.78,facing));
          float head = 1. - smoothstep(-1.18,-.34,vPoint.y + .23 * (eddy.b - .5));
          float hot = warmth * head;
          vec3 co2 = mix(vec3(.86,.09,2.55), vec3(3.1,.08,.62), eddy.r);
          vec3 amber = mix(vec3(5.6,.65,.07), vec3(8.4,4.6,2.05), head * (.47 + .53 * eddy.g));
          float density = (.046 + .078 * head + .416 * arc) * (.46 + eddy.a) * (.48 + eddy.g);
          density *= 1. - smoothstep(-.73,.08,vPoint.y);
          gl_FragColor = vec4(mix(co2,amber,smoothstep(.03,.69,hot)), energy * density);
        }`,
    }))
  shock.name = 'mars-bow-shock'

  for (const sheath of [true, false]) {
    const strip = new THREE.PlaneGeometry(1, 1, 24, 2)
    const geometry = new THREE.InstancedBufferGeometry()
    geometry.setIndex(strip.index).setAttribute('position', strip.attributes.position).setAttribute('uv', strip.attributes.uv)
    geometry.instanceCount = sheath ? 14 : 23
    const layer = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      ...options,
      defines: { SHEATH: Number(sheath), STRANDS: geometry.instanceCount },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        uniform sampler2D uNoise;
        uniform float time, energy;
        uniform vec3 downstream;
        varying vec2 vUv;
        varying float seed, facing;
        void main() {
          vUv = uv;
          float id = float(gl_InstanceID);
          seed = fract(.17 + id * .618034);
          float angle = id * 2. * PI / float(STRANDS) + .13 * seed;
          vec2 radial = vec2(cos(angle),sin(angle));
          vec2 tangent = vec2(-radial.y,radial.x);
          float x = uv.x;
          vec3 bend = texture2D(uNoise,vec2(seed,x * .5 - time * .32)).rgb - .5;
          #if SHEATH
            float distanceY = x * (2.8 + 2.4 * energy);
            float radius = 1.6 + .38 * (1. - exp(-12. * x)) + x * (.17 + .62 * bend.r);
            float width = 1.56;
          #else
            float distanceY = x * (9. + 15. * energy) * (.78 + .55 * seed);
            float radius = 1.83 + x * (.3 + 2.8 * bend.r + .96 * seed);
            float width = .72 + .77 * x;
          #endif
          vec2 r = radial * radius + tangent * (position.y * width + x * bend.g);
          vec3 p = vec3(r.x,${(rimY - .17).toFixed(4)},r.y) + distanceY * downstream;
          vec4 mv = modelViewMatrix * vec4(p,1.);
          facing = abs(dot(normalize(mv.xyz),normalMatrix * vec3(radial.x,0.,radial.y)));
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        ${PLASMA_STREAM_GLSL}
        uniform float energy, time, warmth;
        varying vec2 vUv;
        varying float seed, facing;
        void main() {
          #include <logdepthbuf_fragment>
          float x = vUv.x;
          float edge = 1. - smoothstep(0.,.5,abs(vUv.y - .5));
          vec2 stream = vec2(1.43 * x - time * (1.37 + .41 * seed), .62 * vUv.y + 4.13 * seed);
          vec4 curl = texture2D(uNoise, stream * vec2(.9,.27));
          stream.y += (curl.r - .5) * (.16 + .4 * x);
          vec4 broad;
          float streak = plasmaStreak(stream, broad);
          vec3 ion = mix(vec3(.63,.07,2.7), vec3(3.4,.055,.89), smoothstep(.23,.8,broad.r));
          #if SHEATH
            float opacity = smoothstep(0.,.095,x) * (1. - smoothstep(.14,.98,x)) * (.12 + .64 * streak);
            ion = mix(ion,vec3(5.8,1.1,.12),warmth * (1. - smoothstep(.0,.44,x)) * (.54 + .4 * streak));
          #else
            float opacity = smoothstep(0.,.08,x) * pow(1. - smoothstep(.13,.99,x),1.5)
                * (.032 + .59 * streak * streak) * (.24 + 1.44 * curl.g);
          #endif
          gl_FragColor = vec4(ion, energy * edge * opacity * smoothstep(.0,.24,facing));
        }`,
    }))
    layer.name = sheath ? 'mars-plasma-sheath' : 'mars-plasma-trail'
    layer.frustumCulled = false
    shock.add(layer)
  }
  const { mesh: sparks, colorAlpha, positionSize, reentryShape } = createParticleBillboards(80, noise)
  sparks.name = 'mars-ablation-sparks'
  sparks.material.blending = THREE.AdditiveBlending
  shock.add(sparks)
  const random = createRandom(0xed12021)
  const grains = Array.from({ length: positionSize.count }, (_, i) => {
    const a = tau * random()
    colorAlpha.setXYZW(i, 9, 2.1 + 3.8 * random(), .47, 0)
    return { x: Math.cos(a), z: Math.sin(a), speed: 15 + 17 * random(), phase: random(),
      life: .17 + .29 * random(), size: .018 + .032 * random(), spread: .9 + 2 * random() }
  })
  const inverse = new THREE.Quaternion()
  function update(frame: MarsRenderFrame, body: THREE.Group) {
    const { t, heatFluxWpm2: heatFlux, dynamicPressurePa: dynamicPressure, altitudeAglM: altitude } = frame
    const heat = heatFlux / (heatFlux + 240000)
    const appearance = reentryAppearance({ heatFlux, altitude, dynamicPressure }, heat)
    const energy = appearance.intensity * smoothstep(frame.mach, 3, 9) * (1 - smoothstep(altitude, 90000, 117000))
    shock.visible = frame.heatshieldAttached && frame.plasmaActive && energy > .001
    if (!shock.visible) return
    const flow = enuToThreeVector3(frame.airflowDirectionEnu, uniforms.downstream.value)
      .negate().applyQuaternion(inverse.copy(body.quaternion).conjugate()).normalize()
    uniforms.energy.value = energy
    uniforms.warmth.value = .38 + .62 * appearance.warmth
    uniforms.time.value = t
    sparks.visible = appearance.ablation > .001
    if (!sparks.visible) return
    sparks.geometry.instanceCount = grains.length
    for (const [i, g] of grains.entries()) {
      const age = (t / g.life + g.phase) % 1
      const vx = g.speed * flow.x + g.spread * g.x, vy = g.speed * flow.y, vz = g.speed * flow.z + g.spread * g.z
      const dt = age * g.life
      positionSize.setXYZW(i, radius * g.x + vx * dt, rimY + vy * dt, radius * g.z + vz * dt, g.size * (1 - .64 * age))
      colorAlpha.setW(i, Math.min(1, age * 16) * (1 - age) * appearance.ablation * energy)
      reentryShape.setXYZW(i, vx * .52, vy * .52, vz * .52, 1)
    }
    reentryShape.needsUpdate = colorAlpha.needsUpdate = positionSize.needsUpdate = true
  }
  return { shock, update }
}

function createRcs(noise: THREE.DataTexture) {
  // 推力沿喷气反方向；将力矩投影到每个喷口的反作用力臂，反向喷口不点火。
  const ports = (nozzles: typeof SHELL_RCS) => nozzles.map(({ position, direction, small }) => ({
    position, direction, small, axis: new THREE.Vector3().crossVectors(direction, position).normalize(),
  }))
  const shell = ports(SHELL_RCS), lander = ports(LANDER_RCS)
  const stream = new RcsExhaust('mars-rcs-exhaust', Math.max(shell.length, lander.length), noise)
  const torque = new THREE.Vector3()
  function update(frame: MarsRenderFrame) {
    const { backshellAttached, rcsDuty, densityKgM3 } = frame
    stream.begin(frame.t, frame.positionEnu, frame.attitudeEnu, frame.velocityEnu, frame.omegaBody,
      backshellAttached ? 'shell' : 'lander')
    enuToThreeVector3(frame.rcsTorqueBody, torque)
    const nozzles = backshellAttached ? shell : lander
    for (const [i, port] of nozzles.entries()) {
      const { position, direction, axis, small } = port
      // 旧回放仅有总力矩。新帧严格采用执行机构分配后的逐阀占空比。
      const request = torque.dot(axis)
      const duty = rcsDuty ? rcsDuty[i] : request < .5 ? 0 : request / (small ? 23 : 230)
      if (duty > 0) stream.emit(i, position, direction, duty, small ? .054 : .088)
    }
    stream.end(densityKgM3 === undefined ? smoothstep(frame.altitudeAglM, 1000, 28000)
      : plumeExpansionFromDensity(densityKgM3 / ATMOSPHERE.seaLevelDensity))
  }
  return { mesh: stream.mesh, update }
}

/** 云团只在初始化时取随机数。按绝对时间反算年龄，触地后继续平流直至消散。 */
function createDust(noise: THREE.DataTexture, name: string, seed: number, count: number) {
  const { mesh, positionSize, colorAlpha, spin } = createParticleBillboards(count, noise)
  mesh.name = name
  mesh.geometry.instanceCount = count
  const random = createRandom(seed)
  const clouds = Array.from({ length: count }, (_, i) => {
    const layer = i % 3
    const angle = i * 2.39996 + random() * .13
    const tint = random()
    colorAlpha.setXYZW(i, .32 + .58 * tint, .044 + .184 * tint, .014 + .043 * tint, 0)
    spin.setXY(i, angle, random())
    return { x: Math.cos(angle), y: Math.sin(angle), layer, speed: .65 + .7 * random(),
      size: .7 + .55 * random(), phase: random() }
  })
  return { mesh, positionSize, colorAlpha, clouds }
}

function createImpact(noise: THREE.DataTexture, name: string, seed: number, scale: number) {
  const { mesh, positionSize, colorAlpha, clouds } = createDust(noise, name, seed, 112)
  function update(frame: MarsRenderFrame, debris?: MarsDebrisBody) {
    const point = debris?.impactEnu, wind = frame.windEnu
    const age = debris?.impactTimeS === undefined ? -1 : frame.t - debris.impactTimeS
    mesh.visible = !!point && age >= 0 && age < 35
    if (!point || !mesh.visible) return
    enuToThreeVector3(point, mesh.position)
    for (const [i, c] of clouds.entries()) {
      const a = Math.max(0, age - c.phase * c.layer * 1.4)
      const rise = 1 - Math.exp(-a * .24)
      const r = (1.2 + (1 - Math.exp(-a * .38)) * (22 - c.layer * 6) + .43 * a) * c.speed * scale
      const h = (.5 + (2.4 + c.layer ** 2 * 7) * c.speed * rise) * scale
      const drift = a * rise * (.14 + .12 * c.layer)
      positionSize.setXYZW(i, r * c.x + drift * wind.x, h, -r * c.y - drift * wind.y, (2.7 + 15 * rise + .56 * a) * c.size * scale)
      colorAlpha.setW(i, .58 * smoothstep(a, 0, .43) * (1 - smoothstep(age, 5 + c.phase * 5, 35)) ** 1.7)
    }
    positionSize.needsUpdate = colorAlpha.needsUpdate = true
  }
  return { mesh, update }
}

function createKickup(terrain: MarsTerrainField, ground: THREE.Mesh, noise: THREE.DataTexture) {
  const { mesh, positionSize, colorAlpha, clouds } = createDust(noise, 'mars-exhaust-dust', 0x7500, 480)
  // 将尘团的下沿在对应 DEM 高程处软化，避免大粒子与起伏地形产生水平硬截线。
  const clearance = new THREE.InstancedBufferAttribute(new Float32Array(clouds.length), 1).setUsage(THREE.DynamicDrawUsage)
  mesh.geometry.setAttribute('iClearance', clearance)
  mesh.material.vertexShader = /* glsl */ `
    #include <common>
    #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
      uniform float logDepthBufFC;
    #endif
    attribute vec4 iPositionSize, iColorAlpha;
    attribute vec2 iSpin;
    attribute float iClearance;
    varying vec2 vUv;
    varying vec4 vColor;
    varying float altitude, seed;
    void main() {
      float c = cos(iSpin.x), s = sin(iSpin.x);
      vec2 up = viewMatrix[1].xy;
      float tilt = length(up);
      float flatten = mix(1.,.51,tilt);
      // 尘团半径外、地面下的透明度为零。让矩形沿地面排列，裁掉透明的下缘。
      vec2 gradient = up * vec2(1.,flatten);
      float slope = length(gradient);
      vec2 normal2D = slope > 0. ? gradient / slope : vec2(0.,1.);
      float base = iClearance / iPositionSize.w + .16 * (1. - tilt);
      float bottom = max(-.5, -base / max(slope, .00001));
      vec2 corner = vec2(normal2D.y,-normal2D.x) * position.x + normal2D * max(position.y,bottom);
      vUv = mat2(c,-s,s,c) * corner + .5;
      corner.y *= flatten;
      vec4 mv = modelViewMatrix * vec4(iPositionSize.xyz,1.);
      mv.xy += corner * iPositionSize.w;
      seed = iSpin.y;
      altitude = base + dot(up,corner);
      vColor = iColorAlpha;
      vColor.a *= smoothstep(.2,1.6,-mv.z);
      gl_Position = projectionMatrix * mv;
      // 广告板四角的视深相同，把对数深度移到顶点计算，让被平台遮挡的尘团提前通过深度测试剔除。
      #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
        if (isPerspectiveMatrix(projectionMatrix) && gl_Position.w > 0.) {
          gl_Position.z = (log2(1. + gl_Position.w) * logDepthBufFC - 1.) * gl_Position.w;
        }
      #endif
      if (vColor.a == 0.) gl_Position = vec4(2.,2.,2.,1.);
    }`
  mesh.material.fragmentShader = /* glsl */ `
    #include <common>
    uniform sampler2D uNoise;
    varying vec2 vUv;
    varying vec4 vColor;
    varying float altitude, seed;
    void main() {
      vec4 n = texture2D(uNoise,vUv * .74 + seed);
      float r = length(vUv - .5);
      float puff = 1. - smoothstep(.105,.5,r + .28 * (n.r - .5) + .11 * (n.b - .5));
      float density = puff * (1. - smoothstep(.38,.5,r)) * smoothstep(.002,.12,altitude);
      float light = .57 + .3 * smoothstep(.01,.24,altitude) + .32 * n.g;
      gl_FragColor = vec4(vColor.rgb * light, vColor.a * density);
    }`
  mesh.renderOrder = 1
  const uniforms = {
    uNoise: { value: noise }, scorch: { value: scorchDecalTexture({ seed: 2021, streaks: 17 }) },
    center: { value: new THREE.Vector2() }, wind: { value: new THREE.Vector2() },
    strength: { value: 0 }, time: { value: 0 }, imprint: { value: 0 },
  }
  // 将贴地尘幕与冲刷痕投影到同一组 DEM 三角形，陡峭的岩块也能接上尘流。
  const sheet = new THREE.Mesh(ground.geometry, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms,
    polygonOffset: true, polygonOffsetUnits: -2, polygonOffsetFactor: -1,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 offset;
      uniform vec2 center;
      void main() {
        offset = vec2(position.x,-position.z) - center;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      varying vec2 offset;
      uniform vec2 wind;
      uniform sampler2D uNoise, scorch;
      uniform float strength, time, imprint;
      void main() {
        #include <logdepthbuf_fragment>
        #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
          gl_FragDepth = max(0.,gl_FragDepth - 2. / 16777216.);
        #endif
        float r = length(offset);
        if (r > 42.) discard;
        // 尘幕在喷口正下方保持径向，离开冲刷区后随风向拉长。
        vec2 p = offset - wind * r * (.012 + .033 * smoothstep(1.,16.,r)) / (1. + .045 * length(wind));
        float d = max(.001,length(p));
        vec2 radial = p / d;
        vec4 n = texture2D(uNoise, radial * .91 + .015 * p - time * .046);
        vec4 streak = texture2D(uNoise, vec2(d * .068 - time * .79, n.r + n.g * .24));
        float weight = smoothstep(.16,1.5,d) * (1. - smoothstep(6.,30.,d)) * (1. - smoothstep(34.,42.,r));
        float dust = weight * strength * (.44 + .96 * smoothstep(.21,.78,streak.g) * n.a);
        float soot = texture2D(scorch, offset * .25 + .5).a * imprint;
        vec3 rust = mix(vec3(.27,.047,.015),vec3(.98,.34,.092),streak.b);
        gl_FragColor = vec4(mix(rust,vec3(.057,.022,.011),min(1.,soot * 2.)),min(1.,max(soot,dust)));
      }`,
  }))
  sheet.name = 'mars-dust-sheet'
  sheet.renderOrder = -2
  const axis = new THREE.Vector3()
  function update(frame: MarsRenderFrame, body: THREE.Group) {
    const { t, altitudeAglM: h, windEnu: wind, touchdown, throttle } = frame
    const coast = touchdown ? t - touchdown.t : 0
    const live = h < 65 && (throttle > 0 || !!touchdown)
    sheet.visible = live
    mesh.visible = live && coast < 3.6
    if (!live) return
    const dir = axis.set(0, -1, 0).applyQuaternion(body.quaternion)
    const point = terrain.raycast(frame.positionEnu, threeToEnuVector3(dir), 100)?.point ?? frame.positionEnu
    const power = touchdown ? frame.massKg * 3.711 / TIANWEN1_SPEC.mainEngine.maxN : throttle
    const pressure = Math.sqrt(power) * (1 - Math.max(0, h) / 65) * (1 - smoothstep(coast, 0, 3.6))
    const impingement = 1 - smoothstep(h, 4, 45)
    uniforms.center.value.set(point.x, point.y)
    uniforms.wind.value.set(wind.x, wind.y)
    uniforms.time.value = t
    uniforms.imprint.value = .53 * (1 - smoothstep(h, 1.5, 7))
    uniforms.strength.value = pressure * (1 + .55 * impingement) * (1 - smoothstep(coast, 0, .7))
    sheet.geometry = ground.geometry
    if (!mesh.visible) return
    enuToThreeVector3(point, mesh.position)
    for (const [i, c] of clouds.entries()) {
      const lifetime = 1.2 + .74 * c.layer
      const a = (((t - coast) / lifetime + c.phase) % 1) + coast / lifetime
      const travel = 1 - Math.exp(-1.7 * a)
      // 冲刷区的快速薄层、内圈涡团和被风带走的外层沙云各有不同的膨胀与抬升速度。
      const reach = c.layer === 0 ? 14 : c.layer === 1 ? 6.5 : 20
      const r = .43 + (.13 * h + reach * (.79 + .66 * power)) * travel * c.speed
      const drift = (.2 + c.layer * .16) * lifetime * a * travel
      const x = r * c.x + drift * wind.x, y = r * c.y + drift * wind.y
      const height = terrain.heightAt(point.x + x, point.y + y) - point.z
      // 内圈回卷抬升，外层保持低矮，避免遮住平台。按粒子年龄计算，回拨时形状不变。
      const billow = impingement * Math.sin(Math.PI * Math.min(a, 1)) * c.size
      const lift = (.22 + c.layer ** 2 * .86) * travel * c.speed + (c.layer === 1 ? .73 : .19) * billow
      const size = c.layer === 1 ? 5.6 : 7 + 3.6 * c.layer
      clearance.setX(i, .09 + lift)
      positionSize.setXYZW(i, x, height + .09 + lift, -y, (.85 + size * travel + 1.4 * billow) * c.size)
      colorAlpha.setW(i, pressure * (.65 + .32 * impingement) * smoothstep(a, 0, .12) * (1 - smoothstep(a, .38, 1)))
    }
    clearance.needsUpdate = positionSize.needsUpdate = colorAlpha.needsUpdate = true
  }
  return { sheet, mesh, update, dispose() {
    uniforms.scorch.value.dispose()
    sheet.material.dispose()
    sheet.removeFromParent()
  } }
}

export class MarsEffects {
  readonly group = new THREE.Group()
  private readonly body = new THREE.Group()
  private readonly noise = tileableNoiseTexture({ size: 256, seed: 0x20210515 })
  private readonly entry = createEntryPlasma(this.noise)
  private readonly rcs = createRcs(this.noise)
  private readonly shieldImpact = createImpact(this.noise, 'mars-heatshield-impact', 195, 1)
  private readonly shellImpact = createImpact(this.noise, 'mars-backshell-impact', 240, .8)
  private readonly kickup: ReturnType<typeof createKickup>
  private readonly overlay: ReturnType<typeof createMarsHda>
  readonly plume = createSpacecraftPlume(this.noise)
  readonly hda: THREE.Group
  private readonly bounce = new THREE.PointLight(0xff994c, 0, 4)
  private disposed = false

  constructor(terrain: MarsTerrainField, ground: THREE.Mesh) {
    this.kickup = createKickup(terrain, ground, this.noise)
    this.overlay = createMarsHda(terrain, ground)
    this.hda = this.overlay.group
    this.group.name = 'mars-effects'
    // 画中画隐藏尾焰时保留地面反光，同时避免切换视口触发场景材质重编译。
    this.plume.name = 'mars-main-plume'
    this.plume.position.y = NOZZLE_Y
    this.bounce.position.y = NOZZLE_Y - .12
    this.body.add(this.entry.shock, this.rcs.mesh, this.plume, this.bounce)
    this.group.add(this.body, this.shieldImpact.mesh, this.shellImpact.mesh, this.kickup.mesh, this.kickup.sheet, this.hda)
  }

  setHdaOverlayVisible(visible: boolean) { this.hda.visible = visible }

  update(frame: MarsRenderFrame) {
    const { t, attitudeEnu: q, throttle } = frame
    enuToThreeVector3(frame.positionEnu, this.body.position)
    this.body.quaternion.set(q.x, q.z, -q.y, q.w)
    this.entry.update(frame, this.body)
    this.rcs.update(frame)
    const power = updateSpacecraftPlume(this.plume, {
      t, throttle, radius: NOZZLE_RADIUS, length: 5.7, clearance: frame.nozzleClearanceM,
      densityKgM3: frame.densityKgM3 ?? .02055, ignitionS: frame.engineIgnitionS,
      cutoffS: frame.engineCutoffS ?? frame.touchdown?.t,
      cutoffThrottle: frame.engineCutoffThrottle ?? frame.massKg * 3.711 / TIANWEN1_SPEC.mainEngine.maxN,
    })
    this.bounce.intensity = 2.1 * power
    this.kickup.update(frame, this.body)
    this.shieldImpact.update(frame, frame.heatshieldDebris)
    this.shellImpact.update(frame, frame.backshellDebris)
    this.overlay.update(frame, this.body)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.overlay.dispose()
    this.kickup.dispose()
    this.bounce.dispose()
    this.noise.dispose()
    disposeModel(this.group)
    this.group.clear()
  }
}
