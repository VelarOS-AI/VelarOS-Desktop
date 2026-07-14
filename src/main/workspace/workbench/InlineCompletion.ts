import {
  getDefaultProviderRuntimeConfig,
  getResolvedProviderModel,
} from '@velaros/core/constants/chat'
import { pickFastInlineCompletionModel } from '@velaros/core/constants/inlineCompletionModel'
import { AppError } from '@velaros/core/error'
import type {
  ChatConfig,
  WorkbenchInlineCompletionRequest,
  WorkbenchInlineCompletionResult,
} from '@velaros/core/types'
import { findProviderRuntimeConfig } from '@velaros/core/utils/ProviderRuntimeAvailability'
import { AgentModelResolver, ModelRequestService } from '@velaros/model-runtime'

import type { ConfigService } from '../../config/Service'

/**
 * AirJelly 内联补全固定走最快档 'lite'。
 *
 * AirJelly 主聊天默认模型是服务端自动路由的 'auto'；实测把 'auto' 原样用于短 FIM 补全请求，
 * 网关几乎总是返回空补全(约 9 成),补全“看似从不生效”。必须像 velar('velar/fast')那样钉到
 * 具体的快档模型才有稳定输出。lite 是最快档,最适合低延迟内联补全。
 */
const AirJellyInlineCompletionModel = 'lite'

const InlineCompletionMaxOutputTokens = 160
/** 单次补全最长字符数；超过即停止流式生成，避免整段函数式的过长建议。 */
const InlineCompletionMaxChars = 480
/** 送给模型的前文/后文预算：前文给足语境，后文只需少量提示。 */
const PrefixMaxChars = 4000
const SuffixMaxChars = 1200
const CursorMarker = '<|cursor|>'

const EmptyResult: WorkbenchInlineCompletionResult = { completion: '' }

/**
 * 编辑器 Tab 内联补全生成器（Cursor 式 ghost text 的后端）。
 *
 * 模型解析默认沿用主聊天服务商与密钥（auxiliaryModels.editorTabCompletion.provider='chat-config'）；
 * 当补全模型留空时，在同一服务商目录下自动挑一个更快的补全型号（[[pickFastInlineCompletionModel]]），
 * 避免用重推理主模型跑内联补全导致明显偏慢偏贵。任何解析/模型错误都吞掉并返回空补全，绝不打断编辑。
 */
class InlineCompletionGenerator {
  private readonly log = Log.tag('InlineCompletionGenerator')
  private readonly modelResolver = new AgentModelResolver()

  constructor(
    private readonly configService: ConfigService,
    private readonly modelRequestService: ModelRequestService = new ModelRequestService()
  ) {}

  public async generate(
    request: WorkbenchInlineCompletionRequest
  ): Promise<WorkbenchInlineCompletionResult> {
    const prefix = request.prefix ?? ''
    // 临时探针：确认前端是否真的把补全请求打到了后端（renderer 日志不落盘，只能从主进程侧看）。
    this.log.info('inline completion requested', {
      path: request.path,
      language: request.language,
      prefixLen: prefix.length,
      suffixLen: (request.suffix ?? '').length,
    })
    // 光标前完全没有内容时不值得请求模型。
    if (prefix.trim().isBlank) return EmptyResult

    try {
      const chatConfig = this.resolveEffectiveChatConfig()
      const systemConfig = this.configService.systemConfig
      const runtime = await this.modelResolver.resolve(
        { ...chatConfig, thinkingDepth: 'fast' },
        systemConfig
      )

      const text = await this.modelRequestService.generateInlineCompletion({
        model: runtime.provider(runtime.model, runtime.modelRequestOptions),
        modelRequestOptions: runtime.modelRequestOptions,
        maxOutputTokens: InlineCompletionMaxOutputTokens,
        maxRetries: 0,
        prompt: this.buildPrompt(request),
        // 流式生成出错时不抛（补全是锦上添花，绝不打断编辑），但必须把错误记下来——否则
        // 整条链路三层静默吞错，补全“从不出现却查不到原因”。
        onError: ({ error }) =>
          this.log.warn('inline completion stream error', {
            provider: chatConfig.provider,
            model: runtime.model,
            error: AppError.getMessage(error),
          }),
        stopWhen: (accumulated) => accumulated.length > InlineCompletionMaxChars,
      })

      const completion = this.cleanCompletion(text)
      // 临时探针：看模型到底返回了什么——区分“模型返回空”与“返回了但被前端过滤”。
      this.log.info('inline completion result', {
        model: runtime.model,
        rawLen: text.length,
        rawSnippet: text.slice(0, 80),
        cleanedLen: completion.length,
      })
      return { completion }
    } catch (error) {
      this.log.warn('inline completion generation failed; returning empty', {
        error: AppError.getMessage(error),
      })
      return EmptyResult
    }
  }

