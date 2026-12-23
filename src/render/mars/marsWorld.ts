import * as THREE from 'three'
import { MARS_BODY } from '@/core/bodies'
import { TIANWEN1_SPEC, UTOPIA_LZ, type MarsRenderFrame, type MarsTerrainField } from '@/core/mars'
import { makeRockTile, triangulateRockTile } from '../lunar/lunarTessellation'
import { createRandom } from '../particles'
import { tileableFbm } from '../textures'
import { MarsTextures } from './marsTextures'

const { degToRad, smoothstep, lerp } = THREE.MathUtils
const a = MARS_BODY.equatorialRadius + UTOPIA_LZ.elevation, b = MARS_BODY.polarRadius + UTOPIA_LZ.elevation
const latitude = degToRad(UTOPIA_LZ.latitude), sin = Math.sin(latitude), cos = Math.cos(latitude)
const equator = new THREE.Vector3(0, cos, sin)
export const MARS_AXIS = new THREE.Vector3(0, sin, -cos)
export const MARS_SINK_M = 16
const reduced = Math.atan2(b * sin, a * cos)
export const MARS_CENTER = equator.clone().multiplyScalar(-a * Math.cos(reduced))
  .addScaledVector(MARS_AXIS, -b * Math.sin(reduced))
MARS_CENTER.y -= MARS_SINK_M

const edge = 2048
const extents = [8, 16, 24, 32, 48, 64, 96, 160, 256, 512, 1024, edge]
const bounds = [...extents.map(x => -x).reverse(), 0, ...extents]

// 八棱岩体在 1 - 0.2d = 1.4(1-d) 处折坡；将顶点、棱线与坡脚作为约束插入 DEM。
// 地形高度仍全部取自原始场，避免独立石块模型与足垫/HDA 不一致。
function landingArea(terrain: MarsTerrainField, cx: number, cy: number) {
  const rocks = terrain.obstaclesIn(cx, cy, 73).filter(o => o.kind === 'BOULDER')
  const edges = rocks.flatMap(rock => {
    const corners = Array.from({ length: 8 }, (_, i) => {
      const angle = (i + .5) * Math.PI / 4 + (rock.azimuthRad ?? 0)
      const point = (r: number) => ({ x: Math.fround(rock.x + rock.radiusM * Math.cos(angle) * r),
        y: Math.fround(rock.y + rock.radiusM * Math.sin(angle) * r) })
      return { base: point(1), top: point(1 / 3), center: point(0) }
    })
    return corners.flatMap(({ base, top, center }, i) => {
      const next = corners[(i + 1) % 8]
      return [{ a: base, b: next.base }, { a: top, b: next.top }, { a: base, b: top }, { a: top, b: center }]
    })
  })
  const tiles = bounds.slice(1).map((y, j) => bounds.slice(1).map((x, i) => {
    const x0 = bounds[i], y0 = bounds[j]
    const range = Math.max(-x0, x, -y0, y)
    const step = range <= 32 ? .25 : range <= 48 ? .5 : range <= 96 ? 1 : range / 48
    const features = rocks.filter(o => o.x + o.radiusM >= cx + x0 && o.x - o.radiusM <= cx + x
      && o.y + o.radiusM >= cy + y0 && o.y - o.radiusM <= cy + y)
    return makeRockTile(cx + x0, cx + x, cy + y0, cy + y, step, edges, features)
  }))
  const positions: number[] = [], indices: number[] = []
  const boundary = new Set<number>(), columns = new Map<number, Map<number, number>>()
  for (const [j, row] of tiles.entries()) {
    for (const [i, tile] of row.entries()) {
      triangulateRockTile(tile, row[i - 1], row[i + 1], tiles[j - 1]?.[i], tiles[j + 1]?.[i], (x, y) => {
        let column = columns.get(x)
        if (!column) columns.set(x, column = new Map())
        const previous = column.get(y)
        if (previous !== undefined) return previous
        const id = positions.length / 3
        positions.push(x, terrain.heightAt(x, y), -y)
        column.set(y, id)
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) === edge) boundary.add(id)
        return id
      }, indices)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)).setIndex(indices)
  geometry.computeVertexNormals()
  const normal = geometry.getAttribute('normal')
  const border = [...boundary].map(i => {
    const position = new THREE.Vector3().fromBufferAttribute(geometry.getAttribute('position'), i)
    return { position, normal: new THREE.Vector3().fromBufferAttribute(normal, i),
      angle: Math.atan2(-position.z - cy, position.x - cx) }
  }).sort((p, q) => p.angle - q.angle)
  return { geometry, border, rocks }
}

