import { clamp } from '@/core/math'
import { bi, type BilingualText } from '@/i18n'
import { ARC, arcPoint, computeMinGap, computeTargetWindow, lowPassStep, pickShownLabels, thetaOf } from './eventArcGeometry'
import { REWIND_PAUSE_HINT } from './playback'
import { broadcastButton as button, clockText, svg } from './broadcastUi'
import { X } from './icons'
import { bindLocale, el, setText } from './localizedDom'
import './eventArc.css'
import './asteroidEventArc.css'

const { HALF, WIDTH, R, CX, TOP } = ARC

function segment(first: number, last: number) {
  const a = arcPoint(first), b = arcPoint(last)
  return `M ${a.x} ${a.y} A ${R} ${R} 0 0 1 ${b.x} ${b.y}`
}

export interface BroadcastEvent {
  phase: string
  t: number
  actual: boolean
  label: BilingualText
}

export function createBroadcastEventArc(onRewind: (time: number) => void, previewUpcoming = false) {
  const element = el('div', 'ui-arc tw2-event-arc lunar-event-arc ui-arc--interactive')
  element.setAttribute('role', 'group')
  bindLocale(element, ['任务事件轴', 'Mission timeline'], 'aria-label')
  const face = svg('svg', { class: 'ui-arc__svg', viewBox: `0 ${TOP - 40} ${WIDTH} 132` })
  const base = svg('path', { class: 'ui-arc__base', d: segment(-HALF, HALF) })
  const flown = svg('path', { class: 'ui-arc__run' })
  const hit = svg('path', { class: 'ui-arc__hit ui-arc__hit--past' })
  const dots = svg('g')
  const head = svg('path', { class: 'ui-arc__cursor', d: `M${CX} ${TOP - 9}v18` })
  face.append(base, flown, hit, dots, head)
  const clock = el('div', 'ui-arc__clock')
  const timeLabel = el('time', 'ui-arc__clock-time')
  const phaseLabel = el('div', 'ui-arc__clock-task')
  clock.append(timeLabel, phaseLabel)
  const bubble = el('div', 'ui-arc__popover tw2-arc-confirm')
  bubble.hidden = true
  const nativePopover = typeof bubble.showPopover === 'function'
  if (nativePopover) bubble.setAttribute('popover', 'manual')
  bubble.setAttribute('role', 'dialog')
  const hint = el('p', undefined, REWIND_PAUSE_HINT)
  const detail = el('div', 'ui-arc__popover-details')
  const targetPhase = el('strong')
  const targetTime = el('time')
  detail.append(targetPhase, targetTime)
  const actions = el('div', 'ui-arc__popover-actions')
  const close = button(['关闭气泡', 'Close popover'], () => closePopover(true), X, true)
  close.classList.add('ui-arc__close')
  const confirm = button(['确认回退', 'Confirm rewind'], () => {
    if (!selection || selection.preview || selection.t >= now) return
    const { t } = selection
    closePopover(true)
    onRewind(t)
  })
  confirm.classList.add('ui-arc__confirm')
  actions.append(button(['取消', 'Cancel'], () => closePopover(true)), confirm)
  bubble.append(close, detail, hint, actions)
  element.append(face, clock, bubble)

  let nodes: BroadcastEvent[] = []
  let phases = ''
  let visuals: { dot: SVGCircleElement; text: SVGTextElement; title: SVGTitleElement }[] = []
  let selection: { t: number; preview?: BroadcastEvent; from?: SVGCircleElement } | undefined
  let now = 0, width = 120

  function closePopover(restoreFocus = false) {
    if (!bubble.hidden && nativePopover) bubble.hidePopover()
    bubble.hidden = true
    if (restoreFocus) selection?.from?.focus({ preventScroll: true })
    selection = undefined
    document.removeEventListener('click', dismissOutside, true)
  }

  function dismissOutside(event: MouseEvent) {
    if (event.target instanceof Node && !bubble.contains(event.target)) closePopover()
  }

  function choose(t: number, from?: SVGCircleElement, preview?: BroadcastEvent) {
    if (t < 0 || !preview && t >= now) return
    selection = { t, from, preview }
    actions.hidden = hint.hidden = !!preview
    bindLocale(bubble, preview ? ['任务节点', 'Milestone'] : ['进度回退', 'Rewind'], 'aria-label')
    bubble.hidden = false
    if (nativePopover) bubble.showPopover()
    const point = arcPoint(thetaOf(t, now, width))
    const bounds = face.getBoundingClientRect()
    const x = bounds.left + point.x / WIDTH * bounds.width
    bubble.style.left = `${clamp(x - bubble.offsetWidth / 2, 8, Math.max(8, window.innerWidth - bubble.offsetWidth - 8))}px`
    bubble.style.top = `${Math.max(8, bounds.top - bubble.offsetHeight - 8)}px`
    refreshTarget()
    document.addEventListener('click', dismissOutside, true)
    close.focus({ preventScroll: true })
  }

  function refreshTarget() {
    if (!selection) return
    const { preview, t } = selection
    const target = preview ?? nodes.filter(n => n.actual && n.t <= t).at(-1)
    setText(targetPhase, target ? bi(...target.label) : '')
    setText(targetTime, (preview && !preview.actual ? bi('预计 ', 'Est. ') : '') + clockText(t))
  }

  hit.addEventListener('click', event => {
    const bounds = face.getBoundingClientRect()
    if (!bounds.width) return
    const x = (event.clientX - bounds.left) / bounds.width * WIDTH
    const angle = Math.asin(clamp((x - CX) / R, -1, 1))
    if (angle < 0) choose(Math.max(0, now + angle / HALF * (width / 2)))
  })

  function update(t: number, phase: string, timeline: BroadcastEvent[]) {
    if (t < now || selection?.preview && t > selection.t) closePopover()
    nodes = timeline
    const viewportWidth = face.clientWidth || 480
    const arcWidth = 2 * R * Math.sin(HALF) * viewportWidth / WIDTH
    const target = computeTargetWindow(computeMinGap(nodes.map(node => node.t), t), arcWidth)
    width = t <= now || !phases ? target : lowPassStep(width, target)
    now = t

    const path = nodes.map(node => node.phase).join('/')
    if (path !== phases) {
      closePopover()
      phases = path
      dots.replaceChildren()
      visuals = nodes.map((node, i) => {
        const dot = svg('circle', { class: 'ui-arc__dot', 'data-arc-phase': node.phase })
        const title = svg('title')
        const text = svg('text', { class: 'ui-arc__label' })
        dot.append(title)
        dots.append(dot, text)
        function select() {
          const point = nodes[i]
          if (point.actual && point.t < now) choose(point.t, dot)
          else if (previewUpcoming) choose(point.t, dot, point)
        }
        dot.addEventListener('click', select)
        dot.addEventListener('keydown', event => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          select()
        })
        return { dot, text, title }
      })
    }
    const pastStart = clamp(thetaOf(0, t, width), -HALF, 0)
    const past = t > 0 ? segment(pastStart, 0) : ''
    if (flown.getAttribute('d') !== past) {
      flown.setAttribute('d', past)
      hit.setAttribute('d', past)
    }
    const positions = nodes.map(n => {
      const theta = thetaOf(n.t, t, width)
      return { theta, ...arcPoint(theta), label: bi(...n.label) }
    })
    const labels = pickShownLabels(positions.flatMap(({ theta, x, label }, i) => Math.abs(theta) > HALF ? []
      : [{ id: String(i), theta, x: x * viewportWidth / WIDTH, halfWidth: label.length * (/[\u3000-\u9fff]/.test(label) ? 5 : 3.1) }]))
    visuals.forEach(({ dot, text, title }, i) => {
      const { theta, x, y, label } = positions[i]!
      const node = nodes[i]!
      const visible = Math.abs(theta) <= HALF
      const rewindable = visible && node.actual && node.t < t
      dot.style.display = visible ? '' : 'none'
      text.style.display = visible && labels.has(String(i)) ? '' : 'none'
      dot.classList.toggle('ui-arc__dot--actual', node.actual)
      dot.classList.toggle('ui-arc__dot--done', rewindable)
      if (rewindable || visible && previewUpcoming) {
        dot.setAttribute('tabindex', '0')
        dot.setAttribute('role', 'button')
      } else {
        dot.removeAttribute('tabindex')
        dot.removeAttribute('role')
      }
      dot.setAttribute('cx', String(x))
      dot.setAttribute('cy', String(y))
      text.setAttribute('x', String(clamp(x, 130, WIDTH - 130)))
      text.setAttribute('y', String(y - 25))
      text.classList.toggle('ui-arc__label--done', node.actual)
      setText(text, label)
      setText(title, `${label} · ${node.actual ? '' : bi('预计 ', 'Est. ')}${clockText(node.t)}`)
      if (dot.getAttribute('aria-label') !== title.textContent) dot.setAttribute('aria-label', title.textContent!)
    })
    setText(timeLabel, clockText(t))
    setText(phaseLabel, phase)
    refreshTarget()
  }
  return { element, update, closePopover, get popoverOpen() { return !bubble.hidden }, dispose: closePopover }
}
