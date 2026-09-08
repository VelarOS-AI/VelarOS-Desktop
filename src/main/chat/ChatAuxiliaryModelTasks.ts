import type {
  ChatSummarizeForHandoffResponse,
  ChatTranslateThinkingResponse,
  ThinkingDepth,
  AppLocale,
} from '@velaros-ai/agent/protocol'
import { resolveThinkingDepth } from '@velaros-ai/agent/protocol'
import { isBlank, truncate } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type { MemoryRecallItem, MemoryRecallOptions } from '@velaros-ai/memory'
import {
  type AgentModelResolver,
  type ChatProviderId,
  type ModelRequestLanguageModel,
  type ModelRequestOptions,
  ModelRequestClient,
  type ModelRequestStreamText,
} from '@velaros-ai/model'

import type {
  AuxiliaryModelTaskId,
  ChatGenerateSuggestionsRequest,
  ChatGenerateSuggestionsResponse,
  ChatSummarizeForHandoffRequest,
  ChatTranslateThinkingRequest,
} from '@velaros/ipc'

import type { ConfigService } from '../config/Service'
import {
  isAuxiliaryModelTaskEnabled,
  resolveAuxiliaryModelRuntime,
} from '../model/AuxiliaryModelRuntime'
import type { ExecutionChatConfigResolver } from '../model/ExecutionChatConfig'

import {
  type ChatSuggestionDraftSet,
  ChatSuggestionDraftSetSchema,
  formatSuggestionMemoryContext,
  MinimumNewSessionSuggestionMemoryCount,
  normalizeChatSuggestionDrafts,
  resolveChatSuggestionMemoryScope,
  selectEligibleSuggestionMemories,
} from './ChatSuggestions'

/** 统一请求层的流式调用不重试，失败由上层 AppError 处理。 */
const AiSdkMaxRetries = 0

/** 思考过程翻译输入的最大字符数，防止超大 thinking block 打爆模型。 */
const ThinkingTranslationMaxChars = 120_000
const ThinkingTranslationTimeoutMs = 30_000

/** 续跑简报总结输入的最大字符数与超时。 */
const HandoffBriefMaxChars = 160_000
const HandoffBriefTimeoutMs = 45_000
const ChatSuggestionsTimeoutMs = 35_000
const ChatSuggestionTranscriptMaxChars = 60_000

interface ChatSuggestionMemorySource {
  recall(query: string, options?: MemoryRecallOptions): MemoryRecallItem[]
}

interface ChatAuxiliaryModelTasksOptions {
  modelResolver: AgentModelResolver
  resolveExecutionChatConfig: ExecutionChatConfigResolver
  thinkingTranslationTimeoutMs?: number
  modelRequestService?: ModelRequestClient
  streamText?: ModelRequestStreamText
}

/**
 * 辅助模型任务域：思考翻译 / 续跑简报 / 聊天建议。三个任务共用同一执行模板
 * {@link ChatAuxiliaryModelTasks.runAuxiliaryTask}（配置解析 → 辅助模型运行时 → 会话上下文
 * 注入 → 超时护栏 → 超时/中止归一为 AppError TIMEOUT），任务方法只写各自的入出参与校验。
 */
class ChatAuxiliaryModelTasks {
  private readonly modelResolver: AgentModelResolver
  private readonly resolveExecutionChatConfig: ExecutionChatConfigResolver
  private readonly modelRequestService: ModelRequestClient
  private readonly thinkingTranslationTimeoutMs: number

  constructor(
    private readonly configService: ConfigService,
    /** 推荐只读记忆源：renderer 不得直接读取 Claim。 */
    private readonly memorySuggestionSource: Nullable<ChatSuggestionMemorySource>,
    options: ChatAuxiliaryModelTasksOptions
  ) {
    this.modelResolver = options.modelResolver
    this.resolveExecutionChatConfig = options.resolveExecutionChatConfig
    this.thinkingTranslationTimeoutMs = Math.max(
      1,
      options.thinkingTranslationTimeoutMs ?? ThinkingTranslationTimeoutMs
    )
    this.modelRequestService =
      options.modelRequestService ?? new ModelRequestClient({ streamText: options.streamText })
  }

