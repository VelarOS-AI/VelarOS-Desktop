import { ipcMain } from 'electron'
import {
  getChatProviderPreset,
  resolveModelContextWindow,
  getVisibleProviderModels,
  resolveChatBaseURL,
} from '@shared/constants/chat'
import { DevOnlyGatewayProviderEnabled } from '@shared/constants/features'
import { isOpenRouterCompatibleProvider } from '@shared/constants/modelCatalog'
import { IpcChannel } from '@shared/constants/ipc'
import { Result } from '@shared/result'
import type {
  ChatProviderId,
  ListProviderModelsRequest,
  ProviderModelCatalog,
  ValidateProviderRuntimeRequest,
} from '@shared/types'

interface ProviderValidationRequest {
  url: string
  headers: Record<string, string>
}

class ModelService {
  private readonly log = Log.tag('ModelService')

  constructor() {}

  registerHandlers(): void {
    ipcMain.handle(
      IpcChannel.Model_ListProviderModels,
      (_event, request: ListProviderModelsRequest | ChatProviderId) =>
        Result.wrap(async (): Promise<ProviderModelCatalog> => {
          const provider = typeof request === 'string' ? request : request.provider
          return await this.listProviderModels(provider)
        })
    )

    ipcMain.handle(
      IpcChannel.Model_ValidateProviderRuntime,
      (_event, request: ValidateProviderRuntimeRequest) =>
        Result.wrap(async (): Promise<{ ok: boolean; message: string | null }> => {
          return await this.validateProviderRuntime(request)
        })
    )
  }

  async listProviderModels(provider: ChatProviderId): Promise<ProviderModelCatalog> {
    const fetchedAt = Date.now()
    const models = this.getPresetModels(provider)

    this.log.info('provider models resolved from preset catalog', {
      provider,
      count: models.length,
    })
    return {
      provider,
      source: 'preset',
      models,
      fetchedAt,
    }
  }

  async validateProviderRuntime(
    request: ValidateProviderRuntimeRequest
  ): Promise<{ ok: boolean; message: string | null }> {
    const preset = getChatProviderPreset(request.provider)
    if (request.apiKey.isBlank && !preset.apiKeyOptional) {
      return { ok: false, message: null }
    }

    const baseURL = resolveChatBaseURL({
      provider: request.provider,
      baseURL: request.baseURL,
    })

    if (DevOnlyGatewayProviderEnabled && request.provider === 'airjelly') {
      const { airJellyGatewayClient } = await import('../../model/AirJellyGatewayClient')
      await airJellyGatewayClient.getAgentModelConfig(baseURL)
      return { ok: true, message: null }
    }

    const validationRequest = this.createProviderValidationRequest(request, baseURL)

    const response = await fetch(validationRequest.url, {
      method: 'GET',
      headers: validationRequest.headers,
    })

    if (response.ok) {
      return { ok: true, message: null }
    }

    const text = (await response.text()).trim()
    return {
      ok: false,
      message: this.normalizeValidationErrorMessage(request.provider, response.status, text),
    }
  }

  private getPresetModels(provider: ChatProviderId) {
    return this.normalizeModels(
      getVisibleProviderModels(provider, getChatProviderPreset(provider).modelSuggestions)
    )
  }

  private createProviderValidationRequest(
    request: ValidateProviderRuntimeRequest,
    baseURL: string
  ): ProviderValidationRequest {
    switch (request.provider) {
      case 'anthropic':
        return {
          url: `${baseURL}/models`,
          headers: {
            'Content-Type': 'application/json',
            'anthropic-version': '2023-06-01',
            'x-api-key': request.apiKey,
          },
        }

      case 'google':
        return {
          url: this.createGoogleModelsValidationUrl(baseURL, request.apiKey),
          headers: {
            'Content-Type': 'application/json',
          },
        }

      default:
        return {
          url: isOpenRouterCompatibleProvider(request.provider)
            ? `${baseURL}/key`
            : `${baseURL}/models`,
          headers: {
            ...(request.apiKey.isBlank ? {} : { Authorization: `Bearer ${request.apiKey}` }),
            'Content-Type': 'application/json',
            ...(isOpenRouterCompatibleProvider(request.provider)
              ? {
                  'HTTP-Referer': 'https://velaros.app',
                  'X-Title': 'VelarOS Desktop',
                }
              : {}),
          },
        }
    }
  }

  private createGoogleModelsValidationUrl(baseURL: string, apiKey: string): string {
    const url = new URL(`${baseURL}/models`)
    url.searchParams.set('key', apiKey)
    return url.toString()
  }

  private normalizeValidationErrorMessage(
    provider: ChatProviderId,
    status: number,
    rawText: string
  ): string {
    const invalidLabel = `${getChatProviderPreset(provider).label} API Key 不可用`
    const text = rawText.trim()

    try {
      const parsed = JSON.parse(text) as {
        error?: {
          message?: string
          code?: string | number
        }
        message?: string
      }
      const message = parsed.error?.message || parsed.message || text
      if (
        status === 401 ||
        /missing authentication header/i.test(message) ||
        /invalid api key/i.test(message) ||
        /authentication/i.test(message)
      ) {
        return invalidLabel
      }

      return message.slice(0, 160)
    } catch {
      if (
        status === 401 ||
        /missing authentication header/i.test(text) ||
        /invalid api key/i.test(text) ||
        /authentication/i.test(text)
      ) {
        return invalidLabel
      }

      return text.isBlank ? `HTTP ${status}` : text.slice(0, 160)
    }
  }

  private normalizeModels(values: string[]) {
    const normalizedValues: string[] = []
    const seen = new Set<string>()

    values.forEach((value) => {
      const trimmed = value.trim()
      if (!trimmed || seen.has(trimmed)) {
        return
      }

      seen.add(trimmed)
      normalizedValues.push(trimmed)
    })

    return normalizedValues.map((value) => ({
      id: value,
      label: value,
      contextWindow: resolveModelContextWindow(value),
    }))
  }
}

export { ModelService }
