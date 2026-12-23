interface ContainerState {
  deviceType: 'phone' | 'tablet' | 'desktop' | 'unknown'
  orientation: 'portrait' | 'landscape'
  immersive: boolean
  viewport: { width: number; height: number }
  safeArea: { top: number; bottom: number; left: number; right: number }
}

export interface ToySDK {
  isSupport(ability: string): Promise<boolean>
  share(req: { path: string }): Promise<void>
  getQrCode(req: { path: string }): Promise<{ base64: string; url: string }>
  saveImageToAlbum(req: { base64Data: string; hintMsg?: string }): Promise<{ localPath: string }>
  getCloudStorage(keys?: string[]): Promise<Record<string, string>>
  setCloudStorage(items: Record<string, string>): Promise<void>
  removeCloudStorage(keys: string[]): Promise<void>
  getContainerState(): Promise<ContainerState>
  onContainerChange(listener: (state: ContainerState) => void): () => void
  onPageClose(listener: () => void): () => void
}

export function getToy(): ToySDK | undefined {
  return (window as Window & { toy?: ToySDK }).toy
}

export function watchContainer(root: HTMLElement, flush: () => void) {
  // 发布后台在网页上模拟手机胶囊，Web SDK 不提供容器状态。
  const query = new URLSearchParams(location.search)
  if (query.get('preview') === '1' && query.get('mobile') === '1') root.dataset.toyHeader = 'preview'

  const sdk = getToy()
  if (!sdk) return
  function apply({ deviceType, orientation, immersive, viewport, safeArea }: ContainerState) {
    // 沉浸状态不代表全屏。原生安全区已包含胶囊，零值也要覆盖预览的留白。
    if (deviceType === 'phone' && orientation === 'portrait' && immersive && safeArea.top > 0) {
      root.dataset.toyHeader = 'immersive'
    } else delete root.dataset.toyHeader
    root.style.width = viewport.width + 'px'
    root.style.height = viewport.height + 'px'
    for (const [edge, px] of Object.entries(safeArea)) root.style.setProperty('--safe-' + edge, px + 'px')
  }
  void sdk.isSupport('onContainerChange').then(async ok => {
    if (ok) {
      sdk.onContainerChange(apply) // 订阅时即收到首帧完整状态。
    } else if (await sdk.isSupport('getContainerState')) {
      // 连续转屏或切换半屏时，较早发出的读取可能更晚返回。
      let latestRead = 0
      const read = () => {
        const request = ++latestRead
        return sdk.getContainerState().then(state => {
          if (request === latestRead) apply(state)
        }).catch(() => {})
      }
      window.addEventListener('resize', read)
      await read()
    }
  }).catch(() => {}) // 旧宿主仍使用 CSS 安全区
  void sdk.isSupport('onPageClose').then(ok => {
    if (ok) sdk.onPageClose(flush)
  }).catch(() => {})
}
