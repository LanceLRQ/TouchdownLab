interface ContainerState {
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
  onContainerChange(listener: (state: ContainerState) => void): () => void
  onPageClose(listener: () => void): () => void
}

export function getToy(): ToySDK | undefined {
  return (window as Window & { toy?: ToySDK }).toy
}

export function watchContainer(root: HTMLElement, flush: () => void) {
  const sdk = getToy()
  if (!sdk) return
  // 注册后首条通知即为当前状态。安全区已包含胶囊按钮，单位是 CSS 像素。
  void sdk.isSupport('onContainerChange').then(ok => {
    if (ok) sdk.onContainerChange(({ viewport, safeArea }) => {
      root.style.width = viewport.width + 'px'
      root.style.height = viewport.height + 'px'
      for (const [edge, px] of Object.entries(safeArea)) root.style.setProperty('--safe-' + edge, px + 'px')
    })
  }).catch(() => {}) // 旧宿主仍使用 CSS 安全区
  void sdk.isSupport('onPageClose').then(ok => {
    if (ok) sdk.onPageClose(flush)
  }).catch(() => {})
}
