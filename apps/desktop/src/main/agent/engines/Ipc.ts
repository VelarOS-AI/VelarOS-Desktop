import { AppError } from '@velaros-ai/core/error'

import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../../ipc/Base'

import type { EngineSessionService } from './EngineSessionService'

/** Renderer 只读探针；执行路、driver 与凭据均不穿过 IPC。 */
export class AgentEngineIpc extends IpcEndpoint {
  constructor(
    private readonly service: EngineSessionService,
    private readonly isEnabled: () => boolean
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.AgentEngine_Probe, async (_event, request) => {
      if (!this.isEnabled())
        throw new AppError('UNAVAILABLE', '外部 Agent 引擎当前未启用。')
      const report = await this.service.probe(request.engineId)
      return { ...report, engineId: request.engineId }
    })
  }
}
