import * as THREE from 'three'
import { MARS_BODY } from '@/core/bodies'
import { UTOPIA_LZ, type MarsRenderFrame } from '@/core/mars'
import { WORLD_OFFSET_UNIFORM } from '../floatingOrigin'
import { MARS_AXIS, MARS_CENTER } from './marsWorld'

export const MARS_SUN = new THREE.Vector3(.82, .71, .31).normalize()
const { equatorialRadius: a, polarRadius: b } = MARS_BODY
const datum = UTOPIA_LZ.elevation
const { smoothstep } = THREE.MathUtils

// 沿极轴拉伸到球壳空间，地面与椭球的切点、低空地平线都与全球网格重合。
function atmosphereSpace(p: THREE.Vector3) {
  return p.addScaledVector(MARS_AXIS, p.dot(MARS_AXIS) * (a - b) / (b + datum)).multiplyScalar(a / (a + datum))
}

const scattering = /* glsl */ `
varying vec3 ray;
uniform vec3 eye, sun, pole;
uniform float dust;
const float R = ${a / 1000};
const float top = R + 120.;
const vec2 H = vec2(10.8, 11.4);
const vec3 gas = vec3(.00008, .00019, .00048);

float phaseHG(float mu, float g) {
  return .07957747 * (1. - g*g) / pow(1. + g*g - 2.*g*mu, 1.5);
}

vec3 scatter(vec3 d, float mu, out vec3 through, out bool ground) {
  float tangent = -dot(eye,d);
  float impact = length(cross(eye,d));
  ground = tangent > 0. && impact < R;
  through = vec3(1.);
  if (impact >= top) return vec3(0.);
  float chord = sqrt((top-impact)*(top+impact));
  float start = max(0., tangent-chord);
  float end = tangent+chord;
  if (ground) end = tangent-sqrt(max(0., (R-impact)*(R+impact)));
  if (end <= start) return vec3(0.);

  // 在最近点两侧二次分布采样，避免从轨道俯瞰时跨过整层低空尘埃。
  float nearT = clamp(tangent,start,end);
  float u = -sqrt(nearT-start);
  float stepU = (sqrt(end-nearT)-u)/12.;
  float k = (.28 + .83*dust)/H.x;
  vec3 extinction = k * vec3(.91,1.,1.13);
  float rayleigh = .0596831*(1.+mu*mu);
  float mie = .76*phaseHG(mu,.41) + .24*phaseHG(mu,.79);
  vec3 light = vec3(0.);
  for (int i=0; i<12; ++i) {
    float lo = u*abs(u);
    u += stepU;
    float hi = u*abs(u);
    vec3 p = eye + d*(nearT + .5*(lo+hi));
    float r = length(p), h = max(0., r-R);
    vec2 density = exp(-h/H);
    vec3 loss = density.x*extinction + density.y*gas;
    float cosZ = dot(p,sun)/r;
    float horizon = sqrt(h*(r+R))/r;
    float lit = smoothstep(-.016,.025,cosZ+horizon);
    float slant = 1./sqrt(max(cosZ,0.)*max(cosZ,0.)+.0028);
    vec3 direct = lit * exp(-slant*(extinction*density.x*H.x + gas*density.y*H.y));
    vec3 albedo = vec3(.98,.57,.29);
    vec3 source = k*density.x*mie*albedo + gas*density.y*rayleigh;
    vec3 transmit = exp(-loss*(hi-lo));
    light += through * direct * source * (1.-transmit) / max(loss,vec3(1e-9));
    through *= transmit;
  }
  // 高空稀薄切线光偏青，近地前向小角散射在日轮外形成冷色晕。
  float air = 1.-through.g;
  vec3 warm = vec3(1.38,.96,.68)*(1.-exp(-light*29.));
  float limb = smoothstep(18.,42.,impact-R)*smoothstep(35.,90.,length(eye)-R);
  warm = mix(warm,vec3(.45,.82,.96)*air,limb*.67);
  float halo = smoothstep(.948,1.,mu)*air;
  return mix(warm, vec3(.48,.74,.97) * (1.-exp(-light.g*22.)), min(1.,halo*1.45))
       + vec3(.22,.39,.63)*halo*exp(-105.*(1.-mu));
}

float hash(vec3 p) {
  p = fract(p*vec3(.1031,.11369,.13787));
  p += dot(p,p.yxz+19.19);
  return fract((p.x+p.y)*p.z);
}

void main() {
  vec3 v = normalize(ray);
  vec3 d = normalize(v + pole * dot(pole,v) * ${(a - b) / (b + datum)});
  float mu = clamp(dot(d,sun),-1.,1.);
  vec3 through;
  bool ground;
  vec3 color = scatter(d,mu,through,ground);
  vec3 cell = v*320.;
  vec3 k = floor(cell);
  vec3 seed = vec3(hash(k),hash(k+4.7),hash(k+19.3));
  float pixel = clamp(length(fwidth(cell)),.07,.36);
  float star = 1.-smoothstep(pixel*.18,pixel,length(fract(cell)-.22-.56*seed));
  float angle = length(cross(d,sun));
  float edge = max(.00004, fwidth(angle)*.75) + .0025*dust*(1.-through.r);
  float disc = (1.-smoothstep(.00305-edge,.00305+edge,angle))*step(0.,mu);
  if (!ground) {
    float space = smoothstep(19.,68.,length(eye)-R);
    float points = step(.996,hash(k+38.2))*star*(.18+2.4*pow(seed.z,6.));
    color += through * (vec3(.0012,.002,.0048)+space*mix(vec3(.65,.77,1.),vec3(1.,.89,.71),seed.x)*points);
    color += vec3(13.,12.1,11.4)*through*disc;
  }
  gl_FragColor = vec4(color,1.);
}`

