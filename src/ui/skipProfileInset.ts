import { SIZIWANG_LZ } from '@/core/reentry/change5Returner'
import type {
  SkipReentryEvent, SkipReentryPredictionPoint as Point, SkipReentryRenderFrame as Frame,
  SkipReentryStartMode, SkipReentryTelemetrySample as Sample,
} from '@/core/reentry/types'
import { bi, type BilingualText } from '@/i18n'
import { broadcastButton as button, clockText, numberText, svg } from './broadcastUi'
import { ChevronDown, ChevronUp, createIcon } from './icons'
import { bindLocale, el, setText } from './localizedDom'

type Scale = 'full' | 'focus'
type XY = [number, number]
const width = 436, height = 220
const left = 69, right = width - 12, top = 16, bottom = height - 24
const cyan = '#58e5ff', amber = '#ffbc70', white = '#f2fbff'
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))

// 从 220 km 开始同时收紧两轴，到 150 km 时恰好容纳当前点。时间轴保留 EI 前导段。
export function profileWindow(mode: SkipReentryStartMode, altitudeM: number, nominal: readonly Point[], manual?: Scale) {
  const full = manual ? manual === 'full' : mode === 'SEPARATION_5000KM' && altitudeM >= 220_000
  const u = manual || mode === 'ENTRY_120KM' ? Number(full) : clamp((altitudeM - 150_000) / 70_000, 0, 1)
  const blend = u * u * (3 - 2 * u)
  const entry = nominal.find(p => p.altitudeM < 220_000)?.t ?? 0
  return {
    scale: full ? 'full' : 'focus',
    ceilingKm: 150 + 4850 * blend,
    start: Math.max(0, entry - 10) * (1 - blend),
    end: nominal.at(-1)?.t ?? 1,
  } as const
}

export function profileXY(p: Pick<Point, 't' | 'altitudeM'>, view: ReturnType<typeof profileWindow>): XY {
  return [left + (right - left) * (p.t - view.start) / (view.end - view.start),
    bottom - (bottom - top) * p.altitudeM / (view.ceilingKm * 1000)]
}

export function groundXY(lonDeg: number, latDeg: number): XY {
  return [((lonDeg + 180) % 360 + 360) % 360 * width / 360, (90 - latDeg) * height / 180]
}

export function blackoutSegments<T extends Pick<Point, 'blackout'>>(points: readonly T[]) {
  const segments: T[][] = []
  for (const [i, point] of points.entries()) {
    if (!point.blackout) continue
    if (!points[i - 1]?.blackout) segments.push([])
    segments.at(-1)!.push(point)
  }
  return segments
}

export function profileLabels(events: readonly SkipReentryEvent[], samples: readonly Sample[]) {
  return events.flatMap(e => {
    let text: string
    switch (e.code) {
      case 'ENTRY_INTERFACE': text = 'EI 120 km'; break
      case 'FIRST_DIP': {
        const load = samples.find(p => p.t >= e.t)?.gLoad ?? samples.at(-1)?.gLoad
        text = bi('谷底 ', 'Dip ') + (e.altitudeM / 1000).toFixed(1) + ' km / ' + numberText(load ?? NaN, 1) + 'g'
        break
      }
      case 'SKIP_APOGEE': text = bi('跃出 ', 'Apex ') + (e.altitudeM / 1000).toFixed(1) + ' km'; break
      case 'DROGUE_DEPLOY': text = bi('10 km 开伞', '10 km drogue'); break
      default: return []
    }
    return [{ point: e, text }]
  })
}

// H–V 风险区仅作示意，横坐标为惯性速度 km/s，纵坐标为海拔 km。工程图与画中画共用。
export const corridor = [
  { color: '#ff816e', edge: 0, points: [[0, 0], [2, 16], [5, 33], [8, 45], [10, 51], [11.5, 58]] },
  { color: '#659dff', edge: 150, points: [[0, 30], [2, 56], [5, 85], [7, 135], [9, 143], [11.5, 127]] },
] as const

