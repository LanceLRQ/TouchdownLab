import * as THREE from 'three'
import { TIANWEN1_SPEC, type MarsRenderFrame, type MarsTerrainField } from '@/core/mars'
import { enuToThreeVector3 } from '../adapters'
import { LCAM_ORIGIN } from './tianwen1Model'

const tau = 2 * Math.PI
const amber = new THREE.Color(2.8, 1.32, .03)
const cyan = new THREE.Color(.04, 1.7, 1.45)

/** 在 DEM 上重绘安全栅格，保留岩石的真实棱面和轮廓。几何仍由 MarsWorld 持有。 */
function heatmap(ground: THREE.Mesh) {
  const uniforms = {
    cells: { value: null as THREE.DataTexture | null },
    origin: { value: new THREE.Vector2() }, shape: { value: new THREE.Vector2() },
    spacing: { value: 1 }, opacity: { value: .5 },
  }
  const sheet = new THREE.Mesh(ground.geometry, new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform vec2 origin;
      uniform float spacing;
      varying vec2 cell;
      void main() {
        cell = (vec2(position.x, -position.z) - origin) / spacing;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      varying vec2 cell;
      uniform sampler2D cells;
      uniform vec2 shape;
      uniform float spacing, opacity;
      void main() {
        vec2 texel = (cell + .5) / shape;
        vec2 grid = cell / max(1., round(2. / spacing));
        vec2 px = max(fwidth(grid), vec2(.0001));
        vec2 line = (1. - smoothstep(vec2(0.), vec2(1.), abs(fract(grid + .5) - .5) / px))
            * (1. - smoothstep(vec2(.14), vec2(.45), px));
        if (any(greaterThan(abs(texel - .5), vec2(.5)))) discard;
        #include <logdepthbuf_fragment>
        #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
          gl_FragDepth = max(0., gl_FragDepth - 2. / 16777216.);
        #endif
        vec3 hazard = texture2D(cells, texel).rgb;
        gl_FragColor = vec4(mix(hazard, vec3(.63,.88,1.), .33 * max(line.x,line.y)), opacity);
      }`,
  }))
  sheet.name = 'mars-hazard-heatmap'
  sheet.renderOrder = -1
  let previous: MarsRenderFrame['hazardMap'] | MarsRenderFrame['coarseMap']
  function update(frame: MarsRenderFrame) {
    const map = frame.hazardMap ?? frame.coarseMap
    uniforms.opacity.value = .5 * THREE.MathUtils.smoothstep(frame.altitudeAglM, 3, 26)
    sheet.visible = !!map && !frame.touchdown && uniforms.opacity.value > 0
    if (!map || !sheet.visible) return
    sheet.geometry = ground.geometry
    if (previous === map) return
    previous = map
    const { width, height, originX, originY, spacingM, safe } = map
    const pixels = new Uint8Array(width * height * 4)
    for (let i = 0; i < safe.length; i++) {
      const marginal = 'marginM' in map && map.marginM[i] < TIANWEN1_SPEC.footpadRadiusM
      pixels.set(!safe[i] ? [248, 13, 8, 255] : marginal ? [249, 121, 6, 255] : [3, 207, 113, 255], 4 * i)
    }
    uniforms.origin.value.set(originX, originY)
    uniforms.shape.value.set(width, height)
    uniforms.spacing.value = spacingM
    uniforms.cells.value?.dispose()
    uniforms.cells.value = new THREE.DataTexture(pixels, width, height)
    uniforms.cells.value.needsUpdate = true
  }
  return { sheet, update, dispose() {
    uniforms.cells.value?.dispose()
    sheet.material.dispose()
    sheet.removeFromParent()
  } }
}

/** 固定宽度的环带随地面起伏，四脚和中心圈在近景仍保持可读。 */
function groundRing(name: string, color: THREE.Color, segments = 64) {
  const geometry = new THREE.RingGeometry(.5, 1, segments)
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, fog: false,
  }))
  mesh.name = name
  mesh.renderOrder = color === amber ? 7 : 6
  let lastRadius = 0
  function place(terrain: MarsTerrainField, x: number, y: number, radius: number, width: number) {
    if (mesh.position.x === x && mesh.position.z === -y && lastRadius === radius) return
    lastRadius = radius
    mesh.position.set(x, 0, -y)
    const p = geometry.attributes.position
    for (let i = 0; i < p.count; i++) {
      const a = tau * (i % (segments + 1)) / segments
      const r = radius + (i > segments ? .5 : -.5) * width
      const dx = r * Math.cos(a), dy = r * Math.sin(a)
      p.setXYZ(i, dx, terrain.heightAt(x + dx, y + dy) + .035, -dy)
    }
    p.needsUpdate = true
    geometry.computeBoundingSphere()
  }
  return { mesh, place }
}

function laserScan() {
  const count = 65
  const positions = new THREE.BufferAttribute(new Float32Array((5 + 2 * count) * 3), 3).setUsage(THREE.DynamicDrawUsage)
  const group = new THREE.Group()
  const fan: number[] = [], stripe: number[] = []
  for (let i = 5; i < 5 + count - 1; i++) {
    fan.push(0, i, i + 1)
    stripe.push(i, i + 1, i + count, i + count, i + 1, i + count + 1)
  }
  for (const [name, triangles, opacity] of [
    ['cone', [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1], .055], ['sweep', fan, .2], ['returns', stripe, .9],
  ] as const) {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', positions).setIndex([...triangles]),
      new THREE.MeshBasicMaterial({ color: cyan, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide,
        forceSinglePass: true, blending: THREE.AdditiveBlending }))
    mesh.name = 'mars-lidar-' + name
    mesh.frustumCulled = false
    group.add(mesh)
  }
  const tip = new THREE.Vector3()
  function update(frame: MarsRenderFrame, terrain: MarsTerrainField, body: THREE.Group) {
    group.visible = frame.phase === 'HOVER_HDA' && frame.scanProgress < 1
    if (!group.visible) return
    tip.copy(LCAM_ORIGIN).applyQuaternion(body.quaternion).add(body.position)
    positions.setXYZ(0, tip.x, tip.y, tip.z)
    const { x, y } = frame.positionEnu
    // 50 × 50 m 的地固扫描窗。扇面扫过的光条与地形同采样。
    for (let i = 0; i < positions.count - 1; i++) {
      const east = x + (i < 4 ? (i === 0 || i === 3 ? -25 : 25) : 50 * ((i - 4) % count) / (count - 1) - 25)
      const north = y + (i < 4 ? (i < 2 ? -25 : 25) : 50 * frame.scanProgress - 25 - (i < 4 + count ? 0 : .38))
      positions.setXYZ(1 + i, east, terrain.heightAt(east, north) + .09, -north)
    }
    positions.needsUpdate = true
  }
  return { group, update }
}

export function createMarsHda(terrain: MarsTerrainField, ground: THREE.Mesh) {
  const group = new THREE.Group(), preview = new THREE.Group()
  const map = heatmap(ground), laser = laserScan()
  const exclusion = groundRing('mars-backshell-exclusion', new THREE.Color(2.2, .022, .008), 512)
  const ai = groundRing('mars-ai-target', cyan)
  const path = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({
    color: cyan, dashSize: 1.2, gapSize: .65, transparent: true, depthWrite: false, depthTest: false,
  }))
  path.name = 'mars-ai-path'
  const inner = groundRing('mars-preview-inner', amber), outer = groundRing('mars-preview-outer', amber)
  const feet = Array.from({ length: 4 }, (_, i) => groundRing('mars-preview-foot-' + i, amber, 24))
  preview.name = 'mars-manual-preview'
  preview.add(inner.mesh, outer.mesh, ...feet.map(foot => foot.mesh))
  group.name = 'mars-hda'
  group.add(map.sheet, laser.group, exclusion.mesh, ai.mesh, path, preview)
  let lastPath: readonly { x: number; y: number; z: number }[] | undefined
  function update(frame: MarsRenderFrame, body: THREE.Group) {
    map.update(frame)
    laser.update(frame, terrain, body)
    const { manualSite } = frame
    const zone = frame.backshellExclusion ?? frame.hazardMap?.backshellExclusion ?? frame.coarseMap?.backshellExclusion
    exclusion.mesh.visible = !!zone
    if (zone) {
      exclusion.place(terrain, zone.x, zone.y, zone.radiusM, zone.radiusM * .053)
      exclusion.mesh.material.opacity = .53 + .24 * Math.sin(frame.t * 4.3)
    }
    const site = manualSite.preview?.candidate ?? (manualSite.status === 'LOCKED' ? frame.target : undefined)
    preview.visible = !!site
    if (site) {
      inner.place(terrain, site.x, site.y, .8, .24)
      outer.place(terrain, site.x, site.y, 1.8, .17)
      feet.forEach((foot, i) => {
        const angle = (i + .5) * tau / 4 + site.yawRad
        const r = TIANWEN1_SPEC.footpadRadiusM
        foot.place(terrain, site.x + r * Math.cos(angle), site.y + r * Math.sin(angle), .25, .19)
      })
    }
    const comparison = manualSite.comparison
    const target = comparison?.ai.target ?? (manualSite.showAiHint ? manualSite.aiTarget :
      !site && manualSite.status !== 'AWAITING' ? frame.target : undefined)
    const automatic = !comparison && !manualSite.showAiHint
    ai.mesh.material.opacity = automatic ? frame.touchdown ? 0 : THREE.MathUtils.smoothstep(frame.altitudeAglM, 5, 24) : 1
    ai.mesh.material.depthTest = automatic
    ai.mesh.visible = !!target && ai.mesh.material.opacity > 0
    if (target && ai.mesh.visible) ai.place(terrain, target.x, target.y, 1.3, .13)
    const points = comparison?.aiPath
    path.visible = !!points && points.length > 1
    if (points && points !== lastPath) {
      lastPath = points
      path.geometry.dispose()
      path.geometry = new THREE.BufferGeometry().setFromPoints(points.map(p => enuToThreeVector3(p)))
      path.computeLineDistances()
    }
  }
  return { group, update, dispose() {
    map.dispose()
    group.traverse(child => {
      if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
        child.geometry.dispose()
        child.material.dispose()
      }
    })
    group.clear()
    group.removeFromParent()
  } }
}
