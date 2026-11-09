import type { VelarHookGuideBubbleResult } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import type { SessionAccessApi } from '../../application/runtime/SessionAccess'
import type { VelarHookGuideRelayApi } from '../hooks/VelarHookGuideRelay'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'

class VelarHooksIpc extends IpcEndpoint implements IpcAdapter {
  constructor(
    private readonly guideRelay: VelarHookGuideRelayApi,
    private readonly sessionAccess: Pick<SessionAccessApi, 'assertAuthenticated'>
  ) {
    super()
  }

  protected registerHandlers(): void {
    // renderer 投递用户对动态引导气泡的应答（点选/输入/继续/关闭）。
    this.handleResult(
      IpcChannel.Onboarding_GuideResult,
      (_event, result: VelarHookGuideBubbleResult): boolean => {
        this.sessionAccess.assertAuthenticated()
        return this.guideRelay.submitResult(result)
      }
    )
  }
}

/** Hook 通道注册与释放由应用 IPC 注册器持有。 */
export function createVelarHooksIpc(
  guide: VelarHookGuideRelayApi,
  sessionAccess: Pick<SessionAccessApi, 'assertAuthenticated'>
): IpcAdapter {
  return new VelarHooksIpc(guide, sessionAccess)
}
