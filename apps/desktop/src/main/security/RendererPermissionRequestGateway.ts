import type electron from 'electron'

export type RendererPermissionRequestHandler =
  NonNullable<Parameters<electron.Session['setPermissionRequestHandler']>[0]>

type ElectronSessionPermissionRequestSink = {
  setPermissionRequestHandler(handler: RendererPermissionRequestHandler): void
}

class RendererPermissionRequestGateway {
  private electronSession: Nullable<ElectronSessionPermissionRequestSink> = null
  private rendererIpcHandler: Nullable<RendererPermissionRequestHandler> = null
  private browserHandler: Nullable<RendererPermissionRequestHandler> = null
  private installed = false

  public install(electronSession: ElectronSessionPermissionRequestSink): void {
    if (this.electronSession === electronSession && this.installed) return

    this.electronSession = electronSession
    this.electronSession.setPermissionRequestHandler(this.handlePermissionRequest)
    this.installed = true
  }

  public setRendererIpcPermissionRequestHandler(
    handler: RendererPermissionRequestHandler
  ): () => void {
    this.rendererIpcHandler = handler

    return () => {
      if (this.rendererIpcHandler === handler) {
        this.rendererIpcHandler = null
      }
    }
  }

  public setBrowserPermissionRequestHandler(
    handler: RendererPermissionRequestHandler
  ): () => void {
    this.browserHandler = handler

    return () => {
      if (this.browserHandler === handler) {
        this.browserHandler = null
      }
    }
  }

  private readonly handlePermissionRequest: RendererPermissionRequestHandler = (
    webContents,
    permission,
    callback,
    details
  ) => {
    const handler = this.browserHandler ?? this.rendererIpcHandler
    if (handler) {
      handler(webContents, permission, callback, details)
      return
    }

    callback(false)
  }
}

const defaultRendererPermissionRequestGateway = new RendererPermissionRequestGateway()

export { defaultRendererPermissionRequestGateway, RendererPermissionRequestGateway }
