import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'

import { AppError } from '@velaros/core/error'
import type { ChatProviderId } from '@velaros/core/types'

import type { EmbeddingRequest, LanguageModelFactory, ModelAdapterConfig } from './ModelAdapter'
import { ModelAdapter } from './ModelAdapter'

interface UserAdapterFactoryInput {
  config: ModelAdapterConfig
  helpers: UserAdapterHelpers
}

interface UserAdapterExports {
  default?: Partial<UserAdapterExports>
  createLanguageModelFactory?: (input: UserAdapterFactoryInput) => LanguageModelFactory
  createEmbeddingRequest?: (
    input: UserAdapterFactoryInput & {
      model: string
      texts: string[]
    }
  ) => EmbeddingRequest
}

interface UserAdapterHelpers {
  createOpenAI: typeof createOpenAI
  createAnthropic: typeof createAnthropic
  createGoogleGenerativeAI: typeof createGoogleGenerativeAI
  fetch: typeof globalThis.fetch
  Headers: typeof globalThis.Headers
  Request: typeof globalThis.Request
  Response: typeof globalThis.Response
}

/** 用户上传 JS adapter，用于接入未内置的模型供应商。 */
class UserJsModelAdapter extends ModelAdapter {
  constructor(providerIds: readonly ChatProviderId[]) {
    super(providerIds)
  }

  public createLanguageModelFactory(config: ModelAdapterConfig): LanguageModelFactory {
    const adapter = this.evaluateAdapter(config)
    const createFactory =
      adapter.createLanguageModelFactory ?? adapter.default?.createLanguageModelFactory

    if (typeof createFactory !== 'function') {
      throw new AppError(
        'VALIDATION',
        'Custom adapter must export createLanguageModelFactory({ config, helpers }).'
      )
    }

    const factory = createFactory({
      config,
      helpers: this.createHelpers(),
    })

    if (typeof factory !== 'function') {
      throw new AppError(
        'VALIDATION',
        'Custom adapter createLanguageModelFactory must return a function.'
      )
    }

    return factory
  }

  public createEmbeddingRequest(
    config: ModelAdapterConfig,
    model: string,
    texts: string[]
  ): EmbeddingRequest {
    const adapter = this.evaluateAdapter(config)
    const createEmbeddingRequest =
      adapter.createEmbeddingRequest ?? adapter.default?.createEmbeddingRequest

    if (typeof createEmbeddingRequest !== 'function') {
      return super.createEmbeddingRequest(config, model, texts)
    }

    return createEmbeddingRequest({
      config,
      helpers: this.createHelpers(),
      model,
      texts,
    })
  }

  private evaluateAdapter(config: ModelAdapterConfig): UserAdapterExports {
    const source = config.adapter?.source?.trim() ?? ''

    if (source.isBlank) {
      throw new AppError('VALIDATION', '请先上传 Custom Adapter JS 文件。')
    }

    const module = { exports: {} as UserAdapterExports }
    const exports = module.exports

    try {
      const execute = new Function(
        'module',
        'exports',
        'helpers',
        `"use strict";\n${source}\n;return module.exports;`
      ) as (
        module: { exports: UserAdapterExports },
        exports: UserAdapterExports,
        helpers: UserAdapterHelpers
      ) => UserAdapterExports

      const result = execute(module, exports, this.createHelpers())
      return result && typeof result === 'object' ? result : module.exports
    } catch (error) {
      throw new AppError('VALIDATION', `Custom adapter 加载失败：${AppError.getMessage(error)}`)
    }
  }

  private createHelpers(): UserAdapterHelpers {
    return {
      createOpenAI,
      createAnthropic,
      createGoogleGenerativeAI,
      fetch: globalThis.fetch.bind(globalThis),
      Headers: globalThis.Headers,
      Request: globalThis.Request,
      Response: globalThis.Response,
    }
  }
}

export { UserJsModelAdapter }
