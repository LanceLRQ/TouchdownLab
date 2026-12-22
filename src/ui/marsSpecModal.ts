import { TIANWEN1_SPEC as spec, UTOPIA_LZ as site } from '@/core/mars/tianwen1Spec'
import { MARS_IGNITION_DELAY_S, MARS_LEG_DELAY_S, MARS_LEG_DURATION_S } from '@/core/mars/types'
import { createInfoModal } from './infoModal'
import { el } from './localizedDom'
import './vehicleSpecModal.css'

const sources = {
  official: ['[官方]', '[Official]'], paper: ['[论文]', '[Paper]'], estimate: ['[估算]', '[Estimate]'],
} as const

export function createMarsSpecModal() {
  const dialog = createInfoModal('ui-vehicle-spec-modal', ['天问一号技术档案', 'Tianwen-1 technical dossier'],
    ['天问一号与祝融号参数说明书', 'Tianwen-1 and Zhurong specifications'])
  dialog.element.classList.add('lunar-spec-modal')
  const content = el('div', 'ui-vehicle-spec-modal__content')
  const { mainEngine, chute, rover } = spec
  const groups = [
    [['进入舱与超音速伞', 'Entry capsule and supersonic chute'], [
      [['进入质量', 'Entry mass'], spec.entryMassKg + ' kg', 'official'],
      [['大底直径', 'Shield diameter'], spec.diameterM.toFixed(2) + ' m', 'official'],
      [['大底 / 背罩与伞系', 'Shield / backshell and chute'], spec.heatshieldMassKg + ' / ' + spec.backshellMassKg + ' kg', 'estimate'],
      [['配平攻角 / 展翼', 'Trim angle / deployment'], spec.trimAoaDeg + '° → 0° · Ma ≈ 2.8', 'paper'],
      [['锯齿形盘缝带伞', 'Sawtooth DGB chute'], 'Ø ' + chute.diameterM + ' m · ' + chute.areaM2 + ' m²', 'paper'],
      [['任务开伞实测', 'Flight deployment'], 'Ma ≈ 1.8 · q ≈ 361.4 Pa', 'paper'],
      [['自动开伞窗口', 'Auto deployment'], `Ma ${chute.minDeployMach}–${chute.deployMach} · q ≤ ${chute.maxQPa} Pa`, 'estimate'],
      [['自动开伞下限（椭球 / 离地）', 'Min. height (ellipsoid / AGL)'], `${chute.minDeployEllipsoidM / 1000} / ${((chute.minDeployEllipsoidM - site.elevation) / 1000).toFixed(2)} km`, 'estimate'],
    ]],
    [['着陆平台与祝融号', 'Landing platform and Zhurong'], [
      [['干重 / 推进剂', 'Dry mass / propellant'], spec.landerDryMassKg + ' / ' + spec.propellantKg + ' kg', 'estimate'],
      [['主机调节段 / 定推段', 'Variable / fixed thrust'], mainEngine.minN + '–' + mainEngine.throttleMaxN + ' / ' + mainEngine.maxN + ' N', 'paper'],
      [['抛背罩至点火', 'Backshell release to ignition'], '≈ ' + MARS_IGNITION_DELAY_S + ' s', 'paper'],
      [['抛大底至展腿', 'Shield release to leg deployment'], MARS_LEG_DELAY_S + ' s', 'paper'],
      [['展腿耗时', 'Leg deployment duration'], MARS_LEG_DURATION_S + ' s', 'estimate'],
      [['主发比冲', 'Specific impulse'], mainEngine.ispS + ' s', 'estimate'],
      [['足垫半径 / 缓冲行程', 'Footpad radius / stroke'], spec.footpadRadiusM + ' / ' + spec.legStrokeM.toFixed(2) + ' m', 'estimate'],
      [['祝融号质量', 'Zhurong mass'], spec.roverMassKg + ' kg', 'official'],
      [['展开尺寸', 'Deployed dimensions'], rover.deployedSizeM.join(' × ') + ' m', 'official'],
    ]],
    [['乌托邦平原与中继', 'Utopia Planitia and relay'], [
      [['着陆点', 'Landing site'], site.latitude + '°N · ' + site.longitude + '°E', 'official'],
      [['MOLA 高程', 'MOLA elevation'], site.elevation + ' m', 'official'],
      [['地火单向光时', 'One-way light time'], '≈ 17.8 min', 'official'],
    ]],
  ] as const
  for (const [title, rows] of groups) {
    const section = el('section', 'ui-doc-card')
    const list = el('dl', 'ui-vehicle-spec-modal__rows')
    for (const [label, value, source] of rows) {
      const row = el('div', 'ui-vehicle-spec-modal__row')
      const data = el('dd')
      const tag = el('span', 'ui-vehicle-spec-modal__tag', sources[source])
      tag.dataset.evidence = source
      data.append(el('span', '', value), tag)
      row.append(el('dt', '', label), data)
      list.append(row)
    }
    section.append(el('h3', '', title), list)
    content.append(section)
  }
  dialog.body.append(content)
  return dialog
}