  /**
   * 将模型 thinking 原文翻译为界面语言（zh-CN → 简体中文，否则 English）。
   * 使用与聊天相同的 provider/model 解析，独立流式模型请求。
   */
  public async translateThinking(
    payload: ChatTranslateThinkingRequest
  ): Promise<ChatTranslateThinkingResponse> {
    const sourceText = payload.text.trim()
    if (isBlank(sourceText)) {
      throw new AppError('VALIDATION', '没有可翻译的思考过程。')
    }

    const targetLanguage = payload.locale === 'zh-CN' ? '简体中文' : 'English'
    const translatedText = await this.runAuxiliaryTask({
      taskId: 'thinkingTranslation',
      sessionId: payload.sessionId,
      provider: payload.provider,
      model: payload.model,
      thinkingDepth: payload.thinkingDepth,
      thinkingDepthField: 'ChatTranslateThinkingRequest.thinkingDepth',
      timerName: 'ChatService.translateThinking',
      timeoutMs: this.thinkingTranslationTimeoutMs,
      label: 'chat.thinkingTranslation',
      timeoutMessage: '思考过程翻译请求超时。',
      execute: ({ model, modelRequestOptions, abortSignal }) =>
        this.modelRequestService.collectTextStream({
          endpoint: 'chat.thinking-translation',
          system: [
            'You translate model reasoning text for display in a desktop chat UI.',
            `Translate the input into ${targetLanguage}.`,
            'Return only the translated text. Do not summarize, explain, redact, add markdown fences, or change code/path/API literals.',
            'Preserve line breaks and list structure as much as possible.',
          ].join('\n'),
          model,
          modelRequestOptions,
          messages: [{ role: 'user', content: truncate(sourceText, ThinkingTranslationMaxChars) }],
          maxRetries: AiSdkMaxRetries,
          abortSignal,
          onError: () => undefined,
        }),
    })
    const normalizedText = translatedText.trim()
    if (isBlank(normalizedText)) {
      throw new AppError('INTERNAL', '模型没有返回翻译结果。')
    }

    return {
      text: normalizedText,
    }
  }

  public async summarizeForHandoff(
    payload: ChatSummarizeForHandoffRequest
  ): Promise<ChatSummarizeForHandoffResponse> {
    const transcript = payload.transcript.trim()
    if (isBlank(transcript)) {
      throw new AppError('VALIDATION', '没有可用于生成续跑简报的对话内容。')
    }

    const brief = await this.runAuxiliaryTask({
      taskId: 'sessionHandoffBrief',
      sessionId: payload.sessionId,
      provider: payload.provider,
      model: payload.model,
      thinkingDepth: payload.thinkingDepth,
      thinkingDepthField: 'ChatSummarizeForHandoffRequest.thinkingDepth',
      timerName: 'ChatService.summarizeForHandoff',
      timeoutMs: HandoffBriefTimeoutMs,
      label: 'chat.sessionHandoffBrief',
      timeoutMessage: '续跑简报生成请求超时。',
      execute: ({ model, modelRequestOptions, abortSignal }) =>
        this.modelRequestService.collectTextStream({
          endpoint: 'chat.session-handoff-brief',
          system: buildHandoffBriefSystemPrompt(payload.locale, payload.workspaceHint?.trim()),
          model,
          modelRequestOptions,
          messages: [{ role: 'user', content: truncate(transcript, HandoffBriefMaxChars) }],
          maxRetries: AiSdkMaxRetries,
          abortSignal,
          onError: () => undefined,
        }),
    })
    const normalizedBrief = brief.trim()
    if (isBlank(normalizedBrief)) {
      throw new AppError('INTERNAL', '模型没有返回续跑简报。')
    }
    return { brief: normalizedBrief }
  }

