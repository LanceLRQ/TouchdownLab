import { broadcastButton as button } from './broadcastUi'
import type { createHudVisibility } from './hudVisibility'
import { ArrowLeft, createIcon, FileText, Info, PanelRight, Wrench } from './icons'
import type { createInfoModal } from './infoModal'
import { bindLocale, createLanguageToggle, el } from './localizedDom'
import { attachTooltip } from './tooltip'

export function createBroadcastHeader(title: string, drawerId: string, visibility: ReturnType<typeof createHudVisibility>,
  spec: ReturnType<typeof createInfoModal>, callbacks: { onHome(): void; onDisclaimer(trigger: HTMLElement): void }) {
  const header = el('header', 'ui-top ui-topbar lunar-top tw2-top')
  const left = el('div', 'ui-top__left tw2-top__mission')
  const back = button(['返回大厅', 'Lobby'], callbacks.onHome, ArrowLeft)
  bindLocale(back, ['返回大厅', 'Lobby'], 'aria-label')
  back.classList.add('ui-top__return')
  const live = el('span', 'ui-top__live tw2-live', 'LIVE')
  const missionName = el('strong', 'tw2-title lunar-title', title)
  const phase = el('span', 'tw2-phase lunar-phase')
  phase.dataset.phase = ''
  const count = el('span', 'tw2-phase-count')
  const fpsLabel = el('small', 'tw2-fps')
  const status = el('div', 'tw2-top__status lunar-status')
  const relay = el('small', 'lunar-relay-chip')
  status.append(phase, count, fpsLabel, relay)
  left.append(back, live, missionName, status)
  const topActions = el('div', 'ui-top__actions')
  const drawerToggle = button(['工程数据面板', 'Engineering panel'], () => visibility.setVisible('drawer', !visibility.isVisible('drawer')), PanelRight, true)
  drawerToggle.classList.add('ui-top__drawer')
  drawerToggle.setAttribute('aria-controls', drawerId)
  drawerToggle.setAttribute('aria-keyshortcuts', 'E')
  attachTooltip(drawerToggle, ['工程数据面板', 'Engineering panel'], { shortcut: 'E' })
  const tools = el('details', 'ui-top__tools')
  const toolsTrigger = el('summary', 'ui-button ui-button--icon-only')
  toolsTrigger.append(createIcon(Wrench, { size: 16 }))
  bindLocale(toolsTrigger, ['任务工具', 'Mission tools'], 'aria-label')
  attachTooltip(toolsTrigger, ['任务工具', 'Mission tools'])
  const toolsOptions = el('div', 'ui-top__tools-options')
  tools.append(toolsTrigger, toolsOptions)
  const specTrigger = button(['参数说明书', 'Technical dossier'], () => spec.open(specTrigger), FileText, true)
  const disclaimerTrigger = button(['免责声明', 'Disclaimer'], () => callbacks.onDisclaimer(disclaimerTrigger), Info, true)
  specTrigger.setAttribute('aria-haspopup', 'dialog')
  specTrigger.setAttribute('aria-controls', spec.element.id)
  disclaimerTrigger.setAttribute('aria-haspopup', 'dialog')
  attachTooltip(back, ['返回大厅', 'Lobby'])
  attachTooltip(specTrigger, ['参数说明书', 'Technical dossier'])
  attachTooltip(disclaimerTrigger, ['免责声明', 'Disclaimer'])
  topActions.append(drawerToggle, visibility.menu, tools, createLanguageToggle(), specTrigger, disclaimerTrigger)
  header.append(left, topActions)
  return { header, live, missionName, phase, count, fpsLabel, relay, drawerToggle, tools, toolsTrigger, toolsOptions }
}
