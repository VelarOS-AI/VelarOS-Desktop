import { streamText } from 'ai'
import { MemoryKinds } from '@shared/constants/storage'
import { AppError } from '@shared/error'
import {
  type MemoryCreateFromChatQaInput,
  type MemoryCreateFromChatQaResult,
  type MemoryDeleteAfterCheckpointInput,
  type MemoryDeleteAfterCheckpointResult,
  type MemoryDiagnostics,
  type MemoryListOptions,
  type MemoryOptimizeResult,
  type MemoryRecord,
  type MemoryReindexOptions,
  type MemoryReindexResult,
  type MemorySearchOptions,
  type MemorySearchResult,
  type MemoryUpsertInput,
} from '@shared/types'
import { AgentModelResolver } from '../../agent/AgentModelResolver'
import type { ConfigService } from '../config/ConfigService'
import { databaseManager } from '../../storage/core/Database'
import type { MemoryDomainService } from '../../domain/memory'
import type { MemoryVectorStore } from '../../storage/memory/MemoryVectorStore'
import { MemoryCurationService } from './MemoryCurationService'

const log = Log.tag('MemoryService')
const ChatQaSummaryMaxQuestionChars = 8_000
const ChatQaSummaryMaxAnswerChars = 20_000
const ChatQaSummaryMaxGeneratedChars = 6_000
const AiSdkMaxRetries = 0

interface ChatQaMemoryDraft {
  shouldRemember: boolean
  skipReason?: string
  title: string
  summary: string
  content: string
  tags: string[]
}

/**
 * 记忆应用服务。
 *
 * 对外提供记忆 CRUD/搜索/维护，以及“从聊天问答生成长期记忆”的应用层能力。
 * 真实读写和索引逻辑下沉到 MemoryDomainService。
 */
class MemoryService {
  private readonly modelResolver = new AgentModelResolver()
  private readonly memoryCurationService: MemoryCurationService

  constructor(
    private readonly memoryDomainService: MemoryDomainService,
    private readonly memoryVectorStore: MemoryVectorStore,
    private readonly configService: ConfigService
  ) {
    this.memoryCurationService = new MemoryCurationService(memoryDomainService, configService)
  }

  /**
   * 预热记忆系统。
   *
   * 会初始化 SQLite、打开向量库，并执行启动维护；维护失败只记录日志，不阻塞应用启动。
   */
  async warmup(): Promise<void> {
    databaseManager.getInstance()
    await this.memoryVectorStore.warmup()

    try {
      const result = await this.memoryDomainService.runStartupMaintenance()
      if (result.archivedSessionMemories > 0 || result.failedArchives > 0) {
        log.info('memory startup maintenance completed', result)
      }
    } catch (error) {
      log.warn('memory startup maintenance failed', {
        error: AppError.getMessage(error),
      })
    }
  }

  /** 关闭向量库和 SQLite。 */
  close(): void {
    this.memoryVectorStore.close()
    databaseManager.close()
  }

  /** 新建或更新记忆。 */
  async upsertMemory(input: MemoryUpsertInput): Promise<MemoryRecord> {
    const result = await this.memoryCurationService.upsertCuratedMemory(input, {
      curationSource: 'manual-or-ipc',
    })
    return result.primary
  }

