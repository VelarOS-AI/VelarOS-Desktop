import {
  OllamaProviderId,
  resolveOllamaContextWindow,
  resolveOllamaVisibleChatModels,
} from '@velaros/core/constants/localModelEnv'
import { TimerScope } from '@velaros/core/utils/TimerScope'
import { airJellyGatewayClient, modelAdapterRegistry } from '@velaros/model-runtime'

import {
  getModelProviderManifest,
  getVisibleProviderModels,
  type ModelProviderValidationKind,
  resolveChatBaseURL,
  resolveModelContextWindow,
} from '@velaros/core/constants/chat'
import { AirJellyAutoModelId, getAirJellyModelLabel } from '@velaros/core/constants/modelCatalog'
import type {
  ChatProviderId,
  ProviderModelCatalog,
  ValidateProviderRuntimeRequest,
} from '@velaros/core/types'

interface ModelServiceOptions {
  providerValidationTimeoutMs?: number
}

interface ProviderValidationRequest {
  /** 用于探活/鉴权的 provider endpoint。 */
  url: string
  /** 鉴权和 provider 特定头。 */
  headers: HeaderEntry[]
}

type HeaderEntry = [string, string]

const DefaultProviderValidationTimeoutMs = 15_000

function optionalHeader(name: string, value: LooseOptional<string>): HeaderEntry[] {
  return isPresent(value) ? [[name, value]] : []
}

/**
 * 模型服务。
 *
 * renderer 的模型设置页通过这里获取 provider 模型列表并校验运行时配置。
 * 实际模型调用不经过本类，而是由 ModelAdapterRegistry 在 Agent runtime 中创建。
 */
class ModelService {
  private readonly log = Log.tag('ModelService')
  private readonly providerValidationTimeoutMs: number

  constructor(options: ModelServiceOptions = {}) {
    this.providerValidationTimeoutMs = Math.max(
      1,
      options.providerValidationTimeoutMs ?? DefaultProviderValidationTimeoutMs
    )
  }

