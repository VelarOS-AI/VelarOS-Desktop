import type { ExecutionService } from '@velaros-ai/agent-runtime'
import type { ExecutionEventBus } from '@velaros-ai/agent-runtime'
import {
  createInlineReasoningTagSplitState,
  flushInlineReasoningTagTail,
  type InlineReasoningSegment,
  readGeneratedFilePayload,
  readSourcePayload,
  splitInlineReasoningTagDelta,
} from '@velaros-ai/agent-runtime'
import { Log } from '@velaros-ai/core'
import { resolveThinkingDepth } from '@velaros-ai/core/constants/typedFieldAsserts'
import { AppError } from '@velaros-ai/core/error'
import type { AppLocale, ExecutionRecord } from '@velaros-ai/core/types'
import { ChatRuntimeEvents } from '@velaros-ai/core/types'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import {
  type AgentModelResolver,
  applyModelRequestPolicy,
  type ChatProviderId,
  ModelRequestService,
} from '@velaros-ai/model-runtime'
import type { ModelMessage } from 'ai'

import type { ConfigService } from '../config/Service'
import { DesktopUtilityCallRequestPolicy } from '../model/DesktopModelRequestPolicies'
import type { ExecutionChatConfigResolver } from '../model/ExecutionChatConfig'

import { buildPureChatSystemPrompt } from './pureChatSystemPrompt'
import { buildPureChatTurnContextPayload } from './pureChatTurnContext'

const AiSdkMaxRetries = 0
const DefaultPureChatTimeoutMs = 30_000

interface RunPureChatExecutionParams {
  sourceSessionId: string
  sourceWorkspaceContextId?: LooseOptional<string>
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
  modelResolver: AgentModelResolver
  resolveExecutionChatConfig: ExecutionChatConfigResolver
  pureChatTimeoutMs?: number
}

/**
 * 纯净聊天执行：无工具、极简 system prompt，直连 {@link ModelRequestService} 流式输出。
 */
class PureChatExecutionService {
  private readonly log = Log.tag('PureChatExecutionService')
  private readonly modelResolver: AgentModelResolver
  private readonly resolveExecutionChatConfig: ExecutionChatConfigResolver
  private readonly modelRequestService: ModelRequestService
  private readonly pureChatTimeoutMs: number

  constructor(
    private readonly executionService: ExecutionService,
    private readonly configService: ConfigService,
    options: PureChatExecutionServiceOptions
  ) {
    this.modelResolver = options.modelResolver
    this.resolveExecutionChatConfig = options.resolveExecutionChatConfig
    this.modelRequestService = options.modelRequestService ?? new ModelRequestService()
    this.pureChatTimeoutMs = Math.max(1, options.pureChatTimeoutMs ?? DefaultPureChatTimeoutMs)
  }

