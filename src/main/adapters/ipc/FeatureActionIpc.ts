import { IpcChannel } from '@velaros/ipc'

import type { FeatureActionService } from '../../application/services/FeatureActionService'
import { IpcEndpoint } from './IpcEndpoint'

/** 动作只接受受信主 frame 点击；页面导航、关闭及 IPC 释放会撤回未结束的执行。 */
export class FeatureActionIpc extends IpcEndpoint {
  public constructor(private readonly actions: FeatureActionService) {
    super()
  }

  protected registerHandlers(): void {
    this.handleCancellableResult(IpcChannel.Features_InvokeAction, (_event, signal, request) =>
      this.actions.invoke(request, signal)
    )
  }
}
