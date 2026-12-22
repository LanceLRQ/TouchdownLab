import type { createToyStorage } from './storage'

export let toyStore: ReturnType<typeof createToyStorage> | undefined

// 仅在 Toy 入口装配，避免普通站点提前加载天问二号复盘数据。
export async function initToyEntry(search: string) {
  if (import.meta.env.MODE !== 'toy') return
  const [{ createToyStorage }, { readShare, replayPoint }] = await Promise.all([import('./storage'), import('./share')])
  toyStore = createToyStorage()
  return {
    share: readShare(search),
    historyReplay() {
      const point = history.state?.toyReplay
      if (point) return replayPoint(point.t, point.cam)
    },
  }
}
