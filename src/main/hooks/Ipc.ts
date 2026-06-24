import type { VelarHookCommand, VelarHookEventQuery } from '@velaros/core/types'
import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../ipc/Base'

import type { VelarHookCommandGateway } from './VelarHookCommandGateway'
import type { VelarHookRuntime } from './VelarHookRuntime'

class VelarHooksIpc extends IpcEndpoint {
  constructor(
    private readonly runtime: VelarHookRuntime,
    private readonly commandGateway: VelarHookCommandGateway
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(
      IpcChannel.VelarHooks_ListEvents,
      (_event, query?: VelarHookEventQuery) => this.runtime.listEvents(query)
    )
    this.handleResult(
      IpcChannel.VelarHooks_InvokeCommand,
      (_event, command: VelarHookCommand) => this.commandGateway.execute(command)
    )
  }
}

export { VelarHooksIpc }
