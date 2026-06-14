import type { ModelMessage } from 'ai'
import type { BrowserWindow } from 'electron'

import type { ChatMessageHelper } from '@velaros/agent-runtime'
import { type AgentPermissionPolicy } from '@velaros/agent-runtime'
import { chatStreamProtocol } from '@velaros/core/chat-stream'
import { AppError } from '@velaros/core/error'
import type {
  ChatCompactContextRequest,
  ChatCompactContextResponse,
  ChatSendContextView,
  ChatSendRequest,
  SerializedMessage,
} from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'

import type { ConfigService } from '../config/Service'
import { ExecutionEventBus } from '../execution/Events'
import { type SoloExecutionService } from '../execution/Solo'
import { embeddingChatProviderContext } from '../memory/EmbeddingChatProviderContext'
import { executionDvdStore } from '../storage/chat/ExecutionDvdStore'

import {
  ContextViewCompactionService,
  type ContextViewSemanticSummarizeFn,
} from './ContextViewCompactionService'
import { type PureChatExecutionService } from './PureChatExecutionService'
import { resolveChatRunPlan } from './RunPlan'
import { ChatStreamBridge } from './StreamBridge'

/**
 * 聊天执行协调：run 链路 + context view 压缩。
 *
 * ## run 链路
 * ```
 * ChatService.handleSend
 *   → ChatExecutionCoordinator.run(window, request)
 *       → resolveChatRunPlan
 *       → buildRequestModelMessages
 *       → ChatStreamBridge + ExecutionEventBus → SoloExecutionService.run
 * ```
 *
 * ## compact 链路
 * ```
 * ChatService.handleCompactContext → compactContextView → ContextViewCompactionService.compact
 * ```
 */
class ChatExecutionCoordinator {
  private readonly log = Log.tag('ChatExecutionCoordinator')
  private readonly contextViewCompaction: ContextViewCompactionService

  constructor(
    private readonly soloExecutionService: SoloExecutionService,
    private readonly pureChatExecutionService: PureChatExecutionService,
    private readonly messageHelper: ChatMessageHelper,
    private readonly permissionPolicy: AgentPermissionPolicy,
    private readonly configService: ConfigService,
    contextSemanticSummarizer?: ContextViewSemanticSummarizeFn
  ) {
    this.contextViewCompaction = new ContextViewCompactionService(
      messageHelper,
      configService,
      contextSemanticSummarizer
    )
  }

  public async run(window: BrowserWindow, request: ChatSendRequest): Promise<void> {
    const triggerMessage = resolveExecutionDvdTriggerMessage(request)
    const triggerMessageId = toNullable(triggerMessage?.messageId)
    const streamBridge = new ChatStreamBridge({
      window,
      sourceSessionId: request.sessionId,
      triggerMessageId: toOptional(triggerMessageId),
      triggerMessage,
      dvdStore: executionDvdStore,
      dvdMetadata: {
        provider: request.provider,
        model: request.model,
        developerContext: toOptional(request.developerContext),
      },
    })
    let hasStreamFailureEvent = false
    const events = new ExecutionEventBus({
      agent: (agentEvent) => {
        if (chatStreamProtocol.isFailureAgentEvent(agentEvent)) {
          hasStreamFailureEvent = true
        }

        streamBridge.handleEvent(agentEvent)
      },
      state: (executionState) => streamBridge.handleExecutionState(executionState),
      debug: (debugPayload) => streamBridge.handleExecutionDebug(debugPayload),
    })

    try {
      const runPlan = resolveChatRunPlan({
        request,
        chatConfig: this.configService.chatConfig,
        systemConfig: this.configService.systemConfig,
      })
      const {
        chatConfig: effectiveChatConfig,
        surfaceProfile,
        requestOptions: resolved,
        runProfilePolicy,
        orchestratorMode,
      } = runPlan

      const modelMessages = this.buildRequestModelMessages(request)
      const canUsePureChat =
        resolved.pureChatMode &&
        surfaceProfile.id === 'chat' &&
        !isPresent(request.developerContext)

      if (resolved.pureChatMode && !canUsePureChat) {
        this.log.warn('忽略非 chat surface 的纯净聊天模式请求，回退 Agent 路径', {
          sessionId: request.sessionId,
          agentSurfaceId: surfaceProfile.id,
          developerContext: request.developerContext,
        })
      }

      if (canUsePureChat) {
        await embeddingChatProviderContext.runWithAnswerProvider(
          effectiveChatConfig.provider,
          async () => {
            await this.pureChatExecutionService.run({
              sourceSessionId: request.sessionId,
              messages: modelMessages,
              config: {
                provider: effectiveChatConfig.provider,
                model: effectiveChatConfig.model,
                apiKey: effectiveChatConfig.apiKey,
                baseURL: effectiveChatConfig.baseURL,
                locale: request.locale,
                sessionId: request.sessionId,
                windowId: window.id,
              },
              events,
            })
          }
        )
        return
      }

      const executionParams = {
        sourceSessionId: request.sessionId,
        messages: modelMessages,
        config: {
          provider: effectiveChatConfig.provider,
          model: effectiveChatConfig.model,
          apiKey: effectiveChatConfig.apiKey,
          baseURL: effectiveChatConfig.baseURL,
          locale: request.locale,
          sessionId: request.sessionId,
          windowId: window.id,
          promptFeatures: resolved.promptFeatures,
          workspaceSandboxEnabled: resolved.workspaceSandboxEnabled,
          goalMode: resolved.goalMode,
          space: resolved.space,
          orchestratorMode,
          thinkingDepth: runProfilePolicy.defaults.thinkingDepth,
          autoMemoryEnabled: resolved.autoMemoryEnabled,
          sessionLineage: request.sessionLineage,
          selectedSkillIds: request.selectedSkillIds,
          browserControlMode: resolved.browserControlMode,
          toolSurfaceProfile: runProfilePolicy.defaults.toolSurfaceProfile,
          runProfile: resolved.runProfile,
          permissionConfirmationMode:
            this.configService.systemConfig.advancedRuntime.permissionConfirmationMode,
          agentSurfaceId: surfaceProfile.id,
          surfaceProfile,
          developerContext: toNullable(request.developerContext),
          grantedPermissions: this.permissionPolicy.resolveGrantedPermissions(),
        },
        events,
      }

      await embeddingChatProviderContext.runWithAnswerProvider(
        effectiveChatConfig.provider,
        async () => {
          await this.soloExecutionService.run(executionParams)
        }
      )
    } catch (error) {
      const appError = AppError.from(error)
      this.log.error('聊天执行失败', appError)

      if (!hasStreamFailureEvent) {
        events.emitRuntime(ChatRuntimeEvents.error(appError.message, appError.code))
      }
    }
  }

