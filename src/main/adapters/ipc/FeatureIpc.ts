import { IpcChannel } from '@velaros/ipc'

import type { FeatureService } from '../../application/services/FeatureService'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'
import { typedIpc } from './IpcTransport'

/** 所有能力来源使用同一组管理通道和变更广播。 */
class FeatureIpc extends IpcEndpoint implements IpcAdapter {
  private readonly installations = new Set<string>()
  public constructor(private readonly features: FeatureService) {
    super()
  }
  protected registerHandlers(): void {
    this.onRelease(
      this.features.subscribe(() =>
        typedIpc.renderer.broadcast(IpcChannel.Features_Changed, undefined)
      )
    )
    this.handleResult(IpcChannel.Features_List, () => this.features.catalog())
    this.handleResult(IpcChannel.Features_Install, async (_event, request) => {
      this.installations.add(request.requestId)
      try {
        await this.features.install(request)
      } finally {
        this.installations.delete(request.requestId)
      }
    })
    this.handleResult(IpcChannel.Features_CancelInstall, (_event, request) =>
      this.features.cancel(request.requestId)
    )
    this.handleResult(IpcChannel.Features_SetEnabled, (_event, request) =>
      this.features.setEnabled(request.id, request.enabled)
    )
    this.handleResult(IpcChannel.Features_Remove, (_event, request) =>
      this.features.remove(request.id)
    )
    this.onRelease(() => {
      for (const id of this.installations) this.features.cancel(id)
    })
  }
}

/** 能力安装和会话租约由 Feature 服务持有，IPC 释放不提前回收运行文件。 */
export function createFeatureIpc(features: FeatureService): IpcAdapter {
  return new FeatureIpc(features)
}
