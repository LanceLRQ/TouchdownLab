import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultMarsConfig, MarsTerrainField, TIANWEN1_SPEC, type MarsCandidate, type MarsHazardMap } from '@/core/mars'
import { MarsEffects } from './marsEffects'
import { FloatingOrigin } from '../floatingOrigin'
import { marsFrame } from './marsFrame.fixture'
import { LANDER_RCS, LCAM_ORIGIN, NOZZLE_Y, SHELL_RCS, SHIELD_TIP_Y } from './tianwen1Model'

const terrain = new MarsTerrainField(defaultMarsConfig())
const zero = { x: 0, y: 0, z: 0 }
const powered = marsFrame({ phase: 'FINAL_DESCENT', t: 40.5, throttle: .45,
  positionEnu: { x: 5, y: 6, z: 9 }, backshellAttached: false, heatshieldAttached: false })
const hot = marsFrame({ positionEnu: { x: 653230, y: -993.3, z: 40000 }, heatFluxWpm2: 540000,
  mach: 18, plasmaActive: true, dynamicPressurePa: 3700, airflowDirectionEnu: { x: -.6, y: 0, z: -.8 } })
const site: MarsCandidate = { x: -4, y: 7, z: 0, yawRad: .4, slopeRad: .05, roughnessM: .01,
  padResidualM: .02, marginM: 3, fuelKg: 20, cost: 1, safe: true }
const map: MarsHazardMap = {
  width: 2, height: 2, originX: -4, originY: 7, spacingM: .5, binocularBackup: true,
  slopeRad: new Float64Array(4), roughnessM: new Float64Array(4), elevation: new Float64Array(4),
  marginM: new Float64Array([2, 0, 4, 3]), safe: new Uint8Array([1, 0, 1, 1]), dustOpacity: .3,
}
function setup() {
  const ground = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial())
  const effects = new MarsEffects(terrain, ground)
  const find = (name: string) => effects.group.getObjectByName('mars-' + name) as THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  return { ground, effects, find }
}
const samples = (mesh: THREE.Mesh) => Array.from(mesh.geometry.attributes.iPositionSize.array)

