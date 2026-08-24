import { IpcEndpoint } from '@main/ipc/Base'
import { typedIpc } from '@main/ipc/TypedIpc'
import type { CliConnectorCatalog } from '@velaros-ai/cli'
import { isBlank, isString } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { IpcChannel } from '@velaros/ipc'

import type { CliConnectorService } from './runtime/Service'
import { assertCliConnectorsModActive } from './availability'

/** CLI Connectors Mod 独占的目录、安装与状态推送入口。 */
export class CliConnectorsIpc extends IpcEndpoint {
  constructor(
    private readonly service: CliConnectorService,
    private readonly isModActive: () => boolean
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.service.subscribe(() => this.broadcastChanged())
    this.handleResult(
      IpcChannel.System_ListCliConnectors,
      (_event, request): CliConnectorCatalog => {
        this.assertActive()
        return this.service.getCatalog({ refresh: request?.refresh })
      }
    )
    this.handleResult(IpcChannel.System_InstallCliConnector, (_event, request) => {
      this.assertActive()
      const id = request?.id
      if (!isString(id) || isBlank(id)) {
        throw new AppError('VALIDATION', `未知 CLI 连接器：${String(id)}`)
      }
      void this.service.installConnector(id)
      return this.service.buildCatalog()
    })
  }

  private broadcastChanged(): void {
    typedIpc.renderer.broadcast(IpcChannel.System_CliConnectorsChanged, this.service.buildCatalog())
  }

  private assertActive(): void {
    assertCliConnectorsModActive(this.isModActive())
  }
}