  /**
   * 从一次聊天问答生成长期记忆。
   *
   * 优先用模型提炼 JSON 草稿；生成失败时使用 fallback 摘要，保证用户操作仍能成功。
   */
  async createMemoryFromChatQa(
    input: MemoryCreateFromChatQaInput
  ): Promise<MemoryCreateFromChatQaResult> {
    const question = input.question.trim()
    const answer = input.answer.trim()

    if (!question) {
      throw new AppError('VALIDATION', '问题内容不能为空，无法生成问答记忆。')
    }

    if (!answer) {
      throw new AppError('VALIDATION', '回答内容不能为空，无法生成问答记忆。')
    }

    const trigger = input.trigger ?? 'manual'
    const allowSkip = trigger === 'model'
    const draft = await this.generateChatQaMemoryDraft(question, answer, { allowSkip })
    if (!draft.shouldRemember) {
      return {
        skipped: true,
        skipReason: draft.skipReason ?? '这轮对话没有稳定可复用的记忆。',
      }
    }

    // 问答提炼属于「会话/过程层」捕获，不应直接写入 knowledge。
    // 知识沉淀走工作区文档 + 知识库索引；记忆层可再由用户或策略上移到 project/user。
    const result = await this.memoryCurationService.upsertCuratedMemory(
      {
        kind: MemoryKinds.SESSION,
        title: draft.title,
        summary: draft.summary,
        content: draft.content,
        source: `chat:${input.sessionId.trim() || 'unknown'}`,
        tags: this.normalizeTags(['chat', 'qa', 'chat-qa-summary', ...draft.tags]),
        metadata: {
          sourceKind: 'chat-qa-summary',
          sessionId: input.sessionId,
          userMessageId: input.userMessageId,
          assistantMessageId: input.assistantMessageId,
          trigger,
          questionPreview: this.truncateText(question, 360),
          answerPreview: this.truncateText(answer, 360),
          generatedAt: Date.now(),
        },
      },
      {
        allowSplit: false,
        curationSource: 'chat-qa-summary',
        useModelCuration: false,
      }
    )

    return { memory: result.primary }
  }

  /** 读取记忆。 */
  async getMemory(id: string): Promise<MemoryRecord> {
    return this.memoryDomainService.getMemory(id)
  }

  /** 列出记忆。 */
  async listMemories(options: MemoryListOptions = {}): Promise<MemoryRecord[]> {
    return this.memoryDomainService.listMemories(options)
  }

  /** 搜索记忆。 */
  async searchMemories(
    query: string,
    options: MemorySearchOptions = {}
  ): Promise<MemorySearchResult[]> {
    return this.memoryDomainService.searchMemories(query, options)
  }

  /** 设置归档状态。 */
  async setMemoryArchived(id: string, archived: boolean): Promise<MemoryRecord> {
    return this.memoryDomainService.setMemoryArchived(id, archived)
  }

  /** 删除记忆。 */
  async deleteMemory(id: string): Promise<void> {
    return this.memoryDomainService.deleteMemory(id)
  }

  /** 删除某个 checkpoint 后产生的会话记忆。 */
  async deleteMemoriesAfterCheckpoint(
    input: MemoryDeleteAfterCheckpointInput
  ): Promise<MemoryDeleteAfterCheckpointResult> {
    return this.memoryDomainService.deleteMemoriesAfterCheckpoint(input)
  }

  /** 获取诊断信息。 */
  async getDiagnostics(): Promise<MemoryDiagnostics> {
    return this.memoryDomainService.getDiagnostics()
  }

  /** 重建记忆索引。 */
  async reindexMemories(options: MemoryReindexOptions = {}): Promise<MemoryReindexResult> {
    return this.memoryDomainService.reindexMemories(options)
  }

  /** 优化向量库。 */
  async optimizeVectorStore(): Promise<MemoryOptimizeResult> {
    return this.memoryDomainService.optimizeVectorStore()
  }

  /** 使用模型生成聊天问答记忆草稿，失败时回退本地摘要。 */
  private async generateChatQaMemoryDraft(
    question: string,
    answer: string,
    options: { allowSkip: boolean }
  ): Promise<ChatQaMemoryDraft> {
    try {
      const chatConfig = this.configService.chatConfig
      const systemConfig = this.configService.systemConfig
      const runtime = await this.modelResolver.resolve(chatConfig, systemConfig)

      const text = await this.generateChatQaMemoryDraftText({
        model: runtime.provider(runtime.model, runtime.modelRequestOptions),
        prompt: this.buildChatQaSummaryPrompt(question, answer, options.allowSkip),
      })

      return this.parseChatQaMemoryDraft(text, question, answer, options.allowSkip)
    } catch (error) {
      log.warn('failed to generate chat QA memory draft; using fallback', {
        error: AppError.getMessage(error),
      })
      if (options.allowSkip) {
        return this.buildSkippedChatQaMemoryDraft('自动记忆判断失败，已跳过本轮写入。')
      }
      return this.buildFallbackChatQaMemoryDraft(question, answer)
    }
  }

