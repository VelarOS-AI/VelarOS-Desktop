import * as electron from 'electron'
import { streamText } from 'ai'
import { IpcChannel } from '@shared/constants/ipc'
import { MemoryKinds } from '@shared/constants/storage'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import {
  type MemoryCreateFromChatQaInput,
  type MemoryCreateFromChatQaResult,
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

const log = Log.tag('MemoryService')
const ChatQaSummaryMaxQuestionChars = 8_000
const ChatQaSummaryMaxAnswerChars = 20_000
const ChatQaSummaryMaxGeneratedChars = 6_000
const AiSdkMaxRetries = 0

interface ChatQaMemoryDraft {
  title: string
  summary: string
  content: string
  tags: string[]
}

class MemoryService {
  private registered = false
  private readonly modelResolver = new AgentModelResolver()

  constructor(
    private readonly memoryDomainService: MemoryDomainService,
    private readonly memoryVectorStore: MemoryVectorStore,
    private readonly configService: ConfigService
  ) {}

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

  close(): void {
    this.memoryVectorStore.close()
    databaseManager.close()
  }

  registerHandlers(): void {
    if (this.registered) return

    electron.ipcMain.handle(IpcChannel.Memory_Upsert, (_event, input: MemoryUpsertInput) =>
      Result.wrap(async () => this.upsertMemory(input))
    )
    electron.ipcMain.handle(
      IpcChannel.Memory_CreateFromChatQa,
      (_event, input: MemoryCreateFromChatQaInput) =>
        Result.wrap(async () => this.createMemoryFromChatQa(input))
    )
    electron.ipcMain.handle(IpcChannel.Memory_Get, (_event, id: string) =>
      Result.wrap(async () => this.getMemory(id))
    )
    electron.ipcMain.handle(IpcChannel.Memory_List, (_event, options?: MemoryListOptions) =>
      Result.wrap(async () => this.listMemories(options))
    )
    electron.ipcMain.handle(
      IpcChannel.Memory_Search,
      (_event, query: string, options?: MemorySearchOptions) =>
        Result.wrap(async () => this.searchMemories(query, options))
    )
    electron.ipcMain.handle(
      IpcChannel.Memory_SetArchived,
      (_event, id: string, archived: boolean) =>
        Result.wrap(async () => this.setMemoryArchived(id, archived))
    )
    electron.ipcMain.handle(IpcChannel.Memory_Delete, (_event, id: string) =>
      Result.wrap(async () => this.deleteMemory(id))
    )
    electron.ipcMain.handle(IpcChannel.Memory_GetDiagnostics, () =>
      Result.wrap(async () => this.getDiagnostics())
    )
    electron.ipcMain.handle(IpcChannel.Memory_Reindex, (_event, options?: MemoryReindexOptions) =>
      Result.wrap(async () => this.reindexMemories(options))
    )
    electron.ipcMain.handle(IpcChannel.Memory_Optimize, () =>
      Result.wrap(async () => this.optimizeVectorStore())
    )

    this.registered = true
  }

  async upsertMemory(input: MemoryUpsertInput): Promise<MemoryRecord> {
    return this.memoryDomainService.upsertMemory(input)
  }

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

    const draft = await this.generateChatQaMemoryDraft(question, answer)
    const memory = await this.memoryDomainService.upsertMemory({
      kind: MemoryKinds.KNOWLEDGE,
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
        questionPreview: this.truncateText(question, 360),
        answerPreview: this.truncateText(answer, 360),
        generatedAt: Date.now(),
      },
    })

    return { memory }
  }

  async getMemory(id: string): Promise<MemoryRecord> {
    return this.memoryDomainService.getMemory(id)
  }

  async listMemories(options: MemoryListOptions = {}): Promise<MemoryRecord[]> {
    return this.memoryDomainService.listMemories(options)
  }

  async searchMemories(
    query: string,
    options: MemorySearchOptions = {}
  ): Promise<MemorySearchResult[]> {
    return this.memoryDomainService.searchMemories(query, options)
  }

  async setMemoryArchived(id: string, archived: boolean): Promise<MemoryRecord> {
    return this.memoryDomainService.setMemoryArchived(id, archived)
  }

  async deleteMemory(id: string): Promise<void> {
    return this.memoryDomainService.deleteMemory(id)
  }

  async getDiagnostics(): Promise<MemoryDiagnostics> {
    return this.memoryDomainService.getDiagnostics()
  }

  async reindexMemories(options: MemoryReindexOptions = {}): Promise<MemoryReindexResult> {
    return this.memoryDomainService.reindexMemories(options)
  }

  async optimizeVectorStore(): Promise<MemoryOptimizeResult> {
    return this.memoryDomainService.optimizeVectorStore()
  }

  private async generateChatQaMemoryDraft(
    question: string,
    answer: string
  ): Promise<ChatQaMemoryDraft> {
    try {
      const chatConfig = this.configService.getChatConfig()
      const systemConfig = this.configService.getSystemConfig()
      const runtime = await this.modelResolver.resolve(chatConfig, systemConfig)

      const text = await this.generateChatQaMemoryDraftText({
        model: runtime.provider(runtime.model, runtime.modelRequestOptions),
        prompt: this.buildChatQaSummaryPrompt(question, answer),
      })

      return this.parseChatQaMemoryDraft(text, question, answer)
    } catch (error) {
      log.warn('failed to generate chat QA memory draft; using fallback', {
        error: AppError.getMessage(error),
      })
      return this.buildFallbackChatQaMemoryDraft(question, answer)
    }
  }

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

  private buildChatQaSummaryPrompt(question: string, answer: string): string {
    return [
      '请为下面这一次问答生成一条记忆。',
      '',
      'JSON 字段要求：',
      '- title：不超过 40 个汉字或 80 个英文字符，说明这条记忆的主题。',
      '- summary：一句话摘要，不超过 120 字符。',
      '- content：2-5 条要点或一小段结构化摘要，能直接帮助以后复用，不要复制整段原回答。',
      '- tags：2-5 个短标签，使用小写短横线或简短中文。',
      '',
      '返回格式：{"title":"...","summary":"...","content":"...","tags":["..."]}',
      '',
      '用户问题：',
      this.truncateText(question, ChatQaSummaryMaxQuestionChars),
      '',
      '模型回答：',
      this.truncateText(answer, ChatQaSummaryMaxAnswerChars),
    ].join('\n')
  }

  private parseChatQaMemoryDraft(
    rawText: string,
    question: string,
    answer: string
  ): ChatQaMemoryDraft {
    const jsonText = this.extractJsonObjectText(rawText)
    const parsed = JSON.parse(jsonText) as Record<string, unknown>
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
      title,
      summary,
      content,
      tags: tags.length ? tags : fallback.tags,
    }
  }

  private extractJsonObjectText(rawText: string): string {
    const text = rawText.trim()
    const firstBrace = text.indexOf('{')
    const lastBrace = text.lastIndexOf('}')

    if (firstBrace < 0 || lastBrace <= firstBrace) {
      throw new AppError('VALIDATION', '模型没有返回可解析的问答记忆 JSON。')
    }

    return text.slice(firstBrace, lastBrace + 1)
  }

  private buildFallbackChatQaMemoryDraft(question: string, answer: string): ChatQaMemoryDraft {
    const questionPreview = this.truncateText(this.firstTextLine(question), 72)
    const answerSummary = this.summarizeText(answer, 180)

    return {
      title: `问答：${questionPreview || '对话摘要'}`,
      summary: answerSummary,
      content: [`问题：${this.truncateText(question, 360)}`, `回答摘要：${answerSummary}`].join(
        '\n'
      ),
      tags: ['chat-qa'],
    }
  }

  private normalizeGeneratedText(value: unknown, fallback: string, maxLength: number): string {
    const text = typeof value === 'string' ? value.trim() : ''
    return this.truncateText(text || fallback, maxLength)
  }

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

  private firstTextLine(value: string): string {
    return value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => !!line) ?? ''
  }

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

  private normalizeTag(tag: string): string {
    return tag
      .trim()
      .replace(/\s+/g, '-')
      .replace(/[，,]+/g, '')
      .slice(0, 40)
  }

  private truncateText(value: string, maxLength: number): string {
    if (value.length <= maxLength) {
      return value
    }

    return `${value.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`
  }
}
export { MemoryService }