export function createSkipTabs(labels: readonly BilingualText[], panels: HTMLElement[], select: (index: number) => void) {
  const bar = el('div', 'skip-tabs')
  bar.setAttribute('role', 'tablist')
  const tabs = labels.map((label, i) => {
    const tab = button(label, () => {
      tabs.forEach((item, j) => {
        item.tabIndex = i === j ? 0 : -1
        item.setAttribute('aria-selected', String(i === j))
        panels[j].hidden = i !== j
      })
      select(i)
    })
    tab.id = panels[i].id + '-tab'
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-controls', panels[i].id)
    panels[i].setAttribute('role', 'tabpanel')
    panels[i].setAttribute('aria-labelledby', tab.id)
    tab.tabIndex = i === 0 ? 0 : -1
    tab.setAttribute('aria-selected', String(i === 0))
    panels[i].hidden = i !== 0
    tab.onkeydown = event => {
      const index = ['ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(event.key)
      if (index < 0) return
      event.preventDefault()
      event.stopPropagation()
      const next = tabs[[(i + tabs.length - 1) % tabs.length, (i + 1) % tabs.length, 0, tabs.length - 1][index]]
      next.focus()
      next.click()
    }
    bar.append(tab)
    return tab
  })
  return bar
}

function label(x: number, y: number, text: string, fill = '#a5b9d0', anchor = 'start') {
  const node = svg('text', { x, y, fill, 'text-anchor': anchor })
  node.textContent = text
  return node
}

function path(points: readonly XY[], stroke: string, weight = 1, dash = 'none') {
  return svg('path', { d: points.map(([x, y], i) => (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)).join(''),
    stroke, 'stroke-width': weight, 'stroke-dasharray': dash, fill: 'none', 'stroke-linejoin': 'round' })
}

function tracks(plot: SVGElement, frame: Frame, flown: readonly Point[], map: (p: Point) => XY) {
  const sample = (points: readonly Point[]) => {
    const stride = Math.ceil(points.length / 800)
    return (stride > 1 ? points.filter((_, i) => i % stride === 0 || i === points.length - 1) : points).map(map)
  }
  plot.append(path(sample(frame.nominalProfile), '#b5cde375', 1.6, '3 5'),
    path(frame.predictedProfile.map(map), cyan, 2, '6 4'), path(sample(flown), white, 2.3))
  for (const segment of blackoutSegments(flown)) {
    const points = segment.map(map)
    const glow = path(points, '#bf6bff', 9)
    glow.classList.add('skip-glow')
    glow.style.animationDelay = -(frame.t % 3) + 's'
    plot.append(glow, path(points, '#ff994e', 3))
  }
  const [cx, cy] = map(frame)
  plot.append(svg('circle', { cx, cy, r: 8, fill: cyan, opacity: .24 }),
    svg('circle', { cx, cy, r: 4, fill: white, stroke: cyan, 'stroke-width': 2 }))
}

function altitudePlot(plot: SVGSVGElement, frame: Frame, flown: readonly Sample[], events: readonly SkipReentryEvent[],
  view: ReturnType<typeof profileWindow>) {
  const map = (p: Pick<Point, 't' | 'altitudeM'>) => profileXY(p, view)
  const focused = view.ceilingKm === 150
  for (let i = 0; i <= 4; i++) {
    const x = left + (right - left) * i / 4
    plot.append(path([[x, top], [x, bottom]], '#a0c6fa20'),
      label(x, bottom + 17, clockText(view.start + (view.end - view.start) * i / 4).slice(2), undefined, i === 4 ? 'end' : 'middle'))
  }
  const levels = focused ? [150, 120, 60, 10] : [1, .75, .5, .25, 0].map(v => Math.round(v * view.ceilingKm))
  for (const km of levels) {
    const y = map({ t: 0, altitudeM: km * 1000 })[1]
    const caption = km === 120 ? '120 km EI' : km === 10 ? bi('10 km 开伞', '10 km DEP') : km + ' km'
    plot.append(path([[left, y], [right, y]], '#92bbdf4d', 1, '2 3'), label(left - 6, y + 4, caption, undefined, 'end'))
  }
  plot.append(path([[left, top], [left, bottom], [right, bottom]], '#88accc77'))
  const clip = svg('svg', { x: left - 5, y: top - 6, width: right - left + 10, height: bottom - top + 12,
    viewBox: [left - 5, top - 6, right - left + 10, bottom - top + 12].join(' '), overflow: 'hidden' })
  tracks(clip, frame, flown, map)
  plot.append(clip)
  if (view.scale === 'full') {
    const zoom = profileWindow('ENTRY_120KM', 0, frame.nominalProfile)
    const preview = svg('svg', { x: 220, y: 12, width: 200, height: 96, viewBox: '45 0 390 220', overflow: 'hidden' })
    preview.append(svg('rect', { x: 45, y: 1, width: 389, height: 218, rx: 10, fill: '#0b1b2f', stroke: '#587994' }))
    tracks(preview, frame, flown, p => profileXY(p, zoom))
    plot.append(preview, label(230, 27, '0–150 km', cyan))
  }
  const placed: { x: number; y: number; w: number }[] = []
  const cursor = clockText(frame.t) + ' · ' + (frame.altitudeM / 1000).toFixed(1) + ' km'
  const marks = [{ point: frame, text: cursor }, ...(focused ? profileLabels(events, flown) : [])]
  for (const { point, text } of marks) {
    const [px, py] = map(point)
    const w = [...text].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 12 : 7), 10)
    const x = clamp(px - w / 2, left, right - w)
    const ys = [-23, 24, -46, 47, -69, 70, -92, 93].map(d => clamp(py + d, 11, bottom - 7))
    const y = ys.find(y => !placed.some(b => Math.abs(b.y - y) < 21 && x < b.x + b.w + 3 && x + w + 3 > b.x))
    if (y === undefined) continue
    placed.push({ x, y, w })
    const color = point === frame ? cyan : amber
    plot.append(path([[px, clamp(py, top, bottom)], [clamp(px, x + 4, x + w - 4), y]], color),
      svg('circle', { cx: px, cy: clamp(py, top, bottom), r: 2.6, fill: color }),
      svg('rect', { x, y: y - 10, width: w, height: 19, rx: 4, fill: '#081421ed' }),
      label(x + w / 2, y + 3.5, text, color, 'middle'))
  }
}