  /** 调用模型流式生成 JSON 草稿。 */
  private async generateChatQaMemoryDraftText(args: {
    model: Parameters<typeof streamText>[0]['model']
    prompt: string
  }): Promise<string> {
    const stream = streamText({
      model: args.model,
      system: [
        '你是一个记忆整理助手，负责把一次用户问题和模型回答提炼成可长期复用的记忆。',
        '只保留将来有用的事实、偏好、决策、步骤、命令、约束或结论；不要记录寒暄和一次性过程噪声。',
        '使用原问答的主要语言输出。返回严格 JSON，不要输出 Markdown 代码块或额外解释。',
      ].join('\n'),
      messages: [
        {
          role: 'user',
          content: args.prompt,
        },
      ],
      maxRetries: AiSdkMaxRetries,
      onError: () => undefined,
    })

    let text = ''
    for await (const chunk of stream.textStream) {
      text += chunk
      if (text.length > ChatQaSummaryMaxGeneratedChars) {
        break
      }
    }

    return text
  }

  /** 构造问答记忆提炼提示词。 */
  private buildChatQaSummaryPrompt(question: string, answer: string, allowSkip: boolean): string {
    return [
      allowSkip
        ? '请先判断下面这一次问答是否值得写入长期记忆；只有稳定、可复用的信息才写入。'
        : '请为下面这一次问答生成一条记忆。',
      '',
      'JSON 字段要求：',
      allowSkip
        ? '- shouldRemember：boolean；只有包含稳定偏好、项目决策、可复用步骤、长期约束、纠错结论或明确知识时才为 true。寒暄、一次性状态、临时排查过程、低价值重复内容必须为 false。'
        : '- shouldRemember：固定为 true。',
      '- skipReason：shouldRemember 为 false 时用一句话说明原因。',
      '- title：不超过 40 个汉字或 80 个英文字符，说明这条记忆的主题。',
      '- summary：一句话摘要，不超过 120 字符。',
      '- content：2-5 条要点或一小段结构化摘要，能直接帮助以后复用，不要复制整段原回答。',
      '- tags：2-5 个短标签，使用小写短横线或简短中文。',
      '',
      '返回格式：{"shouldRemember":true,"skipReason":"","title":"...","summary":"...","content":"...","tags":["..."]}',
      '',
      '用户问题：',
      this.truncateText(question, ChatQaSummaryMaxQuestionChars),
      '',
      '模型回答：',
      this.truncateText(answer, ChatQaSummaryMaxAnswerChars),
    ].join('\n')
  }

  /** 解析模型返回的 JSON 草稿，并用 fallback 补齐缺失字段。 */
  private parseChatQaMemoryDraft(
    rawText: string,
    question: string,
    answer: string,
    allowSkip: boolean
  ): ChatQaMemoryDraft {
    const jsonText = this.extractJsonObjectText(rawText)
    const parsed = JSON.parse(jsonText) as Record<string, unknown>
    if (allowSkip && parsed.shouldRemember === false) {
      return this.buildSkippedChatQaMemoryDraft(
        this.normalizeGeneratedText(
          parsed.skipReason,
          '这轮对话没有稳定可复用的记忆。',
          180
        )
      )
    }

    const fallback = this.buildFallbackChatQaMemoryDraft(question, answer)
    const title = this.normalizeGeneratedText(parsed.title, fallback.title, 80)
    const summary = this.normalizeGeneratedText(parsed.summary, fallback.summary, 180)
    const content = this.normalizeGeneratedText(parsed.content, fallback.content, 1_600)
    const tags = Array.isArray(parsed.tags)
      ? parsed.tags
          .filter((tag): tag is string => typeof tag === 'string')
          .map((tag) => this.normalizeTag(tag))
          .filter((tag) => !!tag)
          .slice(0, 5)
      : fallback.tags

    return {
      shouldRemember: true,
      title,
      summary,
      content,
      tags: tags.length ? tags : fallback.tags,
    }
  }