  public compactContextView(
    request: ChatCompactContextRequest
  ): Promise<ChatCompactContextResponse> {
    return this.contextViewCompaction.compact(request)
  }

  public toModelMessages(messages: SerializedMessage[]): ModelMessage[] {
    return this.messageHelper.toModelMessages(messages)
  }

  private buildRequestModelMessages(request: ChatSendRequest): ModelMessage[] {
    const contextView = request.modelContextView
    if (!this.isUsableContextView(contextView, request.messages))
      return this.messageHelper.toModelMessages(request.messages)

    const contextViewMessages = this.normalizeContextViewMessages(contextView.messages)
    if (!contextViewMessages) {
      this.log.warn('忽略无效 context view：model messages 结构不合法', {
        sessionId: request.sessionId,
        viewId: contextView.viewId,
      })
      return this.messageHelper.toModelMessages(request.messages)
    }

    const appendedMessages = this.messageHelper.toModelMessages(
      request.messages.slice(contextView.coveredMessageCount)
    )
    return [...contextViewMessages, ...appendedMessages]
  }

  private isUsableContextView(
    contextView: LooseOptional<ChatSendContextView>,
    messages: SerializedMessage[]
  ): contextView is ChatSendContextView {
    const hasValidShape =
      !!contextView &&
      isArray(contextView.messages) &&
      !contextView.messages.isEmpty &&
      Number.isInteger(contextView.coveredMessageCount) &&
      contextView.coveredMessageCount >= 0 &&
      contextView.coveredMessageCount <= messages.length
    if (!hasValidShape) return false

    if (contextView.coveredMessageCount === 0)
      return (
        !isPresent(contextView.sourceLastMessageId) &&
        !isPresent(contextView.sourceLastMessageTimestamp)
      )

    const boundaryMessage = messages[contextView.coveredMessageCount - 1]
    return (
      isString(contextView.sourceLastMessageId) &&
      isNumber(contextView.sourceLastMessageTimestamp) &&
      boundaryMessage?.messageId === contextView.sourceLastMessageId &&
      boundaryMessage?.timestamp === contextView.sourceLastMessageTimestamp
    )
  }

  private normalizeContextViewMessages(messages: unknown[]): Nullable<ModelMessage[]> {
    const normalized = messages.filter((message): message is ModelMessage =>
      this.isContextViewModelMessage(message)
    )
    return normalized.length === messages.length ? normalized : null
  }

  private isContextViewModelMessage(message: unknown): message is ModelMessage {
    if (!isObject(message)) return false
    const record = message as Record<string, unknown>
    const role = record.role
    if (role !== 'system' && role !== 'user' && role !== 'assistant' && role !== 'tool')
      return false

    return this.isModelMessageContent(record.content)
  }

  private isModelMessageContent(content: unknown): boolean {
    if (isString(content)) return true
    if (!isArray(content) || content.isEmpty) return false

    return content.every(
      (part) => isObject(part) && isString((part as Record<string, unknown>).type)
    )
  }
}

function resolveExecutionDvdTriggerMessage(request: ChatSendRequest): Nullable<SerializedMessage> {
  for (let index = request.messages.length - 1; index >= 0; index -= 1) {
    const message = request.messages[index]
    if (message?.role === 'user' && isString(message.messageId) && !message.messageId.isBlank)
      return message
  }

  return null
}

export { ChatExecutionCoordinator, resolveExecutionDvdTriggerMessage }
export type { ContextViewSemanticSummarizeFn } from './ContextViewCompactionService'
