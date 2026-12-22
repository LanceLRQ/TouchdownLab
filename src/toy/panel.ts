import { Camera, Copy, FastForward, FlaskConical, History, Play, Share2, SlidersHorizontal } from 'lucide'
import { MISSION_MODULES } from '@/app/missionModules'
import { isAsteroidProfile, isLunarProfile, isMarsProfile, isSkipReentryProfile, type RoutedMission } from '@/app/viewState'
import { formatClock } from '@/core/missionClock'
import { bi, onLocaleChange, type BilingualText } from '@/i18n'
import { broadcastButton } from '@/ui/broadcastUi'
import type { createHomeLobby } from '@/ui/homeLobby'
import { ASTEROID_PROFILES, LUNAR_PROFILE_DETAILS, MARS_PROFILE_DETAILS } from '@/ui/homeLobbyDomains'
import { createInfoModal } from '@/ui/infoModal'
import { bindLocale, el, refreshLocalized } from '@/ui/localizedDom'
import { saveScreenshot } from './capture'
import { getToy, watchContainer } from './sdk'
import { sharePath } from './share'
import type { createToyStorage, ToyReplay } from './storage'
import './panel.css'

interface Actions {
  currentMission(): RoutedMission
  replay(): ToyReplay | undefined
  suspendFlight(): () => void
  rememberReplay(): void
  open(mission: RoutedMission, replay?: ToyReplay): Promise<void>
  toggleJump(): void
}

function title(id: RoutedMission) {
  if (isMarsProfile(id)) return bi('天问一号', 'Tianwen-1') + ' · ' + bi(...MARS_PROFILE_DETAILS[id].label)
  if (isLunarProfile(id) || isSkipReentryProfile(id)) return bi(...LUNAR_PROFILE_DETAILS[id].label)
  if (isAsteroidProfile(id)) {
    const label: BilingualText = ASTEROID_PROFILES.find(p => p.id === id)!.label
    return bi('天问二号', 'Tianwen-2') + ' · ' + bi(...label)
  }
  const vehicle = Object.values(MISSION_MODULES).find(v => v.profiles.some(p => p.id === id))!
  return vehicle.title + ' · ' + vehicle.profiles.find(p => p.id === id)!.label
}

const LAB = ['我的实验室', 'My Lab'] as const
const SHARE = ['分享', 'Share'] as const

