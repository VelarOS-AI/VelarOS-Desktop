import type { ModelMessage } from 'ai'

import { resolveThinkingDepth } from '@velaros/core/constants/typedFieldAsserts'
import { AppError } from '@velaros/core/error'
import type { AppLocale, ChatProviderId, ExecutionRecord } from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'
import {
  AgentModelResolver,
  ModelRequestService,
  type ModelRequestServiceOptions,
} from '@velaros/model-runtime'

import type { ConfigService } from '../config/Service'
import type { ExecutionService } from '../execution/domain/ExecutionService'
import type { ExecutionEventBus } from '../execution/Events'
import { resolveExecutionChatConfig } from '../model/ExecutionChatConfig'

import { buildPureChatSystemPrompt } from './pureChatSystemPrompt'

const AiSdkMaxRetries = 0

interface RunPureChatExecutionParams {
  sourceSessionId: string
  messages: ModelMessage[]
  config: {
    provider: ChatProviderId
    model: string
    apiKey: string
    baseURL: string
    locale?: LooseOptional<AppLocale>
    sessionId: string
    windowId: number
  }
  events: ExecutionEventBus
}

interface PureChatExecutionServiceOptions {
  modelRequestService?: ModelRequestService
  modelResolver?: AgentModelResolver
}

/**
 * 纯净聊天执行：无工具、极简 system prompt，直连 {@link ModelRequestService} 流式输出。
 */
class PureChatExecutionService {
  private readonly log = Log.tag('PureChatExecutionService')
  private readonly modelResolver: AgentModelResolver
  private readonly modelRequestService: ModelRequestService

  constructor(
    private readonly executionService: ExecutionService,
    private readonly configService: ConfigService,
    options: PureChatExecutionServiceOptions = {}
  ) {
    this.modelResolver = options.modelResolver ?? new AgentModelResolver()
    this.modelRequestService = options.modelRequestService ?? new ModelRequestService()
  }

  public async run(params: RunPureChatExecutionParams): Promise<ExecutionRecord> {
    return this.executionService.runManagedExecution({
      sourceSessionId: params.sourceSessionId,
      messages: params.messages,
      events: params.events,
      run: async ({ abortController, events }) => {
        const chatConfig = this.configService.chatConfig
        const systemConfig = this.configService.systemConfig
        const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, {
          provider: params.config.provider,
          model: params.config.model,
        })
        const runtime = await this.modelResolver.resolve(
          {
            ...effectiveChatConfig,
            thinkingDepth: resolveThinkingDepth(
              'fast',
              systemConfig.thinkingDepth,
              'pureChat.thinkingDepth'
            ),
          },
          systemConfig
        )
        const systemPrompt = buildPureChatSystemPrompt(params.config.locale)

        events.emitRuntime(ChatRuntimeEvents.phase('requesting-model'))
        this.log.info('pure chat model request start', {
          sessionId: params.config.sessionId,
          model: runtime.model,
          messageCount: params.messages.length,
        })

        try {
          const stream = this.modelRequestService.openPureChatStream({
            model: runtime.provider(runtime.model, runtime.modelRequestOptions),
            system: systemPrompt,
            messages: params.messages,
            abortSignal: abortController.signal,
            maxRetries: AiSdkMaxRetries,
            onError: () => undefined,
          })

          for await (const chunk of stream.textStream) {
            if (abortController.signal.aborted) break
            if (!chunk) continue

            events.emitTextDelta(chunk)
          }

          if (abortController.signal.aborted) return

          events.emitRuntime(ChatRuntimeEvents.done())
        } catch (error) {
          const appError = AppError.from(error)
          this.log.error('pure chat stream failed', appError)
          events.emitRuntime(ChatRuntimeEvents.error(appError.message, appError.code))
          throw appError
        }
      },
    })
  }
}

export { PureChatExecutionService }
export type { PureChatExecutionServiceOptions, RunPureChatExecutionParams }
