import type {
  VelarHookCommand,
  VelarHookEventQuery,
  VelarHookGuideBubbleResult,
} from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import type { SessionAccessApi } from '../../application/runtime/SessionAccess'
import { IpcEndpoint, type IpcAdapter } from './'

import type { VelarHookCommandGatewayApi } from '../hooks/VelarHookCommandGateway'
import type { VelarHookGuideRelayApi } from '../hooks/VelarHookGuideRelay'
import type { VelarHookRuntimeApi } from '../hooks/VelarHookRuntime'

class VelarHooksIpc extends IpcEndpoint implements IpcAdapter {
  constructor(
    private readonly runtime: VelarHookRuntimeApi,
    private readonly commandGateway: VelarHookCommandGatewayApi,
    private readonly guideRelay: VelarHookGuideRelayApi,
    private readonly sessionAccess: Pick<SessionAccessApi, 'assertAuthenticated'>
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.VelarHooks_ListEvents, (_event, query?: VelarHookEventQuery) => {
      this.sessionAccess.assertAuthenticated()
      return this.runtime.listEvents(query)
    })
    this.handleResult(IpcChannel.VelarHooks_InvokeCommand, (_event, command: VelarHookCommand) => {
      return this.commandGateway.execute(command)
    })
    // renderer 投递用户对动态引导气泡的应答（点选/输入/继续/关闭）。
    this.handleResult(
      IpcChannel.Onboarding_GuideResult,
      (_event, result: VelarHookGuideBubbleResult): void => {
        this.sessionAccess.assertAuthenticated()
        this.guideRelay.submitResult(result)
      }
    )
  }
}

/** Hook 通道注册与释放由应用 IPC 注册器持有。 */
export function createVelarHooksIpc(
  runtime: VelarHookRuntimeApi,
  gateway: VelarHookCommandGatewayApi,
  guide: VelarHookGuideRelayApi,
  sessionAccess: Pick<SessionAccessApi, 'assertAuthenticated'>
): IpcAdapter {
  return new VelarHooksIpc(runtime, gateway, guide, sessionAccess)
}
