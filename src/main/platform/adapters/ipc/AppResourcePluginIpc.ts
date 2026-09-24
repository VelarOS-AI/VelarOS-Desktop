import { isTrue } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { IpcChannel } from '@velaros/ipc'

import { isAppResourcePluginId } from '../../../../shared/constants/appResourcePlugins'
import { IpcEndpoint, typedIpc, type IpcAdapter } from './'
import type { AppResourcePluginInstallerApi } from '../../infrastructure/resources/AppResourcePluginInstaller'
import type { AppResourcePluginServiceApi } from '../../infrastructure/resources/AppResourcePluginService'

class AppResourcePluginIpc extends IpcEndpoint implements IpcAdapter {
  constructor(
    private readonly service: AppResourcePluginServiceApi,
    private readonly installer: AppResourcePluginInstallerApi
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.onRelease(
      this.installer.subscribe(() => {
        typedIpc.renderer.broadcast(
          IpcChannel.System_AppResourcePluginsChanged,
          this.service.listCatalog()
        )
      })
    )
    this.handleResult(IpcChannel.System_ListAppResourcePlugins, () => this.service.listCatalog())
    this.handleResult(IpcChannel.System_InstallAppResourcePlugin, (_event, request) => {
      if (!isAppResourcePluginId(request?.id)) {
        throw new AppError('VALIDATION', `未知资源插件：${String(request?.id)}`)
      }
      // 安装先登记 downloading；后续状态由同一订阅推送到所有窗口。
      void this.installer.install(request.id)
      return this.service.listCatalog()
    })
    this.handleResult(IpcChannel.System_SetAppResourcePluginEnabled, (_event, request) => {
      if (!isAppResourcePluginId(request?.id)) {
        throw new AppError('VALIDATION', `未知资源插件：${String(request?.id)}`)
      }
      return this.service.setEnabled(request.id, isTrue(request.enabled))
    })
  }
}

/** 资源目录、安装与启停共享独立的 IPC 生命周期。 */
export function createAppResourcePluginIpc(
  service: AppResourcePluginServiceApi,
  installer: AppResourcePluginInstallerApi
): IpcAdapter {
  return new AppResourcePluginIpc(service, installer)
}
