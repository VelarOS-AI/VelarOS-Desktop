import { IpcChannel } from '@velaros/ipc'

import type { FeatureService } from '../../application/services/FeatureService'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'
import { typedIpc } from './IpcTransport'

/** 所有能力来源使用同一组管理通道和变更广播。 */
class FeatureIpc extends IpcEndpoint implements IpcAdapter {
  private readonly installations = new Set<{ requestId: string }>()
  public constructor(private readonly features: FeatureService) {
    super()
  }
  protected registerHandlers(): void {
    this.onRelease(
      this.features.subscribe((change, memberDefaultsChanged) => {
        typedIpc.renderer.broadcast(IpcChannel.Features_Changed, change)
        if (memberDefaultsChanged) typedIpc.renderer.broadcast(IpcChannel.People_Changed, undefined)
      })
    )
    this.handleResult(IpcChannel.Features_List, () => this.features.catalog())
    this.handleResult(IpcChannel.Features_ReadInstructions, (_event, selection) =>
      this.features.readInstructions(selection)
    )
    this.handleResult(IpcChannel.Features_Install, async (_event, request) => {
      // 每次调用独占取消记录；重复 id 的失败回执不能删除仍在执行的那次安装。
      const installation = { requestId: request.requestId }
      this.installations.add(installation)
      try {
        await this.features.install(request)
      } finally {
        this.installations.delete(installation)
      }
    })
    this.handleResult(IpcChannel.Features_CancelInstall, (_event, request) =>
      this.features.cancel(request.requestId)
    )
    this.handleResult(IpcChannel.Features_Remove, (_event, request) =>
      this.features.remove(request.id)
    )
    this.onRelease(() => {
      for (const { requestId } of this.installations) this.features.cancel(requestId)
    })
  }
}

/** 能力安装和会话租约由 Feature 服务持有，IPC 释放不提前回收运行文件。 */
export function createFeatureIpc(features: FeatureService): IpcAdapter {
  return new FeatureIpc(features)
}