  public async generateSuggestions(
    payload: ChatGenerateSuggestionsRequest
  ): Promise<ChatGenerateSuggestionsResponse> {
    const transcript = payload.transcript?.trim() ?? ''
    if (payload.phase === 'next-turn' && isBlank(transcript)) {
      throw new AppError('VALIDATION', '没有可用于生成下一步建议的对话内容。')
    }

    const systemConfig = this.configService.systemConfig
    // 建议卡关掉时静默返回空而不是让解析层抛：它挂在每轮结束的自动路径上，不是用户点的动作。
    if (!isAuxiliaryModelTaskEnabled(systemConfig, 'chatSuggestions'))
      return { suggestions: [], memoryCount: 0 }

    const recallQuery = payload.phase === 'next-turn' ? transcript.slice(-2_000) : ''
    // 建议卡比正常回合召回更严格：必须先有可验证的空间实体键，且只允许当前 scope。
    // browser 起始页 / 无根 project 不降级到 system 共享池，global Claim 也不逃逸进来。
    const memoryScopeId = resolveChatSuggestionMemoryScope({
      space: payload.space,
      browserSiteUrl: payload.browserSiteUrl,
      workspaceRoot: payload.workspaceRoot,
    })
    const recalledMemories = memoryScopeId
      ? (this.memorySuggestionSource?.recall(recallQuery, {
          limit: payload.phase === 'new-session' ? 18 : 8,
          scopeId: memoryScopeId,
          workspaceRoot: payload.workspaceRoot?.trim() || undefined,
          includeGlobal: false,
          excludeSessionId: payload.sessionId,
          excludeAgentConversationEchoes: true,
          categories: ['preference', 'goal', 'task', 'project', 'interest', 'procedure', 'fact'],
        }) ?? [])
      : []
    const memories = memoryScopeId
      ? selectEligibleSuggestionMemories(recalledMemories, memoryScopeId)
      : []

    // 新会话推荐宁缺毋滥：稳定 Claim 不够时直接返回空，不让模型从零猜用户。
    if (payload.phase === 'new-session' && memories.length < MinimumNewSessionSuggestionMemoryCount)
      return { suggestions: [], memoryCount: memories.length }

    const promptSections = [
      payload.workspaceHint?.trim() ? `Workspace context:\n${payload.workspaceHint.trim()}` : '',
      memories.length
        ? `Relevant long-term memories:\n${formatSuggestionMemoryContext(memories)}`
        : '',
      payload.phase === 'next-turn'
        ? `Recent conversation:\n${transcript.slice(-ChatSuggestionTranscriptMaxChars)}`
        : '',
    ].filter((section) => !isBlank(section))

    const draftSet = await this.runAuxiliaryTask({
      taskId: 'chatSuggestions',
      sessionId: payload.sessionId,
      provider: payload.provider,
      model: payload.model,
      thinkingDepth: payload.thinkingDepth,
      thinkingDepthField: 'ChatGenerateSuggestionsRequest.thinkingDepth',
      timerName: 'ChatService.generateSuggestions',
      timeoutMs: ChatSuggestionsTimeoutMs,
      label: `chat.suggestions.${payload.phase}`,
      timeoutMessage: '聊天建议生成请求超时。',
      execute: ({ model, modelRequestOptions, abortSignal }) =>
        this.modelRequestService.generateObject<ChatSuggestionDraftSet>({
          endpoint: `chat.suggestions.${payload.phase}`,
          system: buildChatSuggestionsSystemPrompt(payload.phase, payload.locale),
          model,
          modelRequestOptions,
          messages: [{ role: 'user', content: promptSections.join('\n\n') }],
          schema: ChatSuggestionDraftSetSchema,
          schemaName: 'ChatSuggestionSet',
          schemaDescription: 'Ordered optional chat composer suggestions with confidence scores.',
          maxRetries: AiSdkMaxRetries,
          abortSignal,
        }),
    })

    return {
      suggestions: normalizeChatSuggestionDrafts(payload.phase, draftSet),
      memoryCount: memories.length,
    }
  }

