import type { SystemConfig } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'
import type {
  AgentModelResolverApi,
  MediaGenerationApi,
  ProviderModelCatalogApi,
} from '@velaros-ai/velaros/model'
import type {
  ListProviderModelsRequest,
  MediaGenerationKind,
} from '@velaros-ai/velaros/model/contracts'

import {
  buildDesktopProviderCatalogRequests,
  desktopProviderProtocol,
  getDesktopAvailableProviderModels,
} from '@shared/DesktopModelCatalog'

import { resolveExecutionModelRuntime } from '../../domain/rules/ModelExecutionChatConfig'

interface MediaModelChoice {
  provider: string
  model: string
  label: string
  kind: MediaGenerationKind
}

export interface ConversationMediaCatalog {
  list(signal: AbortSignal): Promise<MediaModelChoice[]>
  resolve(
    selection: { provider: string; model: string; kind: MediaGenerationKind },
    signal: AbortSignal
  ): Promise<MediaGenerationApi>
}

/** 媒体选择走现有供应商目录和凭据解析，同一次生成固定使用工具选中的模型。 */
export function createConversationMediaCatalog({
  readSystem,
  providerCatalog,
  modelResolver,
}: {
  readSystem(): SystemConfig
  providerCatalog: Pick<ProviderModelCatalogApi, 'listProviderModels'>
  modelResolver: Pick<AgentModelResolverApi, 'resolve'>
}): ConversationMediaCatalog {
  async function readModels(
    request: ListProviderModelsRequest,
    signal: AbortSignal
  ): Promise<MediaModelChoice[]> {
    const catalog = await providerCatalog.listProviderModels(
      { ...request, provider: desktopProviderProtocol(request.provider) },
      signal
    )
    signal.throwIfAborted()
    return getDesktopAvailableProviderModels(catalog).flatMap((entry) =>
      entry.mediaGeneration
        ? [
            {
              provider: request.provider,
              model: entry.id.trim(),
              label: entry.label || entry.id,
              kind: entry.mediaGeneration,
            },
          ]
        : []
    )
  }

  return {
    async list(signal) {
      const requests = buildDesktopProviderCatalogRequests(readSystem().providerRuntimeConfigs)
      const results = await Promise.allSettled(
        requests.map((request) => readModels(request, signal))
      )
      signal.throwIfAborted()
      return results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
    },
    async resolve(selection, signal) {
      const system = readSystem()
      const request = buildDesktopProviderCatalogRequests(system.providerRuntimeConfigs).find(
        (entry) => entry.provider === selection.provider
      )
      const models = request ? await readModels(request, signal) : []
      if (
        !request ||
        !models.some(({ model, kind }) => model === selection.model && kind === selection.kind)
      )
        throw new AppError(
          'VALIDATION',
          'Choose an available model of the matching media type from listModels().'
        )
      const resolved = await resolveExecutionModelRuntime(
        modelResolver,
        { provider: request.provider, model: selection.model },
        system,
        signal
      )
      signal.throwIfAborted()
      if (
        resolved.providerId !== selection.provider ||
        resolved.model !== selection.model ||
        resolved.mediaGenerator?.kind !== selection.kind
      )
        throw new AppError('UNAVAILABLE', 'The selected media model is no longer available.')
      return resolved.mediaGenerator
    },
  }
}
