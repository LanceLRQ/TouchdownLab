import { TIANWEN1_SPEC as spec } from '@/core/mars/tianwen1Spec'
import type { MarsManualAvoidanceDir, MarsManualSiteFlag, MarsRenderFrame } from '@/core/mars/types'
import { RAD } from '@/core/math'
import { bi, type BilingualText } from '@/i18n'
import { broadcastButton as button, numberText } from './broadcastUi'
import { el, setText } from './localizedDom'
import type { MarsHudCallbacks } from './marsHud'

const DIRECTIONS: Record<MarsManualAvoidanceDir, BilingualText> = {
  AUTO: ['自动', 'Auto'], UPWIND: ['逆风', 'Upwind'], EAST: ['东', 'E'],
  WEST: ['西', 'W'], SOUTH: ['南', 'S'], NORTH: ['北', 'N'],
}
const FLAGS: Record<MarsManualSiteFlag, BilingualText> = {
  SAFE: ['安全', 'Safe'], BACKSHELL_EXCLUSION: ['背罩坠落禁区', 'In Backshell Exclusion Zone'],
  OUTSIDE_MAP: ['超出扫描区', 'Outside scan'], OUT_OF_REACH: ['燃料不足', 'Out of reach'],
  STEEP_SLOPE: ['陡坡', 'Steep slope'], ROUGH_TERRAIN: ['起伏过大', 'Rough terrain'],
  PAD_SPREAD: ['足垫高差过大', 'Pad spread'], NOZZLE_RISK: ['喷管风险', 'Nozzle risk'],
}

function keyed(label: BilingualText, key: string, action: () => void) {
  const item = button(label, action)
  item.setAttribute('aria-keyshortcuts', key)
  item.append(el('kbd', '', key))
  return item
}

