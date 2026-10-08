import { IpcChannel } from '@velaros/ipc'

import type { BrowserPreviewServiceApi } from '../../application/services/BrowserPreviewService'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'
import { typedIpc } from './IpcTransport'

class BrowserPreviewIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly service: BrowserPreviewServiceApi) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Chat_StartBrowserPreviewStream, (event, request) => {
      const sender = event.sender
      return this.service.start(
        {
          id: sender.id,
          isDestroyed: () => sender.isDestroyed(),
          onDestroyed: (listener) => {
            sender.once('destroyed', listener)
            return () => {
              sender.removeListener('destroyed', listener)
            }
          },
          send: (frame) =>
            typedIpc.renderer.send(sender, IpcChannel.Chat_BrowserPreviewEvent, frame),
        },
        request
      )
    })
    this.handleResult(IpcChannel.Chat_StopBrowserPreviewStream, (event) =>
      this.service.stop(event.sender.id)
    )
  }
}

/** 预览通道独立注册；流资源由应用持有的预览服务回收。 */
export function createBrowserPreviewIpc(service: BrowserPreviewServiceApi): IpcAdapter {
  return new BrowserPreviewIpc(service)
}
