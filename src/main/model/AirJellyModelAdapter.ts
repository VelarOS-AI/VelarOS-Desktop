import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3GenerateResult,
  LanguageModelV3StreamResult,
} from '@ai-sdk/provider'
import { AppError } from '@shared/error'
import type { LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import { ModelAdapter } from './ModelAdapter'
import { airJellyGatewayClient, type AirJellyAgentModelConfig } from './AirJellyGatewayClient'

type GatewayFetch = typeof fetch

class AirJellyModelAdapter extends ModelAdapter {
  constructor() {
    super(['airjelly'])
  }

  createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const gatewayUrl = airJellyGatewayClient.resolveGatewayUrl(this.resolveBaseURL(config))
    return () => new AirJellyDynamicLanguageModel(gatewayUrl)
  }
}

class AirJellyDynamicLanguageModel implements LanguageModelV3 {
  readonly specificationVersion = 'v3'
  readonly provider = 'airjelly'
  readonly modelId = 'airjelly/agent-model'
  readonly supportedUrls = {}

  constructor(private readonly gatewayUrl: string) {}

  async doGenerate(options: LanguageModelV3CallOptions): Promise<LanguageModelV3GenerateResult> {
    const model = await this.resolveModel()
    return model.doGenerate(options)
  }

  async doStream(options: LanguageModelV3CallOptions): Promise<LanguageModelV3StreamResult> {
    const model = await this.resolveModel()
    return model.doStream(options)
  }

  private async resolveModel(): Promise<LanguageModelV3> {
    const config = await airJellyGatewayClient.getAgentModelConfig(this.gatewayUrl)
    console.info('[AirJelly] current agent model', {
      provider: config.provider,
      model: config.model,
      route: this.resolveProviderRoute(config.provider),
    })
    return this.createProviderModel(config)
  }

  private createProviderModel(config: AirJellyAgentModelConfig): LanguageModelV3 {
    const gatewayFetch = this.createGatewayFetch()

    switch (config.provider) {
      case 'openrouter':
      case 'openai':
      case 'deepseek':
      case 'local':
      case 'volc':
        return createOpenAI({
          apiKey: 'airjelly-dev',
          baseURL: `${this.gatewayUrl}/proxy/${config.provider}`,
          name: `airjelly.${config.provider}`,
          fetch: gatewayFetch,
        }).chat(config.model) as LanguageModelV3

      case 'anthropic':
        return createAnthropic({
          apiKey: 'airjelly-dev',
          baseURL: `${this.gatewayUrl}/proxy/anthropic/v1`,
          name: 'airjelly.anthropic',
          fetch: gatewayFetch,
        })(config.model as never) as LanguageModelV3

      case 'bedrock':
        return createAnthropic({
          apiKey: 'airjelly-dev',
          baseURL: `${this.gatewayUrl}/bridge/bedrock/v1`,
          name: 'airjelly.bedrock',
          fetch: gatewayFetch,
        })(config.model as never) as LanguageModelV3

      case 'google':
        return createGoogleGenerativeAI({
          apiKey: 'airjelly-dev',
          baseURL: `${this.gatewayUrl}/proxy/google/v1beta`,
          name: 'airjelly.google',
          fetch: gatewayFetch,
        })(config.model as never) as LanguageModelV3

      case 'vertex':
        return createGoogleGenerativeAI({
          apiKey: 'airjelly-dev',
          baseURL: `${this.gatewayUrl}/proxy/vertex/v1beta`,
          name: 'airjelly.vertex',
          fetch: gatewayFetch,
        })(config.model as never) as LanguageModelV3

      default:
        throw new AppError('VALIDATION', `AirJelly Gateway 返回了未知 provider：${config.provider}`)
    }
  }

  private resolveProviderRoute(provider: string): string {
    switch (provider) {
      case 'anthropic':
        return '/proxy/anthropic/v1'
      case 'bedrock':
        return '/bridge/bedrock/v1'
      case 'google':
        return '/proxy/google/v1beta'
      case 'vertex':
        return '/proxy/vertex/v1beta'
      default:
        return `/proxy/${provider}`
    }
  }

  private createGatewayFetch(): GatewayFetch {
    return (input, init) => airJellyGatewayClient.fetch(this.gatewayUrl, input, init)
  }
}

export { AirJellyModelAdapter }