describe('火星进入与着陆特效', () => {
  let rig: ReturnType<typeof setup>
  afterEach(() => {
    rig.effects.dispose()
    rig.ground.geometry.dispose()
    rig.ground.material.dispose()
  })

  it('激波包络覆盖球锥，鞘层、流带和拉伸火星随气流，时间回拨重现同一帧', () => {
    const { effects, find } = rig = setup()
    const shock = find('bow-shock'), sparks = find('ablation-sparks')
    effects.update(hot)
    const positions = shock.geometry.attributes.position
    expect(positions.getY(0)).toBeLessThan(SHIELD_TIP_Y)
    expect(Math.max(...Array.from(positions.array))).toBeGreaterThan(TIANWEN1_SPEC.diameterM / 2)
    expect(shock.visible && sparks.visible).toBe(true)
    effects.update({ ...hot, plasmaActive: false, blackout: true })
    expect(shock.visible).toBe(false)
    effects.update(hot)
    expect(shock.material.uniforms.downstream.value.toArray()).toEqual([.6, .8, 0])
    expect(shock.material.uniforms.energy.value).toBeGreaterThan(.6)
    for (const name of ['plasma-sheath', 'plasma-trail']) {
      const layer = find(name)
      expect(layer.geometry.instanceCount).toBeGreaterThan(10)
      expect(layer.material.fragmentShader).toContain('plasmaStreak')
      expect(layer.material.blending).toBe(THREE.AdditiveBlending)
    }
    expect(sparks.geometry.attributes.iReentry.getW(0)).toBe(1)
    const initial = samples(sparks)
    effects.update(hot)
    expect(samples(sparks)).toEqual(initial)
    effects.update({ ...hot, t: hot.t + .025 })
    expect(samples(sparks)).not.toEqual(initial)
    effects.update(hot)
    expect(samples(sparks)).toEqual(initial)
    effects.update({ ...hot, heatshieldAttached: false })
    expect(shock.visible).toBe(false)
    effects.update(marsFrame())
    expect(shock.visible).toBe(false)
  })

  it('按反作用力臂选择正负喷口，抛罩后切换平台，稀薄高空射流张角更宽', () => {
    const { effects, find } = rig = setup()
    const jet = find('rcs-exhaust')
    const p = jet.geometry.attributes.iPositionSize
    for (const [shell, nozzles] of [[true, SHELL_RCS], [false, LANDER_RCS]] as const) {
      for (const torque of [{ x: 0, y: 0, z: -260 }, { x: 210, y: -50, z: 0 }, { x: 0, y: 0, z: 230 }]) {
        const frame = { ...powered, backshellAttached: shell, rcsTorqueBody: torque }
        effects.update(frame)
        expect(jet.visible).toBe(true)
        const extent = p.getW(12)
        const axis = new THREE.Vector3(torque.x, torque.z, -torque.y)
        const mouths = nozzles.filter(n => new THREE.Vector3().crossVectors(n.direction, n.position).normalize().dot(axis) >= .5)
        const count = jet.geometry.instanceCount / mouths.length
        expect(count).toBeGreaterThan(10)
        mouths.forEach(({ position, direction }, index) => {
          const start = new THREE.Vector3().fromBufferAttribute(p, index * count)
          const end = new THREE.Vector3().fromBufferAttribute(p, (index + 1) * count - 1)
          expect(start.distanceTo(position)).toBeLessThan(1e-6)
          expect(end.sub(start).normalize().dot(direction)).toBeCloseTo(1, 5)
        })
        effects.update({ ...frame, altitudeAglM: 45000 })
        expect(p.getW(12)).toBeGreaterThan(extent)
      }
    }
    effects.update(powered)
    expect(jet.geometry.instanceCount).toBe(0)
    expect(jet.visible).toBe(false)
  })

  it('逐阀指令优先，关阀后气团继承释放速度与方向，暂停和短回拨保持一致', () => {
    const { effects, find } = rig = setup()
    const jet = find('rcs-exhaust')
    const nozzle = LANDER_RCS[3]
    const on = { ...powered, positionEnu: { x: 2e6, y: -3e6, z: 9 }, velocityEnu: { ...zero, x: 1400 },
      rcsDuty: LANDER_RCS.map((_, i) => Number(i === 3)), densityKgM3: 0 }
    effects.update(on)
    const p = jet.geometry.attributes.iPositionSize
    const head = new THREE.Vector3().fromBufferAttribute(p, 0)
    expect(head.distanceTo(nozzle.position)).toBeLessThan(1e-6)
    const count = jet.geometry.instanceCount
    expect(count).toBeGreaterThan(10)
    const off = { ...on, rcsDuty: [], t: on.t + .04, positionEnu: { ...on.positionEnu, x: on.positionEnu.x + 56 },
      attitudeEnu: { ...zero, z: Math.SQRT1_2, w: Math.SQRT1_2 } }
    effects.update(off)
    expect(jet.geometry.instanceCount).toBeGreaterThan(0)
    expect(jet.geometry.instanceCount).toBeLessThan(count)
    const released = new THREE.Vector3().fromBufferAttribute(p, 0)
      .applyQuaternion(new THREE.Quaternion(0, Math.SQRT1_2, 0, Math.SQRT1_2))
    expect(released.sub(head).normalize().dot(nozzle.direction)).toBeCloseTo(1, 5)
    const live = () => samples(jet).slice(0, jet.geometry.instanceCount * 4)
    const snapshot = live()
    effects.update(off)
    expect(live()).toEqual(snapshot)
    effects.update({ ...off, t: on.t + .19 })
    expect(jet.visible).toBe(false)
    effects.update(off)
    expect(live()).toEqual(snapshot)
    effects.update({ ...off, t: on.t - 1 })
    expect(jet.visible).toBe(false)
  })

  it('共享喷焰按密度和点火包络膨胀，贴地时保留激波间距，按关机节流回放余焰', () => {
    const { effects } = rig = setup()
    const { plume } = effects
    const u = plume.material.uniforms
    const ignition = { ...powered, engineIgnitionS: powered.t, densityKgM3: .02 }
    effects.update(ignition)
    const start = u.span.value
    effects.update({ ...ignition, t: powered.t + .06 })
    expect(u.flash.value).toBeCloseTo(1)
    effects.update({ ...ignition, t: powered.t + 1 })
    expect(u.span.value).toBeGreaterThan(start)
    const dense = plume.scale.x
    const vacuum = { ...ignition, t: powered.t + 1, densityKgM3: 0 }
    effects.update(vacuum)
    expect(plume.scale.x).toBeGreaterThan(dense)
    expect(u.expansion.value).toBe(1)
    const spacing = u.spacing.value
    effects.update({ ...vacuum, nozzleClearanceM: .33 })
    expect(u.span.value).toBe(.33)
    expect(u.spacing.value).toBe(spacing)
    const off = { ...vacuum, throttle: 0, engineCutoffS: vacuum.t, engineCutoffThrottle: .33 }
    effects.update(off)
    expect(u.power.value).toBeCloseTo(.33)
    effects.update({ ...off, t: off.t + .2 })
    expect(plume.visible).toBe(false)
    effects.update({ ...off, t: off.t + .09 })
    expect(u.power.value).toBeCloseTo(.33 * .25)
  })

  it('大尺度平移后激波和喷口姿态不漂移，着陆反光不随下视相机隐藏尾焰而熄灭', () => {
    const { effects, find } = rig = setup()
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera()
    scene.add(effects.group)
    const origin = new FloatingOrigin(scene)
    const attitudeEnu = { w: Math.SQRT1_2, x: Math.SQRT1_2, y: 0, z: 0 }
    effects.update({ ...hot, attitudeEnu })
    camera.position.set(653231, 40003, 993.3)
    const shock = find('bow-shock')
    origin.render(camera, true, () => {
      const world = shock.getWorldPosition(new THREE.Vector3())
      expect(world.distanceTo(new THREE.Vector3(-1, -3, 0))).toBeLessThan(1e-7)
      const direction = shock.material.uniforms.downstream.value.clone().applyQuaternion(shock.getWorldQuaternion(new THREE.Quaternion()))
      expect(direction.distanceTo(new THREE.Vector3(.6, .8, 0))).toBeLessThan(1e-7)
    })
    effects.update({ ...powered, attitudeEnu, altitudeAglM: 1200 })
    const nozzle = effects.plume.getWorldPosition(new THREE.Vector3())
    expect(nozzle.distanceTo(new THREE.Vector3(5, 9, -6 + NOZZLE_Y))).toBeLessThan(1e-7)
    effects.plume.visible = false
    const light = effects.group.getObjectByProperty('isPointLight', true) as THREE.PointLight
    expect(light.parent).toBe(effects.plume.parent)
    expect(light.intensity).toBeGreaterThan(0)
    effects.update(marsFrame())
    expect(light.intensity).toBe(0)
  })

  it('接地喷流与节流同步，65 m 以下产生贴地尘幕，风向偏移和触地余尘可复现', () => {
    const { effects, ground, find } = rig = setup()
    const sheet = find('dust-sheet'), dust = find('exhaust-dust')
    const plume = effects.plume
    effects.update({ ...powered, altitudeAglM: 65 })
    expect(plume.visible).toBe(true)
    expect(plume.position.y).toBe(NOZZLE_Y)
    expect(plume.material.fragmentShader).toContain('diamond')
    expect(plume.material.fragmentShader).toContain('feather')
    expect(plume.material.blending).toBe(THREE.AdditiveBlending)
    expect(sheet.visible || dust.visible).toBe(false)
    const low = plume.material.uniforms.span.value
    effects.update({ ...powered, altitudeAglM: 45 })
    const distant = sheet.material.uniforms.strength.value
    const sizes = samples(dust)
    effects.update({ ...powered, throttle: 1 })
    expect(plume.material.uniforms.span.value).toBeGreaterThan(low)
    expect(sheet.visible && dust.visible).toBe(true)
    expect(sheet.geometry).toBe(ground.geometry)
    effects.update(powered)
    const noWind = samples(dust)
    expect(sheet.material.uniforms.strength.value).toBeGreaterThan(distant * 3)
    expect(noWind.some((size, i) => i % 4 === 3 && size > sizes[i] + 1)).toBe(true)
    effects.update({ ...powered, windEnu: { x: 10, y: -10, z: 0 } })
    expect(sheet.material.uniforms.wind.value.toArray()).toEqual([10, -10])
    const wind = samples(dust)
    expect(wind[0]).toBeGreaterThan(noWind[0])
    expect(wind[2]).toBeGreaterThan(noWind[2])
    const touchdown = { t: powered.t, horizontalSpeedMps: 0, verticalSpeedMps: -1, tiltDeg: 0 }
    const landed = { ...powered, throttle: 0, altitudeAglM: 1.2, touchdown }
    effects.update(landed)
    expect(plume.visible).toBe(true)
    const residual = plume.material.uniforms.power.value
    effects.update({ ...landed, t: landed.t + .09 })
    expect(plume.material.uniforms.power.value).toBeLessThan(residual)
    effects.update({ ...landed, t: landed.t + .18 })
    expect(plume.visible).toBe(false)
    expect(dust.visible).toBe(true)
    expect(sheet.material.uniforms.imprint.value).toBeGreaterThan(0)
    effects.update({ ...landed, t: landed.t + 5 })
    expect(dust.visible).toBe(false)
    expect(sheet.material.uniforms.strength.value).toBe(0)
    effects.update(powered)
    expect(samples(dust)).toEqual(noWind)
  })

  it('大底、背罩两处尘柱独立按撞地绝对时刻升腾，35 秒后消散，回拨不残留', () => {
    const { effects, find } = rig = setup()
    const shield = find('heatshield-impact'), shell = find('backshell-impact')
    const debris = { velocityEnu: zero, positionEnu: zero, releasedAtS: 1, releaseAttitudeEnu: powered.attitudeEnu }
    const frame = marsFrame({ t: 13, heatshieldDebris: { ...debris, kind: 'HEATSHIELD', impactTimeS: 10,
      impactEnu: { x: 22, y: -53, z: 1 } }, backshellDebris: { ...debris, kind: 'BACKSHELL', impactTimeS: 24,
      impactEnu: { x: 143, y: 257, z: 2 } } })
    effects.update(frame)
    expect(shield.visible).toBe(true)
    expect(shell.visible).toBe(false)
    expect(shield.position.toArray()).toEqual([22, 1, 53])
    const puffs = samples(shield)
    effects.update({ ...frame, t: 31 })
    expect(shield.visible && shell.visible).toBe(true)
    expect(shell.position.toArray()).toEqual([143, 2, -257])
    expect(samples(shield)[9]).toBeGreaterThan(puffs[9])
    effects.update({ ...frame, t: 45 })
    expect(shield.visible).toBe(false)
    expect(shell.visible).toBe(true)
    effects.update({ ...frame, t: 59 })
    expect(shell.visible).toBe(false)
    effects.update(frame)
    expect(samples(shield)).toEqual(puffs)
    effects.update({ ...frame, t: 9 })
    expect(shell.visible || shield.visible).toBe(false)
  })

  it('激光扫过实际 DEM，手选双环及四脚贴地，AI 提示遵守闸门，背罩禁区独立脉动', () => {
    const { effects, ground, find } = rig = setup()
    const frame = marsFrame({ phase: 'HOVER_HDA', scanProgress: .5, positionEnu: { ...zero, z: 100 },
      backshellExclusion: { x: 25, y: 34, radiusM: 45 } })
    effects.update(frame)
    const pos = find('lidar-cone').geometry.attributes.position
    expect(new THREE.Vector3().fromBufferAttribute(pos, 0).distanceTo(LCAM_ORIGIN.clone().add(new THREE.Vector3(0, 100, 0)))).toBeLessThan(1e-5)
    expect(pos.getY(5)).toBeCloseTo(terrain.heightAt(pos.getX(5), -pos.getZ(5)) + .09)
    const ring = find('backshell-exclusion')
    expect(ring.material.transparent && ring.visible).toBe(true)
    const pulse = ring.material.opacity
    const manual = { ...frame.manualSite, status: 'AWAITING' as const, aiTarget: site, preview: {
      candidate: site, flags: [], distanceM: 9, highDust: false, inExclusion: false, inMap: true,
      reachable: true, reachableRadiusM: 70,
    } }
    const selected = { ...frame, t: 16.2, manualSite: manual, hazardMap: map, scanProgress: 1, target: site }
    effects.update(selected)
    expect(ring.material.opacity).not.toBe(pulse)
    expect(find('lidar-cone').parent!.visible).toBe(false)
    const sheet = find('hazard-heatmap')
    expect(sheet.geometry).toBe(ground.geometry)
    const pixels = sheet.material.uniforms.cells.value.image.data
    expect(pixels[4]).toBeGreaterThan(pixels[8])
    expect(pixels[5]).toBeLessThan(pixels[1])
    expect(pixels[1]).toBeLessThan(pixels[9])
    expect(find('ai-target').visible).toBe(false)
    for (const name of ['inner', 'outer', 'foot-0', 'foot-1', 'foot-2', 'foot-3']) {
      const mesh = find('preview-' + name)
      expect(mesh.material.depthTest).toBe(false)
      const p = mesh.geometry.attributes.position
      expect(p.getY(0)).toBeCloseTo(terrain.heightAt(mesh.position.x + p.getX(0), -mesh.position.z - p.getZ(0)) + .035)
      if (name.startsWith('foot')) expect(Math.hypot(mesh.position.x - site.x, mesh.position.z + site.y)).toBeCloseTo(TIANWEN1_SPEC.footpadRadiusM)
    }
    effects.update({ ...selected, manualSite: { ...manual, showAiHint: true } })
    expect(find('ai-target').visible).toBe(true)
    expect(find('preview-outer').renderOrder).toBeGreaterThan(find('ai-target').renderOrder)
    effects.update({ ...selected, backshellExclusion: undefined,
      hazardMap: { ...map, backshellExclusion: { x: -8, y: 19, radiusM: 45 } } })
    expect(ring.visible).toBe(true)
    expect(ring.position.toArray()).toEqual([-8, 0, -19])
    const run = { outcome: 'SAFE_TOUCHDOWN' as const, target: site, slopeDeg: 2, roughnessM: .05,
      propellantRemainingKg: 13, tiltDeg: 2, score: 93 }
    effects.update({ ...selected, manualSite: { ...manual, comparison: {
      player: run, ai: run, verdict: 'TIE', aiPath: [frame.positionEnu, site],
    } } })
    expect(find('ai-path').material).toBeInstanceOf(THREE.LineDashedMaterial)
    expect(find('ai-path').geometry.attributes.lineDistance.getX(1)).toBeGreaterThan(100)
    effects.setHdaOverlayVisible(false)
    expect(effects.hda.visible).toBe(false)
  })

  it('同一实例的 GPU 资源各释放一次，保留地形所有权', () => {
    const { effects, ground, find } = rig = setup()
    effects.update({ ...powered, hazardMap: map })
    const dem = vi.spyOn(ground.geometry, 'dispose')
    const dispose = [find('bow-shock').material.uniforms.uNoise.value, find('hazard-heatmap').material.uniforms.cells.value,
      find('dust-sheet').material.uniforms.scorch.value, effects.plume.geometry, effects.plume.material,
      find('backshell-impact').geometry, find('preview-inner').material].map(resource => vi.spyOn(resource, 'dispose'))
    effects.dispose()
    effects.dispose()
    for (const spy of dispose) expect(spy).toHaveBeenCalledTimes(1)
    expect(dem).not.toHaveBeenCalled()
    expect(effects.group.children).toHaveLength(0)
  })

  it('自动着陆标记近地淡出，触地后保留手选与 AI 对比标记', () => {
    const { effects, find } = rig = setup()
    const auto = { ...powered, target: site }
    const ring = find('ai-target')
    effects.update({ ...auto, altitudeAglM: 100 })
    expect(ring.material.opacity).toBe(1)
    expect(ring.material.depthTest).toBe(true)
    effects.update(auto)
    expect(ring.material.opacity).toBeGreaterThan(0)
    expect(ring.material.opacity).toBeLessThan(1)
    effects.update({ ...auto, altitudeAglM: 3 })
    expect(ring.visible).toBe(false)
    const touchdown = { t: powered.t, horizontalSpeedMps: 0, verticalSpeedMps: -1, tiltDeg: 0 }
    effects.update({ ...auto, touchdown })
    expect(ring.visible).toBe(false)
    const run = { outcome: 'SAFE_TOUCHDOWN' as const, target: site, slopeDeg: 1, roughnessM: .01,
      propellantRemainingKg: 15, tiltDeg: 1, score: 96 }
    effects.update({ ...auto, touchdown, manualSite: { ...powered.manualSite, status: 'LOCKED',
      comparison: { player: run, ai: run, aiPath: [powered.positionEnu, site], verdict: 'TIE' } } })
    expect(ring.visible).toBe(true)
    expect(ring.material.depthTest).toBe(false)
    expect(find('manual-preview').visible).toBe(true)
  })

  it('图层随新 DEM、回拨和显示开关切换，退役的热图纹理即时释放', () => {
    const { effects, ground, find } = rig = setup()
    const sheet = find('hazard-heatmap')
    effects.update({ ...powered, hazardMap: map })
    const previous = sheet.material.uniforms.cells.value
    const released = vi.spyOn(previous, 'dispose')
    effects.update({ ...powered, altitudeAglM: 3, hazardMap: map })
    expect(sheet.visible).toBe(false)
    ground.geometry.dispose()
    ground.geometry = new THREE.BufferGeometry()
    effects.update({ ...powered, hazardMap: map })
    expect(sheet.visible).toBe(true)
    expect(sheet.geometry).toBe(ground.geometry)
    expect(find('dust-sheet').geometry).toBe(ground.geometry)
    expect(released).not.toHaveBeenCalled()
    effects.setHdaOverlayVisible(false)
    effects.update({ ...powered, hazardMap: { ...map, spacingM: 1 } })
    expect(effects.hda.visible).toBe(false)
    expect(released).toHaveBeenCalledOnce()
    expect(sheet.material.uniforms.spacing.value).toBe(1)
    effects.setHdaOverlayVisible(true)
    effects.update(hot)
    expect(effects.hda.visible).toBe(true)
    expect(sheet.visible).toBe(false)
    expect(find('backshell-exclusion').visible).toBe(false)
    expect(find('dust-sheet').visible).toBe(false)
  })
})