  /** 从模型输出中截取 JSON object。 */
  private extractJsonObjectText(rawText: string): string {
    const text = rawText.trim()
    const firstBrace = text.indexOf('{')
    const lastBrace = text.lastIndexOf('}')

    if (firstBrace < 0 || lastBrace <= firstBrace) {
      throw new AppError('VALIDATION', '模型没有返回可解析的问答记忆 JSON。')
    }

    return text.slice(firstBrace, lastBrace + 1)
  }

  /** 本地 fallback 问答记忆草稿。 */
  private buildFallbackChatQaMemoryDraft(question: string, answer: string): ChatQaMemoryDraft {
    const questionPreview = this.truncateText(this.firstTextLine(question), 72)
    const answerSummary = this.summarizeText(answer, 180)

    return {
      shouldRemember: true,
      title: `问答：${questionPreview || '对话摘要'}`,
      summary: answerSummary,
      content: [`问题：${this.truncateText(question, 360)}`, `回答摘要：${answerSummary}`].join(
        '\n'
      ),
      tags: ['chat-qa'],
    }
  }

  /** 自动记忆判定为跳过时的草稿。 */
  private buildSkippedChatQaMemoryDraft(skipReason: string): ChatQaMemoryDraft {
    return {
      shouldRemember: false,
      skipReason: skipReason.trim() || '这轮对话没有稳定可复用的记忆。',
      title: '',
      summary: '',
      content: '',
      tags: [],
    }
  }

  /** 清洗模型生成文本字段。 */
  private normalizeGeneratedText(value: unknown, fallback: string, maxLength: number): string {
    const text = typeof value === 'string' ? value.trim() : ''
    return this.truncateText(text || fallback, maxLength)
  }

  /** 取回答首句或前一段作为 fallback 摘要。 */
  private summarizeText(value: string, maxLength: number): string {
    const normalized = value.replace(/\s+/g, ' ').trim()
    if (!normalized) {
      return '这次问答没有可提取的回答摘要。'
    }

    const sentenceEnd = normalized.search(/[。！？.!?](\s|$)/)
    const sentence =
      sentenceEnd >= 0 ? normalized.slice(0, sentenceEnd + 1) : normalized.slice(0, maxLength)

    return this.truncateText(sentence, maxLength)
  }

  /** 获取第一行非空文本。 */
  private firstTextLine(value: string): string {
    return (
      value
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => !!line) ?? ''
    )
  }

  /** 标签清洗去重。 */
  private normalizeTags(tags: string[]): string[] {
    const normalized: string[] = []
    const seen = new Set<string>()

    tags.forEach((tag) => {
      const nextTag = this.normalizeTag(tag)
      if (!nextTag || seen.has(nextTag)) {
        return
      }

      seen.add(nextTag)
      normalized.push(nextTag)
    })

    return normalized
  }

  /** 单个标签归一化。 */
  private normalizeTag(tag: string): string {
    return tag
      .trim()
      .replace(/\s+/g, '-')
      .replace(/[，,]+/g, '')
      .slice(0, 40)
  }

  /** 截断文本，超长时用省略号结尾。 */
  private truncateText(value: string, maxLength: number): string {
    if (value.length <= maxLength) {
      return value
    }

    return `${value.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`
  }
}
export { MemoryService }