// 从 DEM 同一圈浮点顶点接至椭球对跖点。使用约化纬度构造单位球切平面，最后沿极轴缩放。
function spheroid(border: ReturnType<typeof landingArea>['border'], cx: number, cy: number) {
  const count = border.length
  const rows = [0, 32, 96, 224, 480, 960, 1800, 3200, 5400, 8000, 12000, 18000, 26000, 36000]
  for (let d = 47000; d < Math.PI * a; d += d < 1.1e6 ? 12000 : 46000) rows.push(d)
  rows.push(Math.PI * a)
  const positions = new Float32Array(rows.length * count * 3), normals = new Float32Array(positions.length)
  const indices: number[] = [], p = new THREE.Vector3(), n = new THREE.Vector3()
  for (const [row, d] of rows.entries()) {
    for (const [i, start] of border.entries()) {
      const j = row * count + i, k = row * count + (i + 1) % count
      if (row < rows.length - 1) indices.push(j, j + count, k, k, j + count, k + count)
      if (!row) {
        start.position.toArray(positions, j * 3)
        start.normal.toArray(normals, j * 3)
        continue
      }
      const angle = lerp(start.angle, -Math.PI + i * Math.PI * 2 / count, smoothstep(d, 0, 24000))
      const radius = Math.hypot(start.position.x - cx, start.position.z + cy) + d
      const x = cx + radius * Math.cos(angle), y = cy + radius * Math.sin(angle)
      const arc = Math.min(Math.PI, Math.hypot(x, y) / a)
      const bearing = Math.atan2(y, x), along = Math.cos(arc), north = Math.sin(arc) * Math.sin(bearing)
      const east = Math.sin(arc) * Math.cos(bearing)
      const r = along * Math.cos(reduced) - north * Math.sin(reduced)
      const z = along * Math.sin(reduced) + north * Math.cos(reduced)
      p.copy(MARS_CENTER).addScaledVector(equator, a * r).addScaledVector(MARS_AXIS, b * z).setX(a * east)
      n.copy(equator).multiplyScalar(r).addScaledVector(MARS_AXIS, z * a / b).setX(east).normalize()
      const blend = smoothstep(d, 0, 2200)
      if (blend < 1) {
        p.y = lerp(start.position.y, p.y, blend)
        n.lerp(start.normal, 1 - blend).normalize()
      }
      // 仅在可拾取 DEM 外生成两道错落的侵蚀坑缘，地平线在赭色尘霾中分层。
      if (d < 10000) {
        const u = angle / (2 * Math.PI)
        const ridge = tileableFbm(u, .31, 9, 5, 45)
        const far = tileableFbm(u, .71, 7, 5, 82)
        const ramp = smoothstep(d, 0, 320)
        const crag = tileableFbm(u, d / 19000, 39, 3, 19)
        const height = ramp * ((10 + 180 * ridge ** 2 * (.22 + 1.45 * crag)) * Math.exp(-(((d - 500 - 680 * ridge) / 490) ** 2))
          + (28 + 404 * far ** 2 * (.48 + crag)) * Math.exp(-(((d - 2150 - 2200 * far) / 1250) ** 2)))
        p.y += height
      }
      p.toArray(positions, j * 3)
      n.toArray(normals, j * 3)
    }
  }
  const geometry = new THREE.BufferGeometry().setIndex(indices).setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.computeVertexNormals()
  const normal = geometry.getAttribute('normal')
  for (let i = 0; i < normal.count; i++) {
    if (i >= count && rows[Math.floor(i / count)] < 10000) continue
    normal.setXYZ(i, normals[3 * i], normals[3 * i + 1], normals[3 * i + 2])
  }
  return geometry
}