  /** 返回 provider 可见模型目录；当前来源是本地 preset catalog。 */
  public async listProviderModels(provider: ChatProviderId): Promise<ProviderModelCatalog> {
    const fetchedAt = Date.now()
    if (provider === 'airjelly') return this.listAirJellyProviderModels(fetchedAt)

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

  /** 校验 provider baseURL/apiKey 是否可用。 */
  public async validateProviderRuntime(
    request: ValidateProviderRuntimeRequest
  ): Promise<{ ok: boolean; message: Nullable<string> }> {
    // apiKey 必填的 provider 如果没填，直接返回不可用，不发网络请求。
    const manifest = getModelProviderManifest(request.provider)
    if (request.apiKey.isBlank && !manifest.apiKeyOptional) return { ok: false, message: null }

    const baseURL = resolveChatBaseURL({
      provider: request.provider,
      baseURL: request.baseURL,
    })

    if (manifest.validationKind === 'custom-adapter-source') {
      if ((request.adapter?.source ?? '').isBlank) {
        return { ok: false, message: '请先上传 Custom Adapter JS 文件。' }
      }

      try {
        const factory = modelAdapterRegistry.createLanguageModelFactory({
          provider: request.provider,
          apiKey: request.apiKey,
          baseURL,
          adapter: request.adapter,
        })
        factory(request.defaultModel?.trim() || 'custom-model-validation')
        return { ok: true, message: null }
      } catch (error) {
        return { ok: false, message: AppError.getMessage(error) }
      }
    }

    if (manifest.validationKind === 'airjelly-agent-config') {
      // AirJelly gateway 使用自定义配置接口，不走通用 /models 校验。
      await airJellyGatewayClient.getAgentModelConfig(baseURL)
      return { ok: true, message: null }
    }

    // 其他 provider 统一构造一个轻量 GET 请求检查鉴权和 endpoint。
    const validationRequest = this.createProviderValidationRequest(
      request,
      baseURL,
      manifest.validationKind
    )

    const timers = new TimerScope({ name: 'ModelService.validateProviderRuntime' })
    let response: Response
    try {
      response = await timers.withTimeout(
        this.providerValidationTimeoutMs,
        (signal) =>
          fetch(validationRequest.url, {
            method: 'GET',
            headers: validationRequest.headers,
            signal,
          }),
        {
          label: `model.provider.validate:${request.provider}`,
          timeoutMessage: `${getModelProviderManifest(request.provider).label} 校验请求超时`,
        }
      )
    } catch (error) {
      if (this.isTimeoutOrAbortError(error)) {
        return {
          ok: false,
          message: `${getModelProviderManifest(request.provider).label} 校验请求超时`,
        }
      }

      throw error
    } finally {
      timers.dispose()
    }

    if (response.ok) return { ok: true, message: null }

    const text = (await response.text()).trim()
    return {
      ok: false,
      message: this.normalizeValidationErrorMessage(request.provider, response.status, text),
    }
  }

  /** 读取 preset 模型并去重、补齐 contextWindow。 */
  private getPresetModels(provider: ChatProviderId) {
    const models = getVisibleProviderModels(
      provider,
      getModelProviderManifest(provider).modelSuggestions
    )
    return this.normalizeModels(
      provider,
      provider === OllamaProviderId ? resolveOllamaVisibleChatModels() : models
    )
  }

  /** 读取 AirJelly Gateway tier 列表，失败时回退到内置 catalog。 */
  private async listAirJellyProviderModels(fetchedAt: number): Promise<ProviderModelCatalog> {
    const baseURL = resolveChatBaseURL({
      provider: 'airjelly',
      baseURL: '',
    })

    try {
      const tierList = await airJellyGatewayClient.getModelTiers(baseURL)
      const models = [
        {
          id: AirJellyAutoModelId,
          label: getAirJellyModelLabel(AirJellyAutoModelId),
          contextWindow: resolveModelContextWindow(AirJellyAutoModelId),
          available: true,
        },
        ...tierList.tiers.map((tier) => ({
          id: tier.tier,
          label: tier.label || getAirJellyModelLabel(tier.tier),
          contextWindow: resolveModelContextWindow(tier.tier),
          available: tier.available,
          minPlan: tier.minPlan,
        })),
      ]

      this.log.info('AirJelly provider models resolved from Gateway tier catalog', {
        count: models.length,
      })
      return {
        provider: 'airjelly',
        source: 'remote',
        models,
        fetchedAt,
      }
    } catch (error) {
      this.log.warn('AirJelly Gateway tier catalog unavailable; falling back to preset catalog', {
        error: AppError.getMessage(error),
      })
      return {
        provider: 'airjelly',
        source: 'preset',
        models: this.getPresetModels('airjelly'),
        fetchedAt,
        error: AppError.getMessage(error),
      }
    }
  }

  /** 按 provider 差异构造校验请求。 */
  private createProviderValidationRequest(
    request: ValidateProviderRuntimeRequest,
    baseURL: string,
    validationKind: ModelProviderValidationKind
  ): ProviderValidationRequest {
    switch (validationKind) {
      case 'anthropic-models':
        // Anthropic 要求 anthropic-version 和 x-api-key。
        return {
          url: `${baseURL}/models`,
          headers: [
            ['Content-Type', 'application/json'],
            ['anthropic-version', '2023-06-01'],
            ['x-api-key', request.apiKey],
          ],
        }

      case 'google-models':
        // Google Generative Language API 习惯把 key 放在 query string。
        return {
          url: this.createGoogleModelsValidationUrl(baseURL, request.apiKey),
          headers: [['Content-Type', 'application/json']],
        }

      case 'openrouter-key':
        return {
          url: `${baseURL}/key`,
          headers: [
            ...optionalHeader(
              'Authorization',
              optionalWhenLazy(!request.apiKey.isBlank, () => `Bearer ${request.apiKey}`)
            ),
            ['Content-Type', 'application/json'],
            ['HTTP-Referer', 'https://velaros.app'],
            ['X-Title', 'VelarOS Desktop'],
          ],
        }

      case 'openai-compatible-models':
      default:
        return {
          url: `${baseURL}/models`,
          headers: [
            ...optionalHeader(
              'Authorization',
              optionalWhenLazy(!request.apiKey.isBlank, () => `Bearer ${request.apiKey}`)
            ),
            ['Content-Type', 'application/json'],
          ],
        }
    }
  }

  /** 构造 Google /models 校验 URL。 */
  private createGoogleModelsValidationUrl(baseURL: string, apiKey: string): string {
    const url = new URL(`${baseURL}/models`)
    url.searchParams.set('key', apiKey)
    return url.toString()
  }

  private isTimeoutOrAbortError(error: unknown): boolean {
    return (
      error instanceof DOMException &&
      (error.name === 'AbortError' || error.name === 'TimeoutError')
    )
  }

  /** 把 provider 返回的错误收敛为短消息，避免 UI 展示整段 HTML/JSON。 */
  private normalizeValidationErrorMessage(
    provider: ChatProviderId,
    status: number,
    rawText: string
  ): string {
    const invalidLabel = `${getModelProviderManifest(provider).label} API Key 不可用`
    const text = rawText.trim()

    try {
      // 大多数 provider 返回 JSON error.message，优先提取人类可读文本。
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
      ) return invalidLabel

      return message.slice(0, 160)
    } catch (error) {
      this.log.debug('解析供应商校验响应 JSON 失败', {
        status,
        error,
      })
      // 非 JSON 响应也做鉴权关键字识别和长度截断。
      if (
        status === 401 ||
        /missing authentication header/i.test(text) ||
        /invalid api key/i.test(text) ||
        /authentication/i.test(text)
      ) return invalidLabel

      return text.isBlank ? `HTTP ${status}` : text.slice(0, 160)
    }
  }

  /** 去重模型名并补齐 UI 需要的 label/contextWindow。 */
  private normalizeModels(provider: ChatProviderId, values: string[]) {
    const normalizedValues: string[] = []
    const seen = new Set<string>()

    values.forEach((value) => {
      const trimmed = value.trim()
      if (!trimmed || seen.has(trimmed)) return

      seen.add(trimmed)
      normalizedValues.push(trimmed)
    })

    return normalizedValues.map((value) => ({
      id: value,
      label: provider === 'airjelly' ? getAirJellyModelLabel(value) : value,
      contextWindow:
        provider === OllamaProviderId
          ? (resolveOllamaContextWindow(resolveModelContextWindow(value)) ??
            resolveModelContextWindow(value))
          : resolveModelContextWindow(value),
    }))
  }
}

export { ModelService }