  /**
   * 解析本次补全实际使用的 ChatConfig。
   *
   * - 设置页为补全指定了具体服务商：用该服务商的密钥；model 留空则自动挑该服务商下更快的型号。
   * - 默认（chat-config）：沿用主聊天服务商与密钥；补全 model 留空则在主服务商目录里自动挑更快型号，
   *   挑不出更快的就直接用主模型。
   */
  private resolveEffectiveChatConfig(): ChatConfig {
    const chatConfig = this.configService.chatConfig
    const systemConfig = this.configService.systemConfig
    const taskConfig = systemConfig.auxiliaryModels?.editorTabCompletion

    if (!taskConfig || taskConfig.provider === 'chat-config') {
      if (chatConfig.provider === 'velar') return { ...chatConfig, model: 'velar/fast' }
      if (chatConfig.provider === 'airjelly') {
        return { ...chatConfig, model: AirJellyInlineCompletionModel }
      }
    }

    if (taskConfig && taskConfig.provider !== 'chat-config') {
      const providerRuntime =
        findProviderRuntimeConfig(systemConfig.providerRuntimeConfigs, taskConfig.provider) ??
        getDefaultProviderRuntimeConfig(taskConfig.provider)
      const configuredModel = taskConfig.model?.trim()
      const model =
        configuredModel ||
        pickFastInlineCompletionModel(taskConfig.provider, providerRuntime.defaultModel) ||
        providerRuntime.defaultModel
      return {
        ...chatConfig,
        provider: taskConfig.provider,
        model:
          taskConfig.provider === 'velar'
            ? 'velar/fast'
            : taskConfig.provider === 'airjelly'
              ? AirJellyInlineCompletionModel
              : getResolvedProviderModel(taskConfig.provider, model || undefined),
        apiKey: providerRuntime.apiKey,
        baseURL: providerRuntime.baseURL,
      }
    }

    const configuredModel = taskConfig?.model?.trim()
    if (configuredModel) return { ...chatConfig, model: configuredModel }

    const fasterModel = pickFastInlineCompletionModel(chatConfig.provider, chatConfig.model)
    return fasterModel ? { ...chatConfig, model: fasterModel } : chatConfig
  }

  /** 构造 FIM 风格提示词：语言/文件名提示 + 前后文，光标处插入标记。 */
  private buildPrompt(request: WorkbenchInlineCompletionRequest): string {
    const prefix = request.prefix.slice(-PrefixMaxChars)
    const suffix = request.suffix.slice(0, SuffixMaxChars)
    const fileName = this.baseName(request.path)

    return [
      `Language: ${request.language || 'plaintext'}`,
      fileName ? `File: ${fileName}` : '',
      '',
      'Complete the code at the cursor marker. Return only the text to insert.',
      '',
      `${prefix}${CursorMarker}${suffix}`,
    ]
      .filter((line) => line !== '')
      .join('\n')
  }

  private baseName(path: LooseOptional<string>): string {
    if (!path) return ''

    const segments = path.split(/[\\/]/)
    return segments[segments.length - 1] ?? ''
  }

  /**
   * 清洗模型输出。
   *
   * 去掉整体包裹的 markdown 代码围栏和残留的光标标记，并去除结尾空白；
   * 只有空白内容时返回空串（表示无建议）。
   */
  private cleanCompletion(rawText: string): string {
    let text = rawText.replace(CursorMarker, '')

    const fenceMatch = text.match(/^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/)
    if (fenceMatch) text = fenceMatch[1] ?? ''

    // 去掉尾部空白（含换行）；ghost text 结尾挂空行没有意义。
    text = text.replace(/\s+$/, '')

    if (text.trim().isBlank) return ''

    return text
  }
}

export { InlineCompletionGenerator }
