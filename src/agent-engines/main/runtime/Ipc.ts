import { AppError } from '@velaros-ai/core/error'

import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../../../main/platform/adapters/ipc'

import { getEngineDescriptor } from './descriptors'
import {
  type EngineComposerCapabilityReader,
  getEngineComposerCapabilityReader,
} from './EngineComposerCapabilities'
import type { EngineSessionService } from './EngineSessionService'

/** Renderer 只读探针；执行路、driver 与凭据均不穿过 IPC。 */
export class AgentEngineIpc extends IpcEndpoint {
  constructor(
    private readonly service: EngineSessionService,
    private readonly isEngineAvailable: (engineId: string) => boolean,
    private readonly capabilities: EngineComposerCapabilityReader = getEngineComposerCapabilityReader()
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.AgentEngine_Probe, async (_event, request) => {
      this.assertAvailable(request.engineId)
      const report = await this.service.probe(request.engineId)
      return { ...report, engineId: request.engineId }
    })

    // 唯一一条会**起交互式子进程**的引擎通道：CLI 自己开浏览器走 OAuth。这里只回探针报告，
    // 凭据既不读也不回传（判据见 EngineDriver.login）。
    this.handleResult(IpcChannel.AgentEngine_Login, async (_event, request) => {
      this.assertAvailable(request.engineId)
      const report = await this.service.login(request.engineId)
      return { ...report, engineId: request.engineId }
    })

    // 静态声明：同步、纯数据、零副作用。输入区首帧读它，因此这条不许起进程。
    this.handleResult(IpcChannel.AgentEngine_ReadComposerCapabilities, async (_event, request) => {
      this.assertAvailable(request.engineId)
      const declaration = this.capabilities.readDeclaration(request.engineId)
      return {
        engineId: request.engineId,
        engineName: getEngineDescriptor(request.engineId).name,
        controls: declaration.controls,
        goalMode: declaration.goalMode,
      }
    })

    // 运行态目录：可能起进程、带缓存、失败回 `available: false` 而不抛。
    this.handleResult(IpcChannel.AgentEngine_ListModels, async (_event, request) => {
      this.assertAvailable(request.engineId)
      const catalog = await this.capabilities.listModels(request.engineId, !!request.refresh)
      return { ...catalog, engineId: request.engineId }
    })
  }

  private assertAvailable(engineId: string): void {
    if (!this.isEngineAvailable(engineId))
      throw new AppError('UNAVAILABLE', '所选开发引擎插件尚未安装或启用。')
  }
}