function groundPlot(plot: SVGSVGElement, frame: Frame, flown: readonly Point[]) {
  // 海岸线概略经纬度，和实测、预报使用同一等距圆柱投影。
  const land: XY[][] = [
    [[-17,15],[-9,31],[10,37],[32,31],[44,12],[51,11],[40,-9],[35,-25],[19,-35],[12,-16],[8,4],[-10,6],[-17,15]],
    [[-10,36],[-9,44],[4,51],[10,58],[5,63],[22,71],[48,68],[73,73],[110,75],[143,70],[179,66],[162,58],[156,48],[143,54],[132,43],[121,39],[121,24],[108,21],[106,10],[99,16],[103,2],[96,8],[91,22],[79,8],[69,24],[56,26],[52,17],[43,13],[34,30],[28,41],[14,43],[8,44],[1,37],[-10,36]],
    [[-168,66],[-145,71],[-111,73],[-70,67],[-55,51],[-75,40],[-81,25],[-97,28],[-82,9],[-106,19],[-124,40],[-132,55],[-168,66]],
    [[-81,9],[-66,12],[-47,1],[-35,-7],[-42,-22],[-55,-33],[-66,-55],[-74,-45],[-72,-19],[-81,-4],[-81,9]],
    [[113,-23],[130,-12],[138,-16],[143,-11],[154,-26],[146,-39],[131,-32],[116,-35],[113,-23]],
    [[-55,60],[-72,78],[-30,83],[-18,74],[-55,60]], [[94,6],[113,-8],[131,-4],[150,-7]], [[130,32],[145,44]],
  ]
  for (const outline of land) {
    const shore = path(outline.map(p => groundXY(...p)), '#6995ad')
    shore.setAttribute('fill', '#233e50')
    plot.append(shore)
  }
  for (let i = 1; i < 12; i++) {
    const x = width * i / 12, y = height * i / 6
    plot.append(path([[x, 0], [x, height]], '#a0c6fa25'), path([[0, y], [width, y]], '#a0c6fa25'))
  }
  const map = (p: Point) => groundXY(p.lonDeg, p.latDeg)
  tracks(plot, frame, flown, map)
  const last = frame.predictedProfile.at(-1)
  if (last) plot.append(svg('circle', { cx: map(last)[0], cy: map(last)[1], r: 6, stroke: cyan, fill: 'none' }))
  const [x, y] = groundXY(SIZIWANG_LZ.longitude, SIZIWANG_LZ.latitude)
  plot.append(path([[x - 9, y], [x + 9, y]], amber, 2), path([[x, y - 9], [x, y + 9]], amber, 2),
    label(x, y - 15, bi('四子王旗', 'Siziwang'), amber, 'middle'), label(8, 212, '180°W'), label(427, 212, '180°E', undefined, 'end'))
}

