import { IpcChannel } from '@velaros/ipc'

import type { PluginService } from '../../application/services/PluginService'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'
import { typedIpc } from './IpcTransport'

/** 插件变更同步刷新市场和聊天 Skill 目录。 */
class PluginIpc extends IpcEndpoint implements IpcAdapter {
  public constructor(private readonly plugins: PluginService) {
    super()
  }
  protected registerHandlers(): void {
    this.onRelease(
      this.plugins.subscribe(() =>
        typedIpc.renderer.broadcast(IpcChannel.Plugins_Changed, undefined)
      )
    )
    this.handleResult(IpcChannel.Plugins_List, () => this.plugins.list())
    this.handleResult(IpcChannel.Plugins_Install, (_event, request) =>
      this.plugins.install(request.id, request.requestId)
    )
    this.handleResult(IpcChannel.Plugins_CancelInstall, (_event, request) =>
      this.plugins.cancel(request.requestId)
    )
    this.handleResult(IpcChannel.Plugins_SetEnabled, (_event, request) =>
      this.plugins.setEnabled(request.id, request.enabled)
    )
    this.handleResult(IpcChannel.Plugins_Remove, (_event, request) =>
      this.plugins.remove(request.id)
    )
  }
}

/** 插件生命周期由主进程服务持有。 */
export function createPluginIpc(plugins: PluginService): IpcAdapter {
  return new PluginIpc(plugins)
}
