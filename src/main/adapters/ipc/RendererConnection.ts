type NavigationListener = (details: Electron.WebContentsDidStartNavigationEventParams) => void

/** 主进程只观察 renderer 连接；页面绑定的业务资源由订阅方持有。 */
export interface RendererConnection {
  readonly id: number
  isDestroyed(): boolean
  once(event: 'destroyed' | 'render-process-gone', listener: () => void): unknown
  on(event: 'did-start-navigation', listener: NavigationListener): unknown
  removeListener(event: 'destroyed' | 'render-process-gone', listener: () => void): unknown
  removeListener(event: 'did-start-navigation', listener: NavigationListener): unknown
}

/** 页面替换、崩溃或窗口销毁结束 renderer 连接；同文档路由与子 frame 导航不受影响。 */
export function subscribeRendererDisconnection(
  sender: RendererConnection,
  listener: () => void
): () => void {
  const detach = (): void => {
    sender.removeListener('destroyed', disconnect)
    sender.removeListener('render-process-gone', disconnect)
    sender.removeListener('did-start-navigation', onNavigation)
  }
  const disconnect = (): void => {
    detach()
    listener()
  }
  const onNavigation: NavigationListener = (details) => {
    if (details.isMainFrame && !details.isSameDocument) disconnect()
  }
  sender.once('destroyed', disconnect)
  sender.once('render-process-gone', disconnect)
  sender.on('did-start-navigation', onNavigation)
  return detach
}
