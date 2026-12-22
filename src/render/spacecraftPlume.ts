import * as THREE from 'three'
import { ATMOSPHERE } from '@/core/constants'
import { plumeExpansionFromDensity, plumeIgnition, plumeShockPitch, plumeShutdownFade } from './plume'

/** 喷口在原点，沿局部 −Y 喷射。包围柱用米计量，避免近地截短时把激波一起压扁。 */
export function createSpacecraftPlume(noise: THREE.DataTexture) {
  const geometry = new THREE.CylinderGeometry(1, 1, 1, 40).translate(0, -.5, 0)
  const plume = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: {
      uNoise: { value: noise }, power: { value: 0 }, time: { value: 0 }, span: { value: 1 },
      width: { value: 1 }, radius: { value: .24 }, slope: { value: 0 }, freeLength: { value: 1 },
      expansion: { value: 1 }, spacing: { value: 1 }, flash: { value: 0 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform float span, width;
      varying vec3 vPoint, vRay;
      void main() {
        vec3 extent = vec3(width, -span, width);
        vPoint = position * extent;
        vec4 mv = modelViewMatrix * vec4(position, 1.);
        vRay = (transpose(mat3(modelViewMatrix)) * mv.xyz) / extent;
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D uNoise;
      uniform float power, time, span, width, radius, slope, freeLength, expansion, spacing, flash;
      varying vec3 vPoint, vRay;
      void main() {
        #include <logdepthbuf_fragment>
        vec3 d = normalize(vRay);
        float a = dot(d.xz,d.xz), b = dot(d.xz,vPoint.xz);
        float c = dot(vPoint.xz,vPoint.xz) - width * width;
        float side = a < .000001 ? 100. : (sqrt(max(0.,b*b-a*c))-b)/a;
        float cap = (d.y < 0. ? vPoint.y : span - vPoint.y) / max(.00001,abs(d.y));
        float ds = max(0.,min(cap,side)) / 36.;
        float footprint = 2. * abs(d.y) * ds / spacing;
        float variance = .024 + .24 * footprint * footprint;
        vec3 light = vec3(0.);
        for (int i = 0; i < 36; i++) {
          vec3 p = vPoint + d * ((float(i) + .5) * ds);
          float t = p.y / freeLength;
          vec3 n = textureLod(uNoise, p.xz * .62 + vec2(p.y * .23 - time * 2., p.z * .18), 0.).rgb - .5;
          float jet = radius + slope * p.y;
          float r = length(p.xz + n.rg * t * jet * .29);
          float wave = abs(fract(p.y / spacing + .06 * n.r) - .5) * 2.;
          float crest = max(0., wave - .8);
          wave -= 2.5 * crest * crest;
          float diamond = abs(r / jet - .84 * wave);
          float feather = 1. - smoothstep(.48, 1.09, r / jet);
          float shock = exp(-diamond*diamond/variance) * inversesqrt(55.*variance) * feather
                      * smoothstep(.04,.2,t) * (1. - smoothstep(.35,.94,t)) * (1. - expansion);
          float core = 1. - smoothstep(.08,.72 + n.g * t,r / jet);
          float glow = exp(-2.4 * r * r / (jet*jet));
          vec3 hot = mix(vec3(38.,6.4,.12), vec3(16.,11.,6.4), expansion);
          vec3 heat = (hot * core + hot * .16 * glow) * exp(-4.2*t) * (.92 + .85 * n.b + flash);
          vec3 ion = vec3(.86,2.25,6.2) * shock + vec3(.37,.54,1.62) * glow * smoothstep(.08,.52,t);
          float envelope = 1. - smoothstep(.76,.98,length(p.xz) / width);
          light += (heat + ion) * envelope * ds * (1. - smoothstep(.1,1.,t)) * radius / jet;
        }
        gl_FragColor = vec4(min(light,vec3(12.)), sqrt(power));
      }`,
  }))
  plume.visible = false
  return plume
}

interface Burn {
  t: number
  throttle: number
  radius: number
  length: number
  densityKgM3?: number
  clearance?: number
  spread?: number
  ignitionS?: number
  cutoffS?: number
  cutoffThrottle?: number
}

/** 和回收火箭共用密度曲线及关机包络。真空无压缩波，火星按当地密度渐变。 */
export function updateSpacecraftPlume(plume: ReturnType<typeof createSpacecraftPlume>, burn: Burn) {
  const { t, radius, cutoffS, ignitionS, clearance = Infinity } = burn
  const residual = cutoffS !== undefined && t >= cutoffS && burn.throttle <= 0
  const fade = residual ? plumeShutdownFade(t - cutoffS) : 1
  const throttle = THREE.MathUtils.clamp(residual ? burn.cutoffThrottle ?? 1 : burn.throttle, 0, 1)
  const { ease, flash } = plumeIgnition(ignitionS === undefined ? Infinity : t - ignitionS, .16, .12)
  const power = throttle * fade * fade * (.12 + .88 * ease)
  const u = plume.material.uniforms
  u.power.value = power
  plume.visible = power > 0 && clearance > .001
  if (!plume.visible) return 0
  const expansion = plumeExpansionFromDensity((burn.densityKgM3 ?? 0) / ATMOSPHERE.seaLevelDensity)
  const slope = (burn.spread ?? 1) * (.063 + .28 * expansion)
  const freeLength = burn.length * (.32 + .68 * Math.sqrt(throttle)) * (.25 + .75 * fade)
    * (.16 + .84 * ease) * (.88 + .12 * expansion) * (1 + .022 * Math.sin(t * 48))
  const span = Math.min(freeLength, clearance)
  const width = (radius + slope * span) * 1.24
  plume.scale.set(width, span, width)
  u.width.value = width
  u.span.value = span
  u.radius.value = radius
  u.slope.value = slope
  u.time.value = t
  u.freeLength.value = freeLength
  u.expansion.value = expansion
  u.spacing.value = plumeShockPitch(radius, throttle, expansion)
  u.flash.value = flash
  return power
}