export function createToyPanel(viewport: HTMLElement, home: ReturnType<typeof createHomeLobby>,
  store: ReturnType<typeof createToyStorage>, actions: Actions) {
  const root = viewport.parentElement!
  const lab = createInfoModal('toy-lab', LAB, LAB)
  const links = createInfoModal('toy-links', SHARE, SHARE)
  const status = el('div', 'toy-status')
  status.setAttribute('role', 'status')
  let timer: ReturnType<typeof setTimeout>
  function notify(message: BilingualText) {
    clearTimeout(timer)
    status.textContent = bi(...message)
    timer = setTimeout(() => { status.textContent = '' }, 3200)
  }

  const expired: BilingualText = ['登录状态已变化，请重新打开 Toy', 'Sign-in changed. Reopen Toy to continue saving.']
  function renderLab() {
    const { last, drafts, replay } = store
    const body = lab.body
    body.replaceChildren()
    function entry(id: RoutedMission, icon: typeof Play, saved?: ToyReplay) {
      const text = saved ? bi('继续复盘', 'Resume replay') + ' · ' + formatClock(saved.t) : title(id)
      body.append(broadcastButton([text, text], () => {
        lab.close()
        void actions.open(id, saved)
      }, icon))
    }
    if (replay) entry('TW2_REHEARSAL_REPLAY', Play, replay)
    if (last) {
      body.append(el('h3', undefined, ['最近任务', 'Recent mission']))
      entry(last, History)
    }
    if (drafts.length) {
      body.append(el('h3', undefined, ['已存参数', 'Saved parameters']))
      for (const id of drafts) entry(id, SlidersHorizontal)
    }
    if (store.status === 'expired') {
      body.append(el('p', undefined, expired), broadcastButton(['重新加载', 'Reload'], () => location.reload()))
      return
    }
    if (!last && !drafts.length && !replay) {
      body.append(el('p', undefined, ['调整任务参数或启动模拟后，记录会出现在这里。', 'Configure or start a mission to see it here.']))
    }
    const labels = {
      cloud: ['已启用私有云存档', 'Private cloud storage enabled'],
      local: ['本机存档', 'Local storage'],
      limited: ['同步受限，请稍后再试', 'Sync limited. Try again later.'],
      unsynced: ['部分更改仅保留在本次会话', 'Some changes are only saved for this session'],
      loading: ['正在读取存档', 'Loading saved data'],
      oversize: ['超长参数仅在原设备可用', 'Large parameters are available on the original device only.'],
    } as const
    body.append(el('small', undefined, labels[store.status]))
  }

  // 原生面板和切后台可能重叠，等两者都结束再恢复原播放状态。
  let busy = false
  let resume: (() => void) | undefined
  function syncPlayback() {
    if (busy || document.hidden) resume ??= actions.suspendFlight()
    else { resume?.(); resume = undefined }
  }
  function flush() {
    actions.rememberReplay()
    void store.flush()
  }
  store.onExpired(() => {
    if (lab.element.open) renderLab()
    else notify(expired)
  })
  watchContainer(root, flush)
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush()
    else void store.checkOwner()
    syncPlayback()
  })

  async function perform(action: () => Promise<void>, failure: BilingualText) {
    if (busy) return
    busy = true
    syncPlayback()
    try {
      await action()
    } catch (error) {
      const reason = error as { type?: string; saveReason?: string }
      if (reason?.saveReason === 'permission_denied' || reason?.type === 'permission_denied') {
        notify(['请允许哔哩哔哩访问相册后重试', 'Allow photo access and try again'])
      } else if (reason?.saveReason !== 'user_cancelled' && reason?.type !== 'user_cancelled') notify(failure)
    } finally {
      busy = false
      syncPlayback()
    }
  }

  function savePhoto(filename?: string) {
    void perform(async () => {
      const result = await saveScreenshot(viewport, filename)
      notify(result === 'album' ? ['已保存到相册', 'Saved to album'] : ['已开始下载截图', 'Screenshot download started'])
    }, ['截图保存失败，请重试', 'Could not save screenshot. Try again.'])
  }

  function share(flight: boolean) {
    const path = sharePath(flight ? 'flight' : home.stage === 'prepare' ? 'prepare' : 'home', actions.currentMission(), actions.replay())
    home.dismissOverlay()
    void perform(async () => {
      const sdk = getToy()
      if (sdk && await sdk.isSupport('share').catch(() => false)) return sdk.share({ path })
      const qr = sdk && await sdk.isSupport('getQrCode').catch(() => false)
        ? await sdk.getQrCode({ path }).catch(() => undefined) : undefined
      links.body.replaceChildren()
      if (qr) {
        const image = el('img')
        image.src = qr.base64
        image.alt = bi('分享二维码', 'Share QR code')
        links.body.append(image)
      }
      const input = el('input')
      input.readOnly = true
      input.value = qr?.url ?? new URL(path, location.href).href
      bindLocale(input, ['分享链接', 'Share link'], 'aria-label')
      input.onclick = () => input.select()
      const copy = broadcastButton(['复制链接', 'Copy link'], async () => {
        try {
          await navigator.clipboard.writeText(input.value)
          links.close()
          notify(['已复制链接', 'Link copied'])
        } catch {
          input.select()
          bindLocale(copy.querySelector('span')!, ['请手动复制选中的链接', 'Copy the selected link manually'])
        }
      }, Copy)
      links.body.append(input, copy)
      links.open()
      await new Promise<void>(resolve => links.element.addEventListener('close', () => resolve(), { once: true }))
    }, ['暂时无法分享，请重试', 'Sharing unavailable. Try again.'])
  }

  home.secondary.append(broadcastButton(LAB, () => { home.dismissOverlay(); renderLab(); lab.open() }, FlaskConical, true),
    broadcastButton(SHARE, () => share(false), Share2, true))
  // 各领域按需装配工具菜单，打开时按当前任务更新操作。
  root.addEventListener('toggle', event => {
    const menu = event.target
    if (!(menu instanceof HTMLDetailsElement) || !menu.open || !menu.matches('.ui-top__tools')) return
    const tools = menu.querySelector('.ui-top__tools-options')!
    const row = el('div', 'toy-tools')
    const label: BilingualText = actions.replay() ? ['分享这一刻', 'Share this moment'] : ['分享当前任务', 'Share mission']
    row.append(broadcastButton(label, () => { menu.open = false; share(true) }, Share2),
      broadcastButton(['保存截图', 'Save screenshot'], () => { menu.open = false; savePhoto() }, Camera))
    tools.querySelector('.toy-tools')?.remove()
    tools.prepend(row)
  }, true)

  const jump = broadcastButton(['跳到捕获阶段', 'Skip to catch'], actions.toggleJump, FastForward)
  jump.classList.add('toy-jump')
  jump.hidden = true
  root.append(lab.element, links.element, status, jump)
  onLocaleChange(() => {
    if (lab.element.open) renderLab()
    refreshLocalized(lab.element)
    refreshLocalized(links.element)
    refreshLocalized(jump)
  })
  let state = 'hidden'
  return {
    dialogs: [lab, links],
    refreshLab() { if (lab.element.open) renderLab() },
    savePhoto: () => savePhoto('Tianwen-1-Zhurong'),
    setJump(next: 'start' | 'cancel' | 'hidden') {
      if (next === state) return
      state = next
      jump.hidden = next === 'hidden'
      bindLocale(jump.querySelector('span')!, next === 'cancel' ? ['取消快进', 'Cancel skip'] : ['跳到捕获阶段', 'Skip to catch'])
    },
  }
}
