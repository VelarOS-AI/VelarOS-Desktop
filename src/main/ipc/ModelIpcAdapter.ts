/**
 * ModelIpcAdapter — Model 相关 IPC 注册适配器
 */
import { IpcChannel } from '@shared/constants/ipc'
import type {
  ChatProviderId,
  ListProviderModelsRequest,
  ProviderModelCatalog,
  ValidateProviderRuntimeRequest,
} from '@shared/types'
import type { ModelService } from '../services/model/ModelService'
import { BaseIpcAdapter } from './BaseIpcAdapter'

export class ModelIpcAdapter extends BaseIpcAdapter {
  constructor(private readonly modelService: ModelService) {
    super()
  }

  /** 注册模型列表和 provider runtime 校验通道。 */
  protected registerHandlers(): void {
    this.handleResult(
      IpcChannel.Model_ListProviderModels,
      (
        _event,
        request: ListProviderModelsRequest | ChatProviderId
      ): Promise<ProviderModelCatalog> => {
        // 兼容旧调用直接传 provider 字符串，新调用传 request 对象。
        const provider = typeof request === 'string' ? request : request.provider
        return this.modelService.listProviderModels(provider)
      }
    )

    this.handleResult(
      IpcChannel.Model_ValidateProviderRuntime,
      (
        _event,
        request: ValidateProviderRuntimeRequest
      ): Promise<{ ok: boolean; message: string | null }> =>
        // 校验会实际探测 provider runtime，错误统一走 Result 返回给设置页。
        this.modelService.validateProviderRuntime(request)
    )
  }
}