  /**
   * 三任务共用执行模板：解析生效聊天配置 → 辅助模型运行时（按任务路由）→ 注入会话
   * runtimeContext → TimerScope 超时护栏执行 → 超时/中止归一 AppError('TIMEOUT')。
   */
  private async runAuxiliaryTask<T>(input: {
    taskId: AuxiliaryModelTaskId
    sessionId: string
    provider?: ChatProviderId
    model?: string
    thinkingDepth?: ThinkingDepth
    /** thinkingDepth 校验报错时的字段定位标签。 */
    thinkingDepthField: string
    timerName: string
    timeoutMs: number
    label: string
    timeoutMessage: string
    execute: (args: {
      model: ModelRequestLanguageModel
      modelRequestOptions?: ModelRequestOptions
      abortSignal: AbortSignal
    }) => Promise<T>
  }): Promise<T> {
    const chatConfig = this.configService.chatConfig
    const systemConfig = this.configService.systemConfig
    const effectiveChatConfig = this.resolveExecutionChatConfig(chatConfig, systemConfig, {
      provider: input.provider,
      model: input.model,
    })
    const runtime = await resolveAuxiliaryModelRuntime({
      taskId: input.taskId,
      chatConfig: effectiveChatConfig,
      systemConfig,
      modelResolver: this.modelResolver,
      providerCollection: this.configService.modelProviders,
      thinkingDepth: resolveThinkingDepth(
        input.thinkingDepth,
        systemConfig.thinkingDepth,
        input.thinkingDepthField
      ),
    })
    const model = runtime.provider(runtime.model, {
      ...(runtime.modelRequestOptions ?? {}),
      runtimeContext: {
        ...(runtime.modelRequestOptions?.runtimeContext ?? {}),
        sessionId: input.sessionId,
      },
    })

    const timers = new TimerScope({ name: input.timerName })
    try {
      return await timers.withTimeout(
        input.timeoutMs,
        (abortSignal) =>
          input.execute({
            model,
            modelRequestOptions: runtime.modelRequestOptions,
            abortSignal,
          }),
        {
          label: input.label,
          timeoutMessage: input.timeoutMessage,
        }
      )
    } catch (error) {
      if (isTimeoutOrAbortError(error)) {
        throw new AppError('TIMEOUT', input.timeoutMessage, error)
      }
      throw error
    } finally {
      timers.dispose()
    }
  }
}

function isTimeoutOrAbortError(error: unknown): boolean {
  return (
    error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError')
  )
}

export { ChatAuxiliaryModelTasks }
export type { ChatSuggestionMemorySource }

function buildHandoffBriefSystemPrompt(locale: AppLocale, workspaceHint?: string): string {
  const language = locale === 'zh-CN' ? 'Simplified Chinese' : 'English'
  const workspaceLine = !!workspaceHint
    ? `The continuation runs in this workspace: ${workspaceHint}.`
    : 'The continuation runs in a fresh session in the same workspace.'

  return [
    'You write a concise handoff brief so a FRESH chat session can continue an unfinished task without the prior conversation.',
    `Write in ${language}.`,
    workspaceLine,
    'Structure the brief with short sections: Goal, Done so far, Open threads / next steps, Key decisions & constraints.',
    'Be specific: keep file paths, commands, identifiers, and URLs verbatim. Do not invent facts not present in the input.',
    'Rebuild the current goal from the latest user corrections and host current task state. Include only currently effective requirements, constraints, and unfinished steps.',
    'Describe historical work as evidence. Do not repeat superseded requests, even as exclusions or removal notes. Preserve ongoing task intent when the latest message only says to continue.',
    'Return a factual task summary with source references rather than introducing new instructions. No preamble, no markdown code fences.',
    'Keep it under ~350 words.',
  ].join('\n')
}

function buildChatSuggestionsSystemPrompt(
  phase: ChatGenerateSuggestionsRequest['phase'],
  locale: AppLocale
): string {
  const language = locale === 'zh-CN' ? 'Simplified Chinese' : 'English'
  const phaseGuidance =
    phase === 'new-session'
      ? [
          'Infer a few useful things the user may want to do now from the supplied long-term memories.',
          'Only suggest intentions strongly supported by multiple memories. Do not expose private memory details or pretend certainty.',
        ]
      : [
          'Suggest the most likely useful next actions after the completed assistant turn in the supplied recent conversation.',
          'Do not repeat work that the assistant already completed. Prefer concrete continuation, verification, review, or follow-up actions.',
          'Each prompt is shown directly as a one-line composer completion. Make it concise and actionable; do not write a heading plus description inside the prompt.',
        ]

  return [
    'You generate short, optional suggestion cards for a desktop chat composer.',
    `Write in ${language}.`,
    ...phaseGuidance,
    'Return 2 to 4 suggestions ordered by estimated likelihood, highest first.',
    'Each prompt must be a complete first-person user message that can be sent as-is.',
    'Keep titles short, reasons to one short sentence, and confidence between 0 and 1.',
    'Return structured JSON only. Never include markdown fences.',
  ].join('\n')
}