export function createMarsGameplay(callbacks: MarsHudCallbacks) {
  const gates = el('aside', 'lunar-parking-notice mars-bar mars-gates')
  const bank = el('div', 'mars-row')
  const angles = el('strong')
  const trim = keyed(['展开配平翼', 'Deploy Trim Wing'], 'T', () => callbacks.onManualGate('trim'))
  bank.append(angles, keyed(['左倾 −15°', 'Left −15°'], 'A', () => callbacks.onManualGate('left')),
    keyed(['右倾 +15°', 'Right +15°'], 'D', () => callbacks.onManualGate('right')),
    keyed(['S 反转', 'S-Reversal'], 'R', () => callbacks.onManualGate('reverse')), trim)
  const envelope = el('div', 'mars-row')
  const lamps = ['Ma', 'q', '|α|'].map(label => el('span', 'mars-lamp', label))
  const chute = keyed(['开伞', 'Deploy Chute'], 'P', () => callbacks.onManualGate('chute'))
  envelope.append(...lamps, chute)

  const shell = el('div', 'mars-row')
  const height = el('strong')
  const separate = keyed(['抛背罩点火', 'Separate Backshell'], 'J', () => callbacks.onManualGate('backshell'))
  const directions = (Object.keys(DIRECTIONS) as MarsManualAvoidanceDir[]).map(dir => {
    const item = button(DIRECTIONS[dir], () => callbacks.onAvoidance(dir))
    item.dataset.dir = dir
    return item
  })
  shell.append(height, ...directions, separate)
  const warning = el('span', 'mars-lamp')
  const auto = button(['交回自动', 'Resume auto'], () => callbacks.onManualGate('auto'))
  gates.append(bank, envelope, shell, warning, auto)

  const site = el('aside', 'lunar-parking-notice lunar-site-notice mars-bar mars-site')
  const hint = button(['显示 AI 提示', 'Show AI Hint'], () => callbacks.onToggleAiHint(hint.getAttribute('aria-pressed') !== 'true'))
  const confirm = button(['确认选址', 'Confirm Site'], callbacks.onConfirmManualSite)
  confirm.classList.add('ui-button--primary')
  const metrics = el('output')
  const badge = el('span', 'lunar-verdict')
  const assessment = el('div', 'mars-row')
  assessment.append(metrics, badge)
  site.append(el('strong', '', ['100 m 悬停 · 点击雷达或 3D 火面选址', '100 m hover · Pick on radar or 3D terrain']),
    keyed(['避障俯瞰', 'Hazards View'], '5', () => callbacks.onCameraChange('HAZARDS')), hint, confirm,
    assessment, button(['改由 AI 选址', 'Defer to AI'], callbacks.onDeferManualSite))

  const drive = el('aside', 'mars-bar mars-drive')
  const stats = el('output'), blocked = el('span', 'mars-lamp', ['遇障停车', 'Obstacle stop'])
  blocked.dataset.safe = 'false'
  const controls = el('div', 'mars-row')
  const held = new Map<string | number, string>()
  const arrows = new Map<string, HTMLButtonElement>()
  function driveKey(source: string | number, key?: string) {
    if (key) held.set(source, key)
    else if (!held.delete(source)) return
    const down = new Set(held.values())
    for (const [code, item] of arrows) item.setAttribute('aria-pressed', String(down.has(code)))
    callbacks.onDrive(Number(down.has('W')) - Number(down.has('S')), Number(down.has('A')) - Number(down.has('D')))
  }
  function releaseDrive() {
    if (!held.size) return
    held.clear()
    for (const item of arrows.values()) item.setAttribute('aria-pressed', 'false')
    callbacks.onDrive(0, 0)
  }
  for (const [key, label] of [['A', ['左转', 'Left']], ['W', ['前进', 'Forward']],
    ['S', ['后退', 'Reverse']], ['D', ['右转', 'Right']]] as const) {
    const item = keyed(label, key, () => {})
    item.setAttribute('aria-pressed', 'false')
    item.onpointerdown = event => {
      if (event.button !== 0) return
      event.preventDefault()
      item.setPointerCapture?.(event.pointerId)
      driveKey(event.pointerId, key)
    }
    item.onpointerup = item.onpointercancel = item.onlostpointercapture = event => driveKey(event.pointerId)
    arrows.set(key, item)
    controls.append(item)
  }
  const photo = button(['释放分离相机 · 着巡合影', 'Deploy Selfie Camera · Group Photo'], () => callbacks.onSelfie(true))
  const save = button(['保存照片 (PNG)', 'Save Photo (PNG)'], callbacks.onSavePhoto)
  const back = button(['返回巡视', 'Back to Roam'], () => callbacks.onSelfie(false))
  photo.classList.add('ui-button--primary')
  save.classList.add('ui-button--primary')
  drive.append(controls, stats, blocked, photo, save, back)
  gates.hidden = site.hidden = drive.hidden = true

  let roaming = false, commanding = false
  return { gates, site, drive, releaseDrive,
    press(key: string, down: boolean, repeat: boolean) {
      if (!down) {
        driveKey(key)
        return false
      }
      if (roaming && arrows.has(key)) {
        if (!repeat) driveKey(key, key)
      } else if (commanding && /^[ADRTPJ]$/.test(key)) {
        if (!repeat) gates.querySelector<HTMLButtonElement>('.mars-row:not([hidden]) [aria-keyshortcuts="' + key + '"]')?.click()
      } else return false
      return true
    },
    update(f: MarsRenderFrame, errorM: number | undefined, clean: boolean) {
      const { phase, manualGates: g, manualSite: m, rover: r } = f
      const entry = phase === 'HYPERSONIC_ENTRY' || phase === 'TRIM_WING_DEPLOY'
      const separating = phase === 'HEATSHIELD_JETTISON'
      const watch = !f.outcome && !!f.backshellDebris && !f.backshellDebris.impactEnu
      commanding = g.enabled && (entry || separating)
      roaming = r.phase === 'SURFACE_ROAM'
      const monitor = watch && (phase === 'BACKSHELL_AVOIDANCE' || g.backshellWarning)
      gates.hidden = clean || !commanding && !(g.enabled && monitor)
      if (commanding || !gates.hidden) {
        bank.hidden = phase !== 'HYPERSONIC_ENTRY'
        envelope.hidden = !entry
        shell.hidden = !separating
        auto.hidden = watch
        warning.hidden = !(separating || watch)
        if (entry) {
          const range = errorM === undefined ? '—' : numberText(errorM / 1000, 2)
          setText(angles, 'σ ' + numberText(f.bankDeg, 1) + '° · σ* ' + numberText(f.bankCmdDeg, 1) + '° · ΔR ' + range + ' km')
          trim.disabled = chute.disabled = f.t < 15
          trim.classList.toggle('ui-button--primary', f.mach <= 2.95)
          chute.classList.toggle('ui-button--primary', g.machOk && g.qOk && g.aoaOk)
          const { maxMach, maxQPa, maxAoaDeg } = spec.chute
          const values = ['Ma ' + numberText(f.mach, 2) + ' ≤ ' + maxMach,
            'q ' + numberText(f.dynamicPressurePa, 0) + ' ≤ ' + maxQPa + ' Pa',
            '|α| ' + numberText(Math.abs(f.aoaDeg), 1) + ' ≤ ' + maxAoaDeg + '°']
          lamps.forEach((lamp, i) => {
            lamp.dataset.safe = String([g.machOk, g.qOk, g.aoaOk][i])
            setText(lamp, values[i])
          })
        } else {
          setText(height, numberText(f.altitudeAglM / 1000, 2) + ' / 2.20 km')
          separate.disabled = f.altitudeAglM > 2200
          separate.classList.toggle('ui-button--primary', !separate.disabled)
          for (const item of directions) item.setAttribute('aria-pressed', String(item.dataset.dir === g.avoidanceDir))
          warning.dataset.safe = String(!g.backshellWarning)
          setText(warning, g.backshellWarning ? bi('背罩逼近头顶', 'Backshell overhead warning') : bi('背罩无告警', 'Backshell clear'))
        }
      }
      site.hidden = clean || m.status !== 'AWAITING'
      if (!site.hidden) {
        hint.setAttribute('aria-pressed', String(m.showAiHint))
        const p = m.preview
        assessment.hidden = !p
        confirm.disabled = !p || !p.inMap || !p.reachable || p.inExclusion
        if (p) {
          const c = p.candidate
          setText(metrics, 'E ' + numberText(c.x, 1) + ' · N ' + numberText(c.y, 1) + ' m' +
            (p.inMap ? bi(' · 坡度 ', ' · Slope ') + numberText(c.slopeRad * RAD, 2) + '°' +
              bi(' · 粗糙度 ', ' · Roughness ') + numberText(c.roughnessM, 3) + ' m' : '') +
            (p.reachable ? bi(' · 燃料可达', ' · Within fuel range') : '') + (p.highDust ? bi(' · 强沙尘', ' · Heavy dust') : ''))
          badge.dataset.safe = String(c.safe)
          setText(badge, p.flags.map(flag => bi(...FLAGS[flag])).join(' · '))
        }
      }
      const selfie = r.phase === 'SELFIE_CAMERA'
      drive.hidden = clean || !(selfie || r.phase === 'SURFACE_ROAM')
      if (!roaming) releaseDrive()
      if (drive.hidden) return
      controls.hidden = photo.hidden = selfie
      save.hidden = back.hidden = !selfie
      save.disabled = !r.selfieReady
      blocked.hidden = !r.blocked
      const distance = Math.hypot(r.positionEnu.x - f.positionEnu.x, r.positionEnu.y - f.positionEnu.y)
      setText(stats, selfie ? r.selfieReady ? bi('着巡合影', 'Lander + Zhurong') : bi('祝融号就位中', 'Positioning Zhurong')
        : bi('距平台 ', 'Range ') + numberText(distance, 1) + ' / ' + spec.rover.roamRadiusM.toFixed(1) + ' m · ' +
          bi('里程 ', 'Odometer ') + numberText(r.odometerM, 1) + ' m')
    },
  }
}
