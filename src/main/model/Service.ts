import {
  isBlank,
  isPresent,
  Log,
  optionalWhenLazy,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type {
  ChatProviderId,
  ListProviderModelsRequest,
  ModelAdapterRegistryPort,
  ProviderModelCatalog,
  ProviderScriptRegistryPort,
  ValidateProviderRuntimeRequest,
} from '@velaros-ai/model'
import {
  type ModelProviderCollection,
  type ModelProviderPreset,
  type ModelProviderValidationKind,
  ProviderModelCatalogService,
} from '@velaros-ai/model'

interface ModelServiceOptions {
  websiteOrigin: string
  modelAdapterRegistry: ModelAdapterRegistryPort
  providerCollection: ModelProviderCollection
  providerScriptRegistry: ProviderScriptRegistryPort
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
  private readonly websiteOrigin: string
  private readonly modelAdapterRegistry: ModelAdapterRegistryPort
  private readonly providerModelCatalogService: ProviderModelCatalogService
  private readonly providerCollection: ModelProviderCollection
  private readonly providerScriptRegistry: ProviderScriptRegistryPort

  constructor(options: ModelServiceOptions) {
    this.websiteOrigin = new URL(options.websiteOrigin).origin
    this.modelAdapterRegistry = options.modelAdapterRegistry
    this.providerCollection = options.providerCollection
    this.providerScriptRegistry = options.providerScriptRegistry
    this.providerValidationTimeoutMs = Math.max(
      1,
      options.providerValidationTimeoutMs ?? DefaultProviderValidationTimeoutMs
    )
    this.providerModelCatalogService = new ProviderModelCatalogService({
      providerCollection: options.providerCollection,
      providerScriptRegistry: options.providerScriptRegistry,
      timeoutMs: this.providerValidationTimeoutMs,
      attribution: {
        referer: this.websiteOrigin,
        title: 'VelarOS Desktop',
      },
    })
  }

  /** 返回 provider 可见模型目录；支持的 provider 会优先读取当前 runtime 的远端 /models。 */
  public async listProviderModels(
    request: ListProviderModelsRequest
  ): Promise<ProviderModelCatalog> {
    return this.providerModelCatalogService.listProviderModels(request)
  }

  private getProviderPreset(provider: ChatProviderId): ModelProviderPreset {
    const preset = this.providerCollection
      .listPresets()
      .find((candidate) => candidate.id === provider)
    if (preset) return preset
    this.providerCollection.requireOperationalManifest(provider)
    throw new AppError('VALIDATION', `未知模型 provider：${provider}`)
  }

  /** 校验 provider baseURL/apiKey 是否可用。 */
  public async validateProviderRuntime(
    request: ValidateProviderRuntimeRequest
  ): Promise<{ ok: boolean; message: Nullable<string> }> {
    // apiKey 必填的 provider 如果没填，直接返回不可用，不发网络请求。
    const manifest = this.getProviderPreset(request.provider)
    if (isBlank(request.apiKey) && !manifest.apiKeyOptional) return { ok: false, message: null }

    const baseURL = this.providerCollection.resolveBaseURL({
      provider: request.provider,
      baseURL: request.baseURL,
    })

    if (manifest.validationKind === 'custom-adapter-source') {
      if (isBlank(request.adapter?.source ?? ''))
        return { ok: false, message: '请先上传 Custom Adapter JS 文件。' }

      try {
        const factory = this.modelAdapterRegistry.createLanguageModelFactory({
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

    if (manifest.validationKind === 'provider-script')
      return this.providerScriptRegistry.validateProviderRuntime({
        ...request,
        baseURL,
      })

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
          timeoutMessage: `${this.getProviderPreset(request.provider).label} 校验请求超时`,
        }
      )
    } catch (error) {
      if (this.isTimeoutOrAbortError(error))
        return {
          ok: false,
          message: `${this.getProviderPreset(request.provider).label} 校验请求超时`,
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
              optionalWhenLazy(!isBlank(request.apiKey), () => `Bearer ${request.apiKey}`)
            ),
            ['Content-Type', 'application/json'],
            ['HTTP-Referer', this.websiteOrigin],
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
              optionalWhenLazy(!isBlank(request.apiKey), () => `Bearer ${request.apiKey}`)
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
    const invalidLabel = `${this.getProviderPreset(provider).label} API Key 不可用`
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
      )
        return invalidLabel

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
      )
        return invalidLabel

      return isBlank(text) ? `HTTP ${status}` : text.slice(0, 160)
    }
  }

}

export { ModelService }