export function marsLighting(altitudeM: number, dustOpacity: number, sunCosine = 0) {
  const low = Math.exp(-Math.max(0, altitudeM) / 10800)
  const haze = dustOpacity * low
  // 远景雾色取同一 Mie 相函数在近水平光路上的饱和值，向阳侧更亮。
  const phase = (g: number) => .07957747 * (1 - g * g) / (1 + g * g - 2 * g * sunCosine) ** 1.5
  const mie = 29 * (.76 * phase(.41) + .24 * phase(.79))
  const opticalDepth = (.28 + .83 * dustOpacity) * low / MARS_SUN.y
  const fog = (loss: number, albedo: number) => 1 - Math.exp(-mie * albedo * Math.exp(-opticalDepth * loss) / loss)
  return {
    sunIntensity: 3.85 - .35 * low - 1.47 * haze,
    skyIntensity: .14 + .43 * low + .42 * haze,
    environment: .37 + .28 * low,
    fogDensity: Math.min((.000132 + .00052 * dustOpacity) * low * (.56 + .44 * low), (.24 + .41 * dustOpacity) / Math.max(1, altitudeM)),
    fogColor: new THREE.Color(1.38 * fog(.91, .98), .96 * fog(1, .57), .68 * fog(1.13, .29)),
  }
}

export class MarsSkyAtmosphere {
  private readonly sight = new THREE.Vector3()
  private readonly uniforms = {
    eye: { value: new THREE.Vector3() }, pole: { value: MARS_AXIS },
    sun: { value: atmosphereSpace(MARS_SUN.clone()).normalize() }, dust: { value: .25 },
    inverseProjection: { value: new THREE.Matrix4() },
  }
  readonly object = new THREE.Mesh(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0], 3)),
    new THREE.ShaderMaterial({
      uniforms: this.uniforms, depthFunc: THREE.EqualDepth, depthWrite: false, toneMapped: false,
      vertexShader: /* glsl */ `
        varying vec3 ray;
        uniform mat4 inverseProjection;
        void main() {
          ray = transpose(mat3(viewMatrix)) * (inverseProjection * vec4(position.xy,0.,1.)).xyz;
          gl_Position = vec4(position.xy,1.,1.);
        }`,
      fragmentShader: scattering,
    }),
  )
  readonly reflections: THREE.DataTexture

  constructor() {
    this.object.frustumCulled = false
    this.object.renderOrder = 10000
    this.object.name = 'mars-atmosphere'
    // 金箔、轮毂与电池板的天空反射。地平线暖亮，地面反射较暗。
    const pixels = new Uint8Array(128 * 64 * 4)
    for (let y = 0; y < 64; y++) {
      const h = Math.sin(Math.PI * ((y + .5) / 64 - .5))
      for (let x = 0; x < 128; x++) {
        const lon = 2 * Math.PI * ((x + .5) / 128 - .5)
        const sunward = .5 + .5 * (MARS_SUN.x * Math.cos(lon) + MARS_SUN.z * Math.sin(lon))
        const tone = (.65 + .35 * sunward) * (h > 0 ? 198 - 128 * Math.sqrt(h) : 76 + 38 * h)
        const warm = smoothstep(h, -.08, .15)
        pixels.set([tone, tone * (.39 + .34 * warm), tone * (.17 + .35 * warm), 255], (y * 128 + x) * 4)
      }
    }
    this.reflections = new THREE.DataTexture(pixels, 128, 64)
    this.reflections.mapping = THREE.EquirectangularReflectionMapping
    this.reflections.minFilter = this.reflections.magFilter = THREE.LinearFilter
    this.reflections.needsUpdate = true
  }

  update(camera: THREE.Camera, frame: Pick<MarsRenderFrame, 'dustOpacity'>) {
    const p = camera.getWorldPosition(this.uniforms.eye.value).add(WORLD_OFFSET_UNIFORM.value).sub(MARS_CENTER)
    atmosphereSpace(p).multiplyScalar(.001)
    this.uniforms.inverseProjection.value.copy(camera.projectionMatrixInverse)
    this.uniforms.dust.value = frame.dustOpacity
    const horizon = camera.getWorldDirection(this.sight).setY(0).normalize()
    return marsLighting(p.length() * 1000 - a, frame.dustOpacity, horizon.dot(MARS_SUN))
  }

  dispose() {
    this.object.removeFromParent()
    this.object.geometry.dispose()
    this.object.material.dispose()
    this.reflections.dispose()
  }
}
