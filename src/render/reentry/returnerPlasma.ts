import * as THREE from 'three'
import { createParticleBillboards, createRandom } from '../particles'
import { PLASMA_STREAM_GLSL, type ReentryAppearance } from '../reentryPlasma'

/** 气流坐标下 -Y 为驻点，+Y 为下游。仅激波前缘用球冠，尾流由互相错开的开放流带组成。 */
export function createReturnerPlasma() {
  const count = 48
  const { mesh: sparks, noise, positionSize, colorAlpha, reentryShape } = createParticleBillboards(count)
  const uniforms = { uNoise: { value: noise }, energy: { value: 0 }, warmth: { value: 0 }, time: { value: 0 } }
  const options = { uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true }

  const cap = new THREE.LatheGeometry([[0, -.78], [.33, -.73], [.55, -.62], [.71, -.46],
    [.82, -.23], [.89, .09]].map(([r, y]) => new THREE.Vector2(r, y)), 48)
  const mesh = new THREE.Mesh(cap, new THREE.ShaderMaterial({
    ...options,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform float energy;
      varying vec3 vPoint, vView, vNormalEye;
      void main() {
        vPoint = position;
        vPoint.y -= (1.0 - energy) * .105;
        vec4 mv = modelViewMatrix * vec4(vPoint, 1.);
        vView = mv.xyz;
        vNormalEye = normalMatrix * normal;
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D uNoise;
      uniform float time, energy, warmth;
      varying vec3 vPoint, vView, vNormalEye;
      void main() {
        #include <logdepthbuf_fragment>
        float facing = abs(dot(normalize(vNormalEye), normalize(vView)));
        vec4 eddy = texture2D(uNoise, vPoint.xz * .62 - vec2(.14, .07) * time);
        float head = 1.0 - smoothstep(-.61, .04, vPoint.y + (eddy.r - .5) * .17);
        float arc = smoothstep(.0, .32, facing) * (1.0 - smoothstep(.32, .83, facing));
        vec3 ion = mix(vec3(.55,.16,1.4), vec3(2.4,.28,.23), eddy.b);
        vec3 hot = mix(vec3(4.8,.52,.06), vec3(7.2,3.4,1.1), head * eddy.g);
        float density = head * (.045 + arc * (.18 + .64 * eddy.g)) * (.5 + eddy.a);
        gl_FragColor = vec4(mix(ion, hot, warmth), energy * density);
      }`,
  }))
  mesh.name = 'bow-shock'
  mesh.visible = false

  for (const sheath of [true, false]) {
    const strip = new THREE.PlaneGeometry(1, 1, 12, 1)
    const geometry = new THREE.InstancedBufferGeometry()
    geometry.setIndex(strip.index)
    geometry.setAttribute('position', strip.attributes.position)
    geometry.setAttribute('uv', strip.attributes.uv)
    geometry.instanceCount = sheath ? 8 : 12
    const layer = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      ...options,
      defines: { SHEATH: sheath ? 1 : 0, STRANDS: geometry.instanceCount },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        uniform sampler2D uNoise;
        uniform float energy, time;
        varying vec2 vUv;
        varying float seed, facing;
        void main() {
          float id = float(gl_InstanceID);
          seed = fract(id * .618034 + .17);
          vUv = uv;
          float x = uv.x;
          vec4 bend = texture2D(uNoise, vec2(seed, x * .36 - time * .26)) - .5;
          float angle = id * 2.0 * PI / float(STRANDS) + .25 * seed;
          vec2 radial = vec2(cos(angle), sin(angle));
          vec3 view = normalize(modelViewMatrix[3].xyz);
          facing = abs(dot(view, normalMatrix * vec3(radial.x, 0., radial.y)));
          #if SHEATH
            float distanceY = -.62 + x * (1.2 + energy * 1.6);
            float radius = .54 + .32 * (1.0 - exp(-x * 8.)) + x * .25 * bend.r;
            float width = .76;
          #else
            float distanceY = -.37 + x * (4.5 + 6. * energy) * (.72 + seed * .57);
            float radius = .71 + x * (.06 + 1.24 * bend.r + .53 * seed);
            float width = .54 + .32 * x;
          #endif
          vec2 p = radius * radial + vec2(-radial.y, radial.x) * (position.y * width + x * bend.g);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p.x, distanceY, p.y, 1.);
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        ${PLASMA_STREAM_GLSL}
        uniform float time, energy, warmth;
        varying vec2 vUv;
        varying float seed, facing;
        void main() {
          #include <logdepthbuf_fragment>
          float x = vUv.x;
          float edge = 1.0 - smoothstep(.0, .5, abs(vUv.y - .5));
          vec4 broad;
          float drift = time * (1.2 + seed * .43);
          vec2 stream = vec2(x * 1.24 - drift, vUv.y * .68 + seed * 4.);
          vec4 curl = texture2D(uNoise, vec2(stream.x * .9, stream.y * .27));
          stream.y += (curl.r - .5) * (.10 + .29 * x);
          float streak = plasmaStreak(stream, broad);
          vec3 ion = mix(vec3(.39,.09,1.25), vec3(1.8,.13,.33), broad.r);
          vec3 hot = mix(vec3(3.7,.35,.035), vec3(6.3,2.65,.89), streak * (1.0 - x));
          #if SHEATH
            float weight = smoothstep(.0,.12,x) * (1.0 - smoothstep(.12,.97,x));
            float opacity = weight * (.11 + .56 * streak);
          #else
            float weight = smoothstep(.0,.09,x) * pow(1.0 - smoothstep(.12,.99,x), 1.6);
            float opacity = weight * (.025 + .46 * streak * streak) * (.3 + 1.35 * curl.g);
          #endif
          vec3 tint = mix(ion, hot, warmth * (1.0 - smoothstep(.08,.94,x) * .84));
          // 流带侧向掠过视线时渐隐，避免折线轮廓。
          gl_FragColor = vec4(tint, opacity * edge * energy * smoothstep(.0, .29, facing));
        }`,
    }))
    layer.name = sheath ? 'plasma-sheath' : 'plasma-trail'
    layer.frustumCulled = false
    mesh.add(layer)
  }

  // 复用星舰的速度拉伸粒子，按绝对仿真时间取样，暂停、回拨和倍速不积累旧火星。
  const random = createRandom(0xce5)
  const grains = Array.from({ length: count }, (_, i) => {
    const a = random() * 2 * Math.PI
    const speed = 8 + random() * 11
    colorAlpha.setXYZW(i, 8.2, 2.1 + random() * 3, .45, 0)
    reentryShape.setXYZW(i, Math.cos(a), speed * .42, Math.sin(a), 1)
    return { x: Math.cos(a), z: Math.sin(a), speed, start: random(), life: .14 + random() * .31, size: .008 + random() * .016 }
  })
  sparks.name = 'ablation-sparks'
  sparks.material.blending = THREE.AdditiveBlending
  sparks.geometry.instanceCount = count
  mesh.add(sparks)

  function update(t: number, appearance: ReentryAppearance, strength: number) {
    uniforms.energy.value = strength
    uniforms.warmth.value = appearance.warmth
    uniforms.time.value = t
    mesh.visible = strength > .001
    sparks.visible = mesh.visible && appearance.ablation > .001
    if (!sparks.visible) return
    for (let i = 0; i < grains.length; i++) {
      const g = grains[i]
      const age = (t / g.life + g.start) % 1
      const r = .68 + age * (.24 + .6 * g.start)
      positionSize.setXYZW(i, r * g.x, -.31 + g.speed * age * g.life, r * g.z, g.size * (1 - .6 * age))
      colorAlpha.setW(i, Math.min(1, age * 12) * (1 - age) * appearance.ablation * strength)
    }
    positionSize.needsUpdate = colorAlpha.needsUpdate = true
  }
  return { mesh, uniforms, noise, update }
}
