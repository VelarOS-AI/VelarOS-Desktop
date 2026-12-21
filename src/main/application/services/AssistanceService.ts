import type {
  AuxiliaryModelTaskId,
  ChatGenerateSuggestionsRequest,
  ChatGenerateSuggestionsResponse,
  ChatTranslateThinkingRequest,
} from '@velaros/ipc'

import { isBlank, truncate } from '@velaros-ai/velaros/core'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'
import {
  type AgentModelResolverApi,
  createModelRequestClient,
  type ModelRequestClientApi,
  type ModelRequestLanguageModel,
  type ModelRequestOptions,
} from '@velaros-ai/velaros/model'

import { userFacingError } from '@shared/UserFacingError'

import type {
  ChatSuggestionDraftSet,
  SuggestionMemoryContext,
} from '../../domain/rules/AssistanceRules'
import {
  buildChatSuggestionsSystemPrompt,
  ChatSuggestionDraftSetSchema,
  MinimumNewSessionSuggestionMemoryCount,
  normalizeChatSuggestionDrafts,
} from '../../domain/rules/AssistanceRules'
import type { ExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'
import { resolveAuxiliaryModelRuntime } from '../runtime/AuxiliaryModelRuntime'

import type { ConfigServiceApi } from './ConfigService'
import type { PeopleServiceApi } from './PeopleService'

/** 统一请求层的流式调用不重试，失败由上层 AppError 处理。 */
const AiSdkMaxRetries = 0

/** 思考过程翻译输入的最大字符数，防止超大 thinking block 打爆模型。 */
const ThinkingTranslationMaxChars = 120_000
const ThinkingTranslationTimeoutMs = 30_000

const ChatSuggestionsTimeoutMs = 35_000

/** 产品辅助任务依赖；Memory 自己决定如何读取和过滤记忆。 */
export interface AssistanceServiceOptions {
  assertAccess(): void
  config: Pick<ConfigServiceApi, 'systemConfig' | 'chatConfig'>
  selectModel: ExecutionChatConfigResolver
  modelResolver: AgentModelResolverApi
  people: Pick<PeopleServiceApi, 'get'>
  requests?: ModelRequestClientApi
  thinkingTranslationTimeoutMs?: number
  nextSuggestions?(
    sessionId: string,
    inputId: string,
    language: 'zh' | 'en'
  ): Promise<ChatSuggestionDraftSet['suggestions']>
  readSuggestionMemories?(request: ChatGenerateSuggestionsRequest): SuggestionMemoryContext
}

/** 应用级辅助模型任务；隐藏窗口继续，退出登录中断，退出应用关闭。 */
export interface AssistanceServiceApi {
  translateThinking(request: ChatTranslateThinkingRequest): Promise<{ text: string }>
  generateSuggestions(
    request: ChatGenerateSuggestionsRequest
  ): Promise<ChatGenerateSuggestionsResponse>
  interrupt(): Promise<void>
  close(): Promise<void>
}

export class AssistanceService implements AssistanceServiceApi {
  private readonly requests: ModelRequestClientApi
  private readonly thinkingTranslationTimeoutMs: number
  private readonly running = new Set<{ controller: AbortController; drained: Promise<void> }>()
  private interrupting?: Promise<void>
  private closing?: Promise<void>

  constructor(private readonly options: AssistanceServiceOptions) {
    this.requests = options.requests ?? createModelRequestClient()
    this.thinkingTranslationTimeoutMs = Math.max(
      1,
      options.thinkingTranslationTimeoutMs ?? ThinkingTranslationTimeoutMs
    )
  }

  /**
   * 将模型 thinking 原文翻译为界面语言（zh-CN → 简体中文，否则 English）。
   * 使用当前聊天模型或配置文件覆盖，独立发起流式请求。
   */
  public async translateThinking(payload: ChatTranslateThinkingRequest): Promise<{ text: string }> {
    const sourceText = payload.text.trim()
    if (isBlank(sourceText)) {
      throw userFacingError('VALIDATION', '没有可翻译的思考过程。', {
        key: 'errors.assistance.translationEmpty',
      })
    }

    const targetLanguage = payload.locale === 'zh-CN' ? '简体中文' : 'English'
    const translatedText = await this.runAuxiliaryTask({
      taskId: 'thinkingTranslation',
      sessionId: payload.sessionId,
      selection: payload,
      timeoutMs: this.thinkingTranslationTimeoutMs,
      label: 'chat.thinkingTranslation',
      timeoutMessage: '思考过程翻译请求超时。',
      execute: ({ model, modelRequestOptions, abortSignal }) =>
        this.requests.collectTextStream({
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
      throw userFacingError('INTERNAL', '模型没有返回翻译结果。', {
        key: 'errors.assistance.translationResultEmpty',
      })
    }

    return {
      text: normalizedText,
    }
  }

  public async generateSuggestions(
    payload: ChatGenerateSuggestionsRequest
  ): Promise<ChatGenerateSuggestionsResponse> {
    this.assertAvailable()
    if (!this.options.config.systemConfig.auxiliaryModels.chatSuggestions.enabled)
      return { suggestions: [], memoryCount: 0 }
    if (payload.phase === 'next-turn') {
      const suggestions = this.options.config.systemConfig.auxiliaryModels.assistant.enabled
        ? await this.options.nextSuggestions?.(
            payload.sessionId,
            payload.inputId,
            payload.locale === 'zh-CN' ? 'zh' : 'en'
          )
        : []
      this.assertAvailable()
      return {
        suggestions: normalizeChatSuggestionDrafts('next-turn', { suggestions: suggestions ?? [] }),
        memoryCount: 0,
      }
    }

    const memories = this.options.readSuggestionMemories?.(payload) ?? { count: 0, content: '' }

    // 新会话推荐宁缺毋滥：稳定 Claim 不够时直接返回空，不让模型从零猜用户。
    if (payload.personId === null && memories.count < MinimumNewSessionSuggestionMemoryCount)
      return { suggestions: [], memoryCount: memories.count }

    const draftSet = await this.runAuxiliaryTask({
      taskId: 'chatSuggestions',
      sessionId: payload.sessionId,
      selection: payload,
      timeoutMs: ChatSuggestionsTimeoutMs,
      label: `chat.suggestions.${payload.phase}`,
      timeoutMessage: '聊天建议生成请求超时。',
      execute: async ({ model, modelRequestOptions, abortSignal }) => {
        const person =
          payload.personId === null ? null : await this.options.people.get(payload.personId)
        this.assertAvailable()
        abortSignal.throwIfAborted()
        const promptSections = [
          person
            ? `Selected person profile:\n${JSON.stringify({ name: person.name, specialty: person.specialty, description: person.description, tags: person.tags, skills: person.configuration.instructions, preferences: person.configuration.preferences })}`
            : '',
          memories.count ? `Relevant long-term memories:\n${memories.content}` : '',
        ].filter((section) => !isBlank(section))
        return this.requests.generateObject<ChatSuggestionDraftSet>({
          endpoint: `chat.suggestions.${payload.phase}`,
          system: buildChatSuggestionsSystemPrompt(payload.locale),
          model,
          modelRequestOptions,
          messages: [{ role: 'user', content: promptSections.join('\n\n') }],
          schema: ChatSuggestionDraftSetSchema,
          schemaName: 'ChatSuggestionSet',
          schemaDescription: 'Ordered optional chat composer suggestions with confidence scores.',
          maxRetries: AiSdkMaxRetries,
          abortSignal,
        })
      },
    })

    return {
      suggestions: normalizeChatSuggestionDrafts(payload.phase, draftSet),
      memoryCount: memories.count,
    }
  }

  public interrupt(): Promise<void> {
    if (this.interrupting) return this.interrupting
    const receipt = Promise.withResolvers<void>()
    this.interrupting = receipt.promise
    const running = [...this.running]
    for (const task of running) task.controller.abort()
    void Promise.all(running.map((task) => task.drained)).then(() => {
      this.interrupting = undefined
      receipt.resolve()
    })
    return receipt.promise
  }

  public close(): Promise<void> {
    if (this.closing) return this.closing
    const receipt = Promise.withResolvers<void>()
    this.closing = receipt.promise
    void this.interrupt().then(receipt.resolve, receipt.reject)
    return receipt.promise
  }

  private assertAvailable(): void {
    this.options.assertAccess()
    if (this.closing || this.interrupting)
      throw userFacingError('UNAVAILABLE', 'Auxiliary tasks are stopping.', {
        key: 'errors.assistance.stopping',
      })
  }

  /** 从模型解析开始计时，传递同一中止信号，并等待底层操作实际收尾。 */
  private async runAuxiliaryTask<T>(input: {
    taskId: AuxiliaryModelTaskId
    selection: Pick<ChatTranslateThinkingRequest, 'provider' | 'model'>
    sessionId: string
    timeoutMs: number
    label: string
    timeoutMessage: string
    execute(args: {
      model: ModelRequestLanguageModel
      modelRequestOptions?: ModelRequestOptions
      abortSignal: AbortSignal
    }): Promise<T>
  }): Promise<T> {
    this.assertAvailable()
    const controller = new AbortController()
    const receipt = Promise.withResolvers<void>()
    const entry = { controller, drained: receipt.promise }
    this.running.add(entry)
    const timers = new TimerScope({ name: 'AssistanceService' })
    let started = false
    const finish = (): void => {
      this.running.delete(entry)
      receipt.resolve()
    }
    try {
      return await timers.withTimeout(
        input.timeoutMs,
        async (abortSignal) => {
          started = true
          try {
            abortSignal.throwIfAborted()
            const systemConfig = this.options.config.systemConfig
            const runtime = await resolveAuxiliaryModelRuntime({
              taskId: input.taskId,
              systemConfig,
              modelResolver: this.options.modelResolver,
              chatConfig: this.options.config.chatConfig,
              selection: input.selection,
              selectModel: this.options.selectModel,
              signal: abortSignal,
            })
            abortSignal.throwIfAborted()
            const model = runtime.provider(runtime.model, {
              ...runtime.modelRequestOptions,
              runtimeContext: {
                ...runtime.modelRequestOptions?.runtimeContext,
                sessionId: input.sessionId,
              },
            })
            const result = await input.execute({
              model,
              modelRequestOptions: runtime.modelRequestOptions,
              abortSignal,
            })
            abortSignal.throwIfAborted()
            return result
          } finally {
            finish()
          }
        },
        { signal: controller.signal, label: input.label, timeoutMessage: input.timeoutMessage }
      )
    } catch (error) {
      if (error instanceof DOMException && error.name === 'TimeoutError')
        throw userFacingError(
          'TIMEOUT',
          input.timeoutMessage,
          { key: 'errors.assistance.timeout' },
          { cause: error }
        )
      if (controller.signal.aborted)
        throw userFacingError(
          'CANCELLED',
          'Auxiliary task interrupted.',
          { key: 'errors.assistance.interrupted' },
          { cause: error }
        )
      throw error
    } finally {
      if (!started) finish()
      timers.dispose()
    }
  }
}
