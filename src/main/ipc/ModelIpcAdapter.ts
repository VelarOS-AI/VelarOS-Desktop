/**
 * ModelIpcAdapter — Model 相关 IPC 注册适配器
 */
import { ipcMain } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { Result } from '@shared/result'
import type {
  ChatProviderId,
  ListProviderModelsRequest,
  ValidateProviderRuntimeRequest,
} from '@shared/types'
import type { ModelService } from '../services/model/ModelService'

export class ModelIpcAdapter {
  private registered = false

  constructor(private readonly modelService: ModelService) {}

  register(): void {
    if (this.registered) return

    ipcMain.handle(
      IpcChannel.Model_ListProviderModels,
      (_event, request: ListProviderModelsRequest | ChatProviderId) =>
        Result.wrap(async () => {
          const provider = typeof request === 'string' ? request : request.provider
          return this.modelService.listProviderModels(provider)
        })
    )

    ipcMain.handle(
      IpcChannel.Model_ValidateProviderRuntime,
      (_event, request: ValidateProviderRuntimeRequest) =>
        Result.wrap(async () => this.modelService.validateProviderRuntime(request))
    )

    this.registered = true
  }
}
