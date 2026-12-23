import { IpcChannel } from '@velaros/ipc'
import { AppError } from '@velaros-ai/velaros/core/error'

import type { FeatureActionService } from '../../application/services/FeatureActionService'
import { IpcEndpoint } from './IpcEndpoint'

/** 动作只接受受信主 frame 点击；页面导航、关闭及 IPC 释放会撤回未结束的执行。 */
export class FeatureActionIpc extends IpcEndpoint {
  public constructor(private readonly actions: FeatureActionService) {
    super()
  }

  protected registerHandlers(): void {
    const lifecycle = new AbortController()
    this.onRelease(() => lifecycle.abort(new AppError('CANCELLED', 'Feature action IPC closed')))
    this.handleResult(IpcChannel.Features_InvokeAction, async (event, request) => {
      const sender = event.sender
      const caller = new AbortController()
      const cancel = (): void =>
        caller.abort(new AppError('CANCELLED', 'Feature action caller closed'))
      const navigate = (
        details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>
      ): void => {
        if (details.isMainFrame && !details.isSameDocument) cancel()
      }
      sender.once('destroyed', cancel)
      sender.once('render-process-gone', cancel)
      sender.on('did-start-navigation', navigate)
      try {
        return await this.actions.invoke(
          request,
          AbortSignal.any([caller.signal, lifecycle.signal])
        )
      } finally {
        sender.removeListener('destroyed', cancel)
        sender.removeListener('render-process-gone', cancel)
        sender.removeListener('did-start-navigation', navigate)
      }
    })
  }
}
