import { AppError } from '@velaros-ai/core/error'
import type {
  ListProviderModelsRequest,
  ModelProviderCollectionApi,
  ProviderModelCatalog,
  ProviderModelCatalogApi,
  ValidateProviderRuntimeRequest,
} from '@velaros-ai/model'

import { isDesktopModelProviderPresetSupported } from '@shared/model/DesktopModelCatalog'

interface ModelServiceOptions {
  websiteOrigin: string
  providerCollection: ModelProviderCollectionApi
  providerModelCatalogService: ProviderModelCatalogApi
}

/** 设置页的模型入口；供应商协议、凭据探测和目录缓存由同一份 Model 运行时持有。 */
class ModelService {
  constructor(private readonly options: ModelServiceOptions) {
    options.providerModelCatalogService.setAttribution({
      referer: new URL(options.websiteOrigin).origin,
      title: 'VelarOS Desktop',
    })
  }

  public listProviderModels(request: ListProviderModelsRequest): Promise<ProviderModelCatalog> {
    this.assertSupported(request.provider)
    return this.options.providerModelCatalogService.listProviderModels(request)
  }

  public validateProviderRuntime(
    request: ValidateProviderRuntimeRequest
  ): Promise<{ ok: boolean; message: Nullable<string> }> {
    this.assertSupported(request.provider)
    return this.options.providerModelCatalogService.validateProviderRuntime(request)
  }

  private assertSupported(provider: ValidateProviderRuntimeRequest['provider']): void {
    const preset = this.options.providerCollection
      .listPresets()
      .find((entry) => entry.id === provider)
    if (!preset || !isDesktopModelProviderPresetSupported(preset))
      throw new AppError('VALIDATION', `未知模型 provider：${provider}`)
  }
}

export { ModelService }
