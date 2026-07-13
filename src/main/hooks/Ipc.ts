import type { VelarHookCommand, VelarHookEventQuery } from '@velaros/core/types'
import { IpcChannel } from '@velaros/ipc'

import type { CloudSessionAccess } from '../account/CloudSessionAccess'
import { cloudSessionAccess } from '../account/CloudSessionAccess'
import { IpcEndpoint } from '../ipc/Base'

import type { VelarHookCommandGateway } from './VelarHookCommandGateway'
import type { VelarHookRuntime } from './VelarHookRuntime'

class VelarHooksIpc extends IpcEndpoint {
  constructor(
    private readonly runtime: VelarHookRuntime,
    private readonly commandGateway: VelarHookCommandGateway,
    private readonly sessionAccess: Pick<CloudSessionAccess, 'assertAuthenticated'> =
      cloudSessionAccess
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(
      IpcChannel.VelarHooks_ListEvents,
      (_event, query?: VelarHookEventQuery) => {
        this.sessionAccess.assertAuthenticated()
        return this.runtime.listEvents(query)
      }
    )
    this.handleResult(
      IpcChannel.VelarHooks_InvokeCommand,
      (_event, command: VelarHookCommand) => {
        this.sessionAccess.assertAuthenticated()
        return this.commandGateway.execute(command)
      }
    )
  }
}

export { VelarHooksIpc }