function groundMaterial(textures: MarsTextures, dust: THREE.IUniform<number>) {
  const material = new THREE.MeshStandardMaterial({ ...textures.regolith })
  const planet = textures.planet, basins = textures.basins
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, {
      globeAlbedo: { value: planet.map }, globeNormal: { value: planet.normalMap }, globeData: { value: planet.roughnessMap },
      impactAtlas: { value: basins }, polarAxis: { value: MARS_AXIS }, equatorAxis: { value: equator }, dust,
    })
    const varyings = 'varying vec3 marsPoint, marsNormal;\n'
    shader.vertexShader = varyings + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      marsPoint = position;
      marsNormal = normal;
    `)
    shader.fragmentShader = varyings + `
      uniform sampler2D globeAlbedo, globeNormal, globeData, impactAtlas;
      uniform vec3 polarAxis, equatorAxis;
      uniform float dust;
      // 经度在日期变更线跳变 ±1，导数应走周期内最短弧，否则接缝处会选中最粗 mip。
      vec4 spherical(sampler2D atlas, vec2 st) {
        vec2 dx = dFdx(st), dy = dFdy(st);
        dx.x -= round(dx.x);
        dy.x -= round(dy.x);
        return textureGrad(atlas, st, dx, dy);
      }
    ` + shader.fragmentShader.replace('#include <map_fragment>', `
      vec3 geometric = normalize(marsNormal);
      float radius = length(marsPoint);
      float globe = smoothstep(3600., 28000., radius);
      vec3 w = pow(abs(geometric), vec3(5.));
      w /= dot(w, vec3(1.));
      vec3 p = marsPoint / 3.75;
      vec2 plain = p.xz;
      // 非共度旋转尺度与风向域扭曲，保持低空沙纹、远景风蚀和盆地层次。
      mat2 rot = mat2(.752, -.659, .659, .752);
      vec2 drift = vec2(texture2D(roughnessMap, rot * plain / 31.).b, texture2D(roughnessMap, plain / 17.21).b) - .5;
      plain += .59 * drift;
      vec3 base = texture2D(map, plain).rgb * w.y
                + texture2D(map, p.yz).rgb * w.x + texture2D(map, p.xy).rgb * w.z;
      vec2 macro = rot * plain / 13.67;
      vec2 basin = rot * macro / 37.1;
      float strata = texture2D(roughnessMap, basin).b * .57
                   + texture2D(roughnessMap, rot * basin / 9.23).b * .43;
      float soil = texture2D(roughnessMap, macro).b - .5;
      vec3 ancient = texture2D(impactAtlas, marsPoint.xz / 438700. + vec2(.17,.56)).rgb - 128./255.;
      vec3 old = texture2D(impactAtlas, rot * marsPoint.xz / 63460. + vec2(.63,.92)).rgb - 128./255.;
      vec3 young = texture2D(impactAtlas, marsPoint.xz / 7421. + vec2(.41,.68)).rgb - 128./255.;
      vec3 impact = (.79 * ancient + .68 * vec3(transpose(rot) * old.xy, old.z) + .52 * young)
                    * smoothstep(240., 1800., radius);
      float ejecta = impact.z;
      base *= max(.36, 1. + soil * .72 + (strata - .5) * 1.56 + drift.x * .56 + ejecta * 1.55);
      // 岩面用陡坡及三角面法线识别，顶面也保留覆尘。
      vec3 facet = normalize(cross(dFdx(marsPoint), dFdy(marsPoint)));
      float rock = (1. - smoothstep(.73, .986, min(geometric.y, facet.y))) * (1. - globe);
      vec2 outcrop = mat2(.89, .46, -.46, .89) * (p.xz + vec2(.21,-1.53) * p.y);
      float mineral = texture2D(roughnessMap, outcrop * 3.4).b - .5;
      float crack = abs(texture2D(roughnessMap, outcrop * .96 + mineral * .038).b - .49);
      vec3 basalt = mix(vec3(.061,.050,.046),vec3(.206,.101,.049),smoothstep(-.22,.34,soil + drift.y));
      basalt *= max(.28, 1.06 + 1.54 * mineral + drift.x) * (.63 + .48 * smoothstep(.006,.04,crack));
      vec3 local = mix(base, basalt, rock * .975);
      float distanceHaze = smoothstep(75., 2900., length(vViewPosition)) * (1. - smoothstep(2700., 10000., vViewPosition.z));
      local = mix(local, vec3(.32, .147, .092) * (1.03 + strata - .5), distanceHaze * .54);
      float longitude = atan(geometric.x, dot(geometric, equatorAxis)) + ${degToRad(UTOPIA_LZ.longitude)};
      vec2 st = vec2(.5 + longitude / (2. * PI), .5 + asin(clamp(dot(geometric, polarAxis), -1., 1.)) / PI);
      vec3 globalColor = spherical(globeAlbedo, st).rgb;
      vec3 globeSlope = spherical(globeNormal, st).xyz * 2. - 1.;
      float planetRoughness = spherical(globeData, st).g;
      diffuseColor.rgb *= mix(local, globalColor * max(.54, 1. + 1.15 * ejecta + .46 * (strata - .5)), globe);
    `).replace('#include <roughnessmap_fragment>', `
      float roughnessFactor = mix(texture2D(roughnessMap, plain).g - .22 * rock, planetRoughness, globe);
    `).replace('#include <normal_fragment_maps>', `
      vec2 xSlope = texture2D(normalMap, p.yz).rg * 2. - 1.;
      vec2 ySlope = texture2D(normalMap, plain).rg * 2. - 1.;
      vec2 zSlope = texture2D(normalMap, p.xy).rg * 2. - 1.;
      vec3 slope = w.x * vec3(0., xSlope) + w.y * vec3(ySlope.x, 0., ySlope.y) + w.z * vec3(zSlope, 0.);
      vec3 east = normalize(cross(polarAxis, geometric) + vec3(1.e-6,0.,0.));
      vec3 north = cross(geometric, east);
      vec3 relief = mix(geometric, facet, rock * .83) + mix(.53, .92, rock) * slope;
      vec3 highland = geometric + .46 * (east * globeSlope.x + north * globeSlope.y);
      vec3 lit = mix(relief, highland, globe) + 1.13 * vec3(impact.x, 0., impact.y);
      normal = normalize(mat3(viewMatrix) * lit);
    `).replace('#include <opaque_fragment>', `
      // 只在远眺时叠加薄尘掠射反光，太阳照亮的一侧更明显。
      vec3 viewNormal = mat3(viewMatrix) * geometric;
      float fresnel = 1. - max(0., dot(viewNormal, normalize(vViewPosition)));
      float shine = .12;
      #if NUM_DIR_LIGHTS > 0
        shine += .88 * smoothstep(-.18, .37, dot(viewNormal, directionalLights[0].direction));
      #endif
      outgoingLight += vec3(1., .47, .27) * pow(max(0., fresnel), 4.)
        * smoothstep(5000., 95000., length(vViewPosition)) * (.40 + .38 * dust) * shine;
      #include <opaque_fragment>
    `)
  }
  return material
}

function basaltGravel() {
  const geometry = new THREE.DodecahedronGeometry(1)
  const p = geometry.getAttribute('position')
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    const f = .89 + .15 * Math.sin(4 * x + 2 * y - 6 * z)
    p.setXYZ(i, x * f + y * .18, y * f, z * f - x * .13)
  }
  geometry.computeVertexNormals()
  const pebbles = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ roughness: .88, flatShading: true }), 9000)
  pebbles.name = 'utopia-basalt-gravel'
  pebbles.castShadow = pebbles.receiveShadow = true
  return pebbles
}

function wheelTrack() {
  const material = new THREE.MeshStandardMaterial({ color: 0x71361d, roughness: .89,
    side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 })
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec2 rut;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      rut = uv;
    `)
    shader.fragmentShader = 'varying vec2 rut;\n' + shader.fragmentShader.replace('#include <map_fragment>', `
      float u = abs(rut.x - .5);
      float pitch = ${2 * Math.PI * TIANWEN1_SPEC.rover.wheelRadiusM / 22};
      float v = abs(fract(rut.y / pitch + .3 * u) - .5);
      float tread = 1. - smoothstep(.04, .21 + fwidth(v), v);
      diffuseColor.rgb *= 1.65 - .78 * tread + .52 * smoothstep(.38, .49, u);
    `)
  }
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material)
  mesh.name = 'zhurong-dual-tracks'
  mesh.visible = false
  mesh.receiveShadow = true
  return mesh
}

