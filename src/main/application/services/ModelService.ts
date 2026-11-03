import { isEmpty } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type {
  ListProviderModelsRequest,
  ModelProviderCollectionApi,
  ProviderModelCatalog,
  ProviderModelCatalogApi,
  ValidateProviderRuntimeRequest,
} from '@velaros-ai/velaros/model'

import {
  getDesktopAvailableProviderModels,
  isDesktopModelProviderPresetSupported,
} from '@shared/DesktopModelCatalog'

interface ModelServiceOptions {
  websiteOrigin: string
  providerCollection: ModelProviderCollectionApi
  providerModelCatalogService: Pick<
    ProviderModelCatalogApi,
    'validateProviderRuntime' | 'invalidateProviderModels' | 'listProviderModels' | 'setAttribution'
  >
}

/** 设置页的模型入口；供应商协议、凭据探测和目录缓存由同一份 Model 运行时持有。 */
class ModelService {
  constructor(private readonly options: ModelServiceOptions) {
    options.providerModelCatalogService.setAttribution({
      referer: new URL(options.websiteOrigin).origin,
      title: 'VelarOS Desktop',
    })
  }

  public async listProviderModels(
    request: ListProviderModelsRequest
  ): Promise<ProviderModelCatalog> {
    this.assertSupported(request.provider)
    const validation =
      await this.options.providerModelCatalogService.validateProviderRuntime(request)
    if (!validation.ok)
      return {
        provider: request.provider,
        source: 'remote',
        models: [],
        fetchedAt: Date.now(),
        error: validation.message || 'Provider validation failed.',
      }
    this.options.providerModelCatalogService.invalidateProviderModels(request)
    return this.options.providerModelCatalogService.listProviderModels(request)
  }

  public async validateProviderRuntime(
    request: ValidateProviderRuntimeRequest
  ): Promise<{ ok: boolean; message: Nullable<string> }> {
    const catalog = await this.listProviderModels({ ...request, purpose: 'chat' })
    const available =
      catalog.provider === request.provider && !isEmpty(getDesktopAvailableProviderModels(catalog))
    return {
      ok: available,
      message: available ? null : catalog.error || 'No usable remote models are available.',
    }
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
