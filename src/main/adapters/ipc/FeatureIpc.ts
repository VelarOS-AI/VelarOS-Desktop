import { inspectEnvironment } from '@velaros-ai/host-runtime/EnvironmentManager'
import { IpcChannel } from '@velaros/ipc'
import { AppError } from '@velaros-ai/velaros/core/error'

import { withLocalTools } from '../../infrastructure/storage/LocalTools'
import type { FeatureService } from '../../application/services/FeatureService'
import { pickFeatureArchiveDestination } from '../windows/FeatureArchiveDialog'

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
    this.handleResult(IpcChannel.Features_List, async () => ({
      profile: this.features.profile,
      environment: await inspectEnvironment(),
      features: await withLocalTools(await this.features.settingsCatalog()),
    }))
    this.handleResult(IpcChannel.Features_RefreshDistributions, () =>
      this.features.refreshDistributions()
    )
    this.handleResult(IpcChannel.Features_GetInstallProgress, () =>
      this.features.distributions.installProgress()
    )
    this.onRelease(
      this.features.distributions.subscribeProgress((progress) =>
        typedIpc.renderer.broadcast(IpcChannel.Features_InstallProgress, progress)
      )
    )
    this.handleResult(IpcChannel.Features_SetEnabled, (_event, request) =>
      this.features.setEnabled(request.id, request.enabled)
    )
    this.handleResult(IpcChannel.Features_ReadInstructions, (_event, selection) =>
      this.features.readInstructions(selection)
    )
    let exporting = false
    this.handleCancellableResult(IpcChannel.Features_Export, async (event, signal, selection) => {
      if (exporting) throw new AppError('CONFLICT', 'Feature export is already in progress')
      exporting = true
      try {
        const destination = await pickFeatureArchiveDestination(event, selection.id)
        if (!destination) return
        signal.throwIfAborted()
        await this.features.exportArchive(selection, destination, signal)
      } finally {
        exporting = false
      }
    })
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
    this.handleResult(IpcChannel.Features_SetDownloadPaused, (_event, request) =>
      this.features.setDownloadPaused(request.requestId, request.paused)
    )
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