export class MarsWorld {
  readonly group = new THREE.Group()
  private readonly textures = new MarsTextures()
  private readonly dust = { value: .25 }
  private readonly ground = groundMaterial(this.textures, this.dust)
  readonly groundMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.ground)
  readonly globe = new THREE.Mesh(new THREE.BufferGeometry(), this.ground)
  readonly pebbles = basaltGravel()
  readonly tracks = wheelTrack()
  predictedTarget?: MarsRenderFrame['coarseTarget']
  private cx = 0
  private cy = 0
  private disposed = false
  private previousTracks: MarsRenderFrame['rover']['tracks'] = []

  constructor(private readonly terrain: MarsTerrainField) {
    this.group.name = 'mars-world'
    this.groundMesh.name = 'utopia-landing-dem'
    this.groundMesh.castShadow = this.groundMesh.receiveShadow = true
    this.globe.name = 'mars-spheroid'
    this.group.add(this.groundMesh, this.globe, this.pebbles, this.tracks)
    this.centerOn(0, 0)
  }

  private centerOn(cx: number, cy: number) {
    this.cx = cx
    this.cy = cy
    const { geometry, border, rocks } = landingArea(this.terrain, cx, cy)
    // HDA 共享这一几何对象，即使入口偏差导致粗选址偏离标称点也保留对象身份。
    this.groundMesh.geometry.dispose()
    this.groundMesh.geometry.setIndex(geometry.index)
    this.groundMesh.geometry.attributes = geometry.attributes
    this.groundMesh.geometry.computeBoundingSphere()
    this.globe.geometry.dispose()
    this.globe.geometry = spheroid(border, cx, cy)
    const random = createRandom(20210515), pose = new THREE.Object3D(), shade = new THREE.Color(), rust = new THREE.Color(0xa56849)
    for (let i = 0; i < 2500; i++) {
      const r = 37 * random() ** .68, angle = random() * 2 * Math.PI
      const x = cx + Math.cos(angle) * r, y = cy + Math.sin(angle) * r
      pose.position.set(x, this.terrain.heightAt(x, y), -y)
      const size = .009 + .067 * random() ** 3
      pose.scale.set(size, size * (.36 + .36 * random()), size * (.47 + .5 * random()))
      pose.rotation.set(.58 * random(), 6.28 * random(), .4 * random())
      pose.updateMatrix()
      this.pebbles.setMatrixAt(i, pose.matrix)
      this.pebbles.setColorAt(i, shade.setHex(0x50423d).lerp(rust, random() ** 2))
    }
    // 玄武岩破碎面和坡脚角砾都锚在实测表面。主体岩块仍由原始 DEM 参与拾取和接触。
    let count = 2500
    for (const rock of rocks) {
      const angle = random() * 2 * Math.PI, shadeMix = random() ** 2
      const capCount = random() < .46 ? 1 : 2
      const chunks = 9 + Math.floor(random() * 9)
      for (let j = 0; j < chunks && count < this.pebbles.instanceMatrix.count; j++) {
        const cap = j < capCount, flank = j < 6
        const theta = angle + (flank ? 2.4 * j : (random() - .5) * 4.2)
        const r = rock.radiusM * (cap ? .16 : flank ? .42 + random() * .38 : .77 + random() * .92)
        const x = rock.x + r * Math.cos(theta), y = rock.y + r * Math.sin(theta)
        const scale = rock.radiusM * (cap ? .23 + .13 * random() : flank ? .26 + .25 * random() : .07 + .24 * random())
        pose.scale.set(scale * (.64 + .81 * random()), scale * (cap ? .36 : .82), scale * (.54 + .49 * random()))
        pose.position.set(x, this.terrain.heightAt(x, y) - scale * (cap ? .27 : .19), -y)
        pose.rotation.set(random() * .63, theta, cap ? random() * .54 : -.34 - .77 * random(), 'YZX')
        pose.updateMatrix()
        this.pebbles.setMatrixAt(count, pose.matrix)
        this.pebbles.setColorAt(count++, shade.setHex(0x4e4039).lerp(rust, .49 * shadeMix + .51 * random()))
      }
    }
    this.pebbles.count = count
    this.pebbles.instanceMatrix.needsUpdate = this.pebbles.instanceColor!.needsUpdate = true
    this.pebbles.computeBoundingSphere()
  }

  update(frame: MarsRenderFrame) {
    this.dust.value = frame.dustOpacity
    // 首帧用任务预演的粗选点铺设精细地形，实飞改选其他网格时仍会重建。
    const center = frame.coarseTarget ?? (frame.altitudeAglM < 140 ? frame.positionEnu : this.predictedTarget)
    const cx = center ? Math.round(center.x / 32) * 32 : 0, cy = center ? Math.round(center.y / 32) * 32 : 0
    if (cx !== this.cx || cy !== this.cy) this.centerOn(cx, cy)
    this.pebbles.visible = frame.altitudeAglM < 320
    const path = frame.rover.tracks, previous = this.previousTracks
    this.tracks.visible = path.length > 1
    if (path.length === previous.length && path.every((p, i) => p === previous[i])) return
    this.previousTracks = path.slice()
    if (path.length < 2) return
    const geometry = this.tracks.geometry
    if (!geometry.index || geometry.index.count < (path.length - 1) * 12) {
      geometry.dispose()
      const capacity = Math.max(128, path.length * 2)
      const indices: number[] = []
      for (let i = 0; i < capacity - 1; i++) {
        for (const j of [i * 4, i * 4 + 2]) indices.push(j, j + 4, j + 1, j + 1, j + 4, j + 5)
      }
      geometry.setIndex(indices).setDrawRange(0, 0)
      for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]] as const) {
        geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(capacity * 4 * size), size).setUsage(THREE.DynamicDrawUsage))
      }
    }
    const { position, normal, uv } = geometry.attributes
    const append = previous.length >= 2 && previous.length < path.length
      && previous.every((point, i) => point === path[i]) && geometry.drawRange.count === (previous.length - 1) * 12
    const begin = append ? previous.length : 0, last = 4 * begin - 1
    let travel = append ? uv.getY(last) : 0
    for (let i = begin; i < path.length; i++) {
      const point = path[i]
      // 用车轴方向而非相邻采样点的速度方向，倒车与原地调头时两道车辙仍连续。
      const dx = Math.cos(point.yawRad), dy = Math.sin(point.yawRad)
      if (i) {
        const previous = path[i - 1]
        travel += Math.hypot(point.x - previous.x, point.y - previous.y,
          (point.yawRad - previous.yawRad) * TIANWEN1_SPEC.rover.trackWidthM / 2)
      }
      for (let j = 0; j < 4; j++) {
        const offset = (j < 2 ? -.5 : .5) * TIANWEN1_SPEC.rover.trackWidthM + (j % 2 ? .08 : -.08)
        const x = point.x - dy * offset, y = point.y + dx * offset, k = i * 4 + j
        const n = this.terrain.normalAt(x, y)
        position.setXYZ(k, x, this.terrain.heightAt(x, y) + .008, -y)
        normal.setXYZ(k, n.x, n.z, -n.y)
        uv.setXY(k, j % 2, travel)
      }
    }
    for (const attribute of [position, normal, uv]) {
      if (attribute instanceof THREE.BufferAttribute) {
        attribute.clearUpdateRanges()
        attribute.addUpdateRange(begin * 4 * attribute.itemSize, (path.length - begin) * 4 * attribute.itemSize)
      }
      attribute.needsUpdate = true
    }
    geometry.setDrawRange(0, (path.length - 1) * 12)
    geometry.computeBoundingSphere()
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    for (const mesh of [this.groundMesh, this.globe, this.pebbles, this.tracks]) mesh.geometry.dispose()
    this.pebbles.dispose()
    this.pebbles.material.dispose()
    this.tracks.material.dispose()
    this.ground.dispose()
    this.textures.dispose()
    this.group.clear()
    this.group.removeFromParent()
  }
}