  public async run(params: RunPureChatExecutionParams): Promise<ExecutionRecord> {
    return this.executionService.runManagedExecution({
      sourceSessionId: params.sourceSessionId,
      sourceScopeMetadata: params.sourceWorkspaceContextId
        ? { resourceId: params.sourceWorkspaceContextId }
        : undefined,
      messages: params.messages,
      events: params.events,
      run: async ({ abortController, events }) => {
        const chatConfig = this.configService.chatConfig
        const systemConfig = this.configService.systemConfig
        const effectiveChatConfig = this.resolveExecutionChatConfig(chatConfig, systemConfig, {
          provider: params.config.provider,
          model: params.config.model,
        })
        const routedChatConfig =
          effectiveChatConfig.provider === 'velar'
            ? { ...effectiveChatConfig, model: 'velar/chat' }
            : effectiveChatConfig
        const runtime = await this.modelResolver.resolve(
          {
            ...routedChatConfig,
            thinkingDepth: resolveThinkingDepth(
              'fast',
              systemConfig.thinkingDepth,
              'pureChat.thinkingDepth'
            ),
          },
          systemConfig
        )
        const pureChatModelRequestOptions = {
          ...(runtime.modelRequestOptions ?? {}),
          requestPolicy:
            runtime.modelRequestOptions?.requestPolicy ?? DesktopUtilityCallRequestPolicy,
        }
        events.emitRuntime(ChatRuntimeEvents.phase('building-prompt'))
        const systemPrompt = buildPureChatSystemPrompt(params.config.locale)

        events.emitTurnContext(
          buildPureChatTurnContextPayload({
            systemPrompt,
            messages: params.messages,
            provider: params.config.provider,
            model: runtime.model,
            providerModel: runtime.providerModel,
            contextWindow: runtime.contextWindow,
          })
        )

        events.emitRuntime(ChatRuntimeEvents.phase('requesting-model'))
        this.log.info('pure chat model request start', {
          sessionId: params.config.sessionId,
          model: runtime.model,
          messageCount: params.messages.length,
        })

        const timers = new TimerScope({ name: 'PureChatExecutionService.run' })
        try {
          await timers.withTimeout(
            this.pureChatTimeoutMs,
            async (requestSignal) => {
              const stream = this.modelRequestService.openPureChatStream(
                applyModelRequestPolicy(
                  {
                    model: runtime.provider(runtime.model, {
                      ...pureChatModelRequestOptions,
                      runtimeContext: {
                        ...(pureChatModelRequestOptions.runtimeContext ?? {}),
                        sessionId: params.config.sessionId,
                      },
                    }),
                    system: systemPrompt,
                    messages: params.messages,
                    abortSignal: requestSignal,
                    maxRetries: AiSdkMaxRetries,
                    onError: () => undefined,
                  },
                  pureChatModelRequestOptions
                )
              )

              // 把内联 `<think>...</think>` 抽成 reasoning，让纯聊天也能看到思考过程；
              // 没有标签时是纯透传，等价于原来的直发文本。
              const inlineReasoningTagState = createInlineReasoningTagSplitState()
              const emitInlineReasoningSegments = (segments: InlineReasoningSegment[]): void => {
                for (const segment of segments) {
                  if (!segment.text) continue
                  if (segment.kind === 'reasoning') {
                    events.emitReasoningDelta({ id: 'inline-think', text: segment.text })
                  } else {
                    events.emitTextDelta(segment.text)
                  }
                }
              }

              for await (const chunk of stream.fullStream) {
                if (requestSignal.aborted) break
                if (chunk.type === 'reasoning-delta') {
                  events.emitReasoningDelta({ id: chunk.id, text: chunk.text })
                  continue
                }

                const generatedFile = readGeneratedFilePayload(chunk)
                if (generatedFile) {
                  events.emitGeneratedFile(generatedFile)
                  continue
                }

                const source = readSourcePayload(chunk)
                if (source) {
                  events.emitSource(source)
                  continue
                }

                if (chunk.type !== 'text-delta' || !chunk.text) continue

                emitInlineReasoningSegments(
                  splitInlineReasoningTagDelta(inlineReasoningTagState, chunk.text)
                )
              }

              if (requestSignal.aborted) return

              emitInlineReasoningSegments(flushInlineReasoningTagTail(inlineReasoningTagState))

              events.emitRuntime(ChatRuntimeEvents.done())
            },
            {
              label: 'chat.pureTurn',
              signal: abortController.signal,
              timeoutMessage: '纯净聊天请求超时。',
            }
          )
        } catch (error) {
          if (abortController.signal.aborted) return

          const appError = this.toPureChatAppError(error)
          this.log.error('pure chat stream failed', appError)
          events.emitRuntime(
            ChatRuntimeEvents.error(appError.message, appError.code, appError.context)
          )
          throw appError
        } finally {
          timers.dispose()
        }
      },
    })
  }

  private toPureChatAppError(error: unknown): AppError {
    if (error instanceof Error && error.name === 'TimeoutError')
      return new AppError('TIMEOUT', error.message || '纯净聊天请求超时。', error)

    return AppError.from(error)
  }
}

export { PureChatExecutionService }
export type { PureChatExecutionServiceOptions, RunPureChatExecutionParams }