function corridorPlot(plot: SVGSVGElement, frame: Frame, flown: readonly Point[]) {
  const map = (v: number, h: number): XY => [left + v * (right - left) / 11.5, bottom - h * 1.2]
  for (const { points, color, edge } of corridor) {
    const area = path([map(0, edge), ...points.map(([v, h]) => map(v, h)), map(11.5, edge)], color)
    area.setAttribute('fill', color + '33')
    plot.append(area)
  }
  for (const h of [0, 60, 120, 150]) plot.append(label(left - 6, map(0, h)[1] + 4, h + ' km', undefined, 'end'))
  for (const v of [0, 3, 6, 9, 11]) plot.append(label(map(v, 0)[0], 213, v + ' km/s', undefined, 'middle'))
  plot.append(label(left + 8, 35, bi('弹飞上界 · 示意', 'Skip-out · schematic'), '#9ec4ff'),
    label(409, 183, bi('过载下界', 'Overload'), '#ffac95', 'end'))
  tracks(plot, frame, flown, p => map(p.speedMps / 1000, Math.min(150, p.altitudeM / 1000)))
}

function cislunarPlot(plot: SVGSVGElement, frame: Frame) {
  const active = frame.orbiter && (frame.phase === 'ORBITER_SEPARATION' || frame.phase === 'APPROACH_COAST') ? 3 : 4
  plot.append(svg('circle', { cx: 50, cy: 126, r: 22, fill: '#9bafc3' }),
    svg('circle', { cx: 50, cy: 126, r: 31, stroke: '#93a3b9', fill: 'none' }),
    svg('circle', { cx: 367, cy: 134, r: 55, stroke: '#66baff', fill: '#164979' }),
    svg('path', { d: 'M65 99 Q145 -5 285 58 Q306 68 319 89 Q330 100 346 71 Q368 44 394 86',
      stroke: white, fill: 'none', 'stroke-width': 2, 'stroke-dasharray': '5 3' }))
  const nodes = [
    [65, 99, 54, 180, bi('月轨 200 km', 'Moon 200 km')], [135, 47, 116, 27, 'TEI 1 / 2'],
    [211, 36, 212, 91, bi('月地转移 112 h', 'Transfer 112 h')],
    [285, 58, 311, 27, bi('5,000 km 分离', '5,000 km separation')],
    [394, 86, 366, 136, bi('跳跃再入', 'Skip entry')],
  ] as const
  nodes.forEach(([cx, cy, x, y, text], i) => {
    const color = i === active ? amber : white
    if (i === active) plot.append(svg('circle', { cx, cy, r: 11, fill: amber, opacity: .28 }))
    plot.append(svg('circle', { cx, cy, r: i === active ? 5 : 3, fill: color }), label(x, y, text, color, 'middle'))
  })
  plot.append(label(367, 158, bi('四子王旗', 'Siziwang'), white, 'middle'))
}

