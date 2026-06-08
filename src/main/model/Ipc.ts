/**
 * ModelIpc — Model 相关 IPC 注册适配器
 */
import { IpcChannel } from '@velaros/ipc'

import type {
  ListProviderModelsRequest,
  ProviderModelCatalog,
  ValidateProviderRuntimeRequest,
} from '@velaros/core/types'

import { IpcEndpoint } from '../ipc/Base'

import type { ModelService } from './Service'

class ModelIpc extends IpcEndpoint {
  constructor(private readonly modelService: ModelService) {
    super()
  }

  /** 注册模型列表和 provider runtime 校验通道。 */
  protected registerHandlers(): void {
    this.handleResult(
      IpcChannel.Model_ListProviderModels,
      (
        _event,
        request: ListProviderModelsRequest
      ): Promise<ProviderModelCatalog> => {
        return this.modelService.listProviderModels(request.provider)
      }
    )

    this.handleResult(
      IpcChannel.Model_ValidateProviderRuntime,
      (
        _event,
        request: ValidateProviderRuntimeRequest
      ): Promise<{ ok: boolean; message: Nullable<string> }> =>
        // 校验会实际探测 provider runtime，错误统一走 Result 返回给设置页。
        this.modelService.validateProviderRuntime(request)
    )
  }
}

export { ModelIpc, ModelIpc as ModelIpcAdapter }
