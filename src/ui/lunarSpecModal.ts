import { LUNAR_COARSE_CAMERA, LUNAR_FULL_DESCENT, LUNAR_LIMITS } from '@/core/lunar/lunarConstants'
import { RAD } from '@/core/math'
import { lunarVehicleSpec, type LunarVehicleId } from '@/core/lunar/lunarVehicles'
import type { BilingualText } from '@/i18n'
import { LUNAR_VEHICLES } from './homeLobbyDomains'
import { createInfoModal } from './infoModal'
import { bindLocale, el } from './localizedDom'

export function createLunarSpecModal() {
  const dialog = createInfoModal('ui-vehicle-spec-modal', ['嫦娥四号技术档案', 'Chang’e-4 technical dossier'],
    ['嫦娥四号参数说明书', 'Chang’e-4 specifications'])
  dialog.element.classList.add('lunar-spec-modal')
  function update(id: LunarVehicleId) {
    const vehicle = LUNAR_VEHICLES[id]
    bindLocale(dialog.element.querySelector('h2')!, id === 'CHANGE5'
      ? ['嫦娥五号技术档案', 'Chang’e-5 technical dossier'] : ['嫦娥四号技术档案', 'Chang’e-4 technical dossier'])
    bindLocale(dialog.body, id === 'CHANGE5'
      ? ['嫦娥五号参数说明书', 'Chang’e-5 specifications'] : ['嫦娥四号参数说明书', 'Chang’e-4 specifications'], 'aria-label')
    const content = el('div', 'ui-vehicle-spec-modal__content')
    const { dryMassKg, initialPropellantKg, initialAltitudeM, mainEngine, lidar, footpadRadiusM, nozzleClearanceM } = lunarVehicleSpec(id)
    const groups: readonly (readonly [BilingualText, readonly (readonly [BilingualText, BilingualText | string])[]])[] = [
      [['着陆器与四腿缓冲', 'Lander & landing gear'], [
        ...vehicle.specs,
        [['标称湿质量（环月）', 'Nominal wet mass in orbit'], (dryMassKg + initialPropellantKg).toLocaleString('en-US') + ' kg'],
        [['主发比冲 / 节流', 'Specific impulse / throttle'], `${mainEngine.ispS} s · 20%–100%`],
        [['足垫分布半径 / 喷管净空', 'Footpad radius / nozzle clearance'], `${footpadRadiusM} m / ${nozzleClearanceM} m`],
      ]],
      [['轨道与两级避障', 'Orbit & hazard avoidance'], [
        [['着陆区', 'Landing site'], vehicle.site],
        [['坐标', 'Coordinates'], vehicle.coordinates],
        [['远月点 / 近月点', 'Apolune / perilune'], `${initialAltitudeM / 1000} km / ${LUNAR_FULL_DESCENT.initialAltitudeM / 1000} km`],
        [['光学粗避障', 'Optical coarse avoidance'], `${LUNAR_COARSE_CAMERA.altitudeM / 1000} km · ${LUNAR_COARSE_CAMERA.fovRad * RAD}°`],
        [['激光精避障', 'LiDAR fine avoidance'], `100 m · ${lidar.resolution} × ${lidar.resolution} · ${lidar.durationS} s`],
        [['γ 关机高度', 'Gamma cutoff altitude'], LUNAR_LIMITS.gammaCutoffM + ' m'],
      ]],
      ...(id === 'CHANGE5' ? [[['环月交会与样品转移', 'Lunar rendezvous and transfer'], [
        [['上升器 / 推进剂', 'Ascender / propellant'], '760 kg / 400 kg'],
        [['入轨 / 轨返等待轨', 'Insertion / orbiter'], '15 × 180 km / 200 km'],
        [['四次远程导引', 'Four phasing burns'], 'B1–B4 · ~54 h'],
        [['停泊点', 'Hold points'], '5000 → 1000 → 100 → 30 → 18 m'],
        [['K 型三抱爪', 'Three K-type claws'], '1 + 10 + 10 s'],
        [['样品转移', 'Sample transfer'], '626 mm / 1,731 g'],
      ]], [['半弹道跳跃式再入', 'Skip reentry'], [
        [['任务剖面', 'Mission profiles'], vehicle.annotation],
        [['轨返分离 / 再入界面', 'Separation / entry interface'], '5,000 km / 120 km'],
        [['地球返回', 'Earth return'], ['四子王旗 · 42.30°N 111.30°E', 'Siziwang · 42.30°N 111.30°E']],
      ]]] as const : []),
    ]
    for (const [title, rows] of groups) {
      const section = el('section', 'ui-doc-card')
      const list = el('dl', 'ui-vehicle-spec-modal__rows')
      for (const [label, value] of rows) {
        const row = el('div', 'ui-vehicle-spec-modal__row')
        row.append(el('dt', undefined, label), el('dd', undefined, value))
        list.append(row)
      }
      section.append(el('h3', undefined, title), list)
      content.append(section)
    }
    dialog.body.replaceChildren(content)
  }
  return { ...dialog, update }
}