export function createSkipProfileInset() {
  const element = el('aside', 'skip-inset')
  const panels = ['altitude', 'track', 'cislunar'].map(name => {
    const panel = el('section')
    panel.id = 'skip-' + name
    return panel
  })
  let tab = 0, corridorView = false, collapsed = false, manual: Scale | undefined
  let lowest = Infinity
  let latest: { frame: Frame; samples: readonly Sample[]; events: readonly SkipReentryEvent[]; mode: SkipReentryStartMode } | undefined
  const titles: readonly BilingualText[] = [['高度-时间', 'Altitude–Time'], ['航迹 / 走廊', 'Track / H–V'], ['地月总览', 'Cislunar']] as const
  const tabs = createSkipTabs(titles, panels, i => { tab = i; collapsed = false; draw() })
  bindLocale(tabs, ['再入视图', 'Entry views'], 'aria-label')
  const toggle = button(['折叠剖面', 'Collapse profile'], () => { collapsed = !collapsed; draw() }, ChevronUp, true)
  const heading = el('div', 'skip-inset-head')
  heading.append(tabs, toggle)
  const focus = button(['再入聚焦 0–150 km', 'Entry 0–150 km'], () => { manual = 'focus'; draw() })
  const full = button(['全程 0–5,000 km', 'Full 0–5,000 km'], () => { manual = 'full'; draw() })
  const ground = button(['星下点航迹', 'Ground track'], () => { corridorView = false; draw() })
  const hv = button(['速度—高度走廊', 'H–V corridor'], () => { corridorView = true; draw() })
  for (const [i, buttons] of [[focus, full], [ground, hv]].entries()) {
    const group = el('div', 'skip-scale')
    group.append(...buttons)
    panels[i].append(group)
  }
  const plot = svg('svg', { viewBox: '0 0 436 220', class: 'skip-plot', role: 'img' })
  const legend = el('div', 'skip-legend')
  legend.append(el('span', '', ['标称', 'Nominal']), el('span', '', ['NPC 预测', 'NPC']),
    el('span', '', ['实飞', 'Flown']), el('span', '', ['黑障', 'Blackout']))
  const summary = el('div', 'skip-summary')
  const stats = ['h', 'Vz', 'R', 'G'].map(key => {
    const value = el('strong'), row = el('span', '', key + ' ')
    row.append(value)
    summary.append(row)
    return value
  })
  const body = el('div')
  body.append(...panels, legend, summary)
  element.append(heading, body)

  function draw() {
    if (!latest) return
    if (body.hidden !== collapsed || !toggle.hasAttribute('aria-expanded')) {
      body.hidden = collapsed
      toggle.setAttribute('aria-expanded', String(!collapsed))
      const copy = collapsed ? ['展开剖面', 'Expand profile'] as const : ['折叠剖面', 'Collapse profile'] as const
      bindLocale(toggle, copy, 'aria-label')
      bindLocale(toggle, copy, 'title')
      toggle.replaceChildren(createIcon(collapsed ? ChevronDown : ChevronUp))
    }
    if (collapsed || element.hidden) return
    const { frame, samples, events, mode } = latest
    const flown = samples.at(-1)?.t === frame.t ? samples : [...samples, frame]
    if (plot.parentElement !== panels[tab]) panels[tab].append(plot)
    plot.replaceChildren()
    plot.setAttribute('aria-label', bi(...titles[tab]) + ' · ' + clockText(frame.t))
    legend.hidden = tab === 2
    if (tab === 0) {
      const view = { ...profileWindow(mode, lowest, frame.nominalProfile, manual) }
      view.end = Math.max(view.end, frame.t, frame.predictedProfile.at(-1)?.t ?? 0)
      element.dataset.scale = view.scale
      focus.setAttribute('aria-pressed', String(view.scale === 'focus'))
      full.setAttribute('aria-pressed', String(view.scale === 'full'))
      altitudePlot(plot, frame, flown, events, view)
    } else if (tab === 1) {
      ground.setAttribute('aria-pressed', String(!corridorView))
      hv.setAttribute('aria-pressed', String(corridorView))
      if (corridorView) corridorPlot(plot, frame, flown)
      else groundPlot(plot, frame, flown)
    } else cislunarPlot(plot, frame)
    const values = [(frame.altitudeM / 1000).toFixed(1) + ' km', frame.verticalSpeedMps.toFixed(1) + ' m/s',
      frame.distanceToTargetKm.toFixed(1) + ' km', frame.gLoad.toFixed(2) + ' g']
    stats.forEach((v, i) => setText(v, values[i]))
  }

  return { element, reset() { manual = undefined; lowest = Infinity; latest = undefined },
    update(frame: Frame, samples: readonly Sample[], events: readonly SkipReentryEvent[], mode: SkipReentryStartMode) {
      if (latest && frame.t < latest.frame.t) { manual = undefined; lowest = Infinity }
      lowest = Math.min(lowest, frame.altitudeM)
      latest = { frame, samples, events, mode }
      draw()
    } }
}
