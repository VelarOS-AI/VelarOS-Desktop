import { generateText, Output as AiOutput } from 'ai'
import { z } from 'zod'

import { TimerScope } from '@velaros/core/utils/TimerScope'
import {
  CurationMaxMemories,
  type MemoryCurationModelOutput,
  MemoryCurationPipeline,
  type MemoryCurationWriteOptions,
  type MemoryCurationWriteResult,
  type MemoryDomain,
} from '@velaros/memory-knowledge'
import { AgentModelResolver } from '@velaros/model-runtime'

import { AppError } from '@velaros/core/error'
import type { MemoryUpsertInput } from '@velaros/core/types'

import type { ConfigService } from '../config/Service'

const log = Log.tag('MemoryCurationService')
const AiSdkMaxRetries = 0
const CurationModelTimeoutMs = 12_000

const CurationMemoryDraftOutputSchema = z
  .object({
    memories: z
      .array(
        z
          .object({
            kind: z.string().optional(),
            memoryCategory: z.string().optional(),
            memorySubtype: z.string().optional(),
            title: z.string().optional(),
            summary: z.string().optional(),
            content: z.string().optional(),
            tags: z.array(z.string()).optional(),
            confidence: z.number().optional(),
            sensitivity: z.string().optional(),
            metadataPatch: z.record(z.string(), z.unknown()).optional(),
            evidence: z.unknown().optional(),
            expiresAt: z.unknown().optional(),
            reviewAfter: z.unknown().optional(),
            mergeKey: z.unknown().optional(),
          })
          .passthrough()
      )
      .min(1)
      .max(CurationMaxMemories),
  })
  .passthrough()

/**
 * 桌面侧记忆整理适配器。
 *
 * package 级流水线负责确定性整理、模型 JSON 解析、拆分、合并与写入编排；
 * main 仅注入配置解析后的 AI SDK 模型调用。
 */
class MemoryCurationService {
  private readonly modelResolver = new AgentModelResolver()
  private readonly pipeline: MemoryCurationPipeline

  constructor(
    memoryDomainService: MemoryDomain,
    private readonly configService: ConfigService
  ) {
    this.pipeline = new MemoryCurationPipeline(memoryDomainService, {
      modelAdapter: async ({ prompt }) => this.generateCurationDraftObject(prompt),
    })
  }

  public async upsertCuratedMemory(
    input: MemoryUpsertInput,
    options: MemoryCurationWriteOptions = {}
  ): Promise<MemoryCurationWriteResult> {
    return this.pipeline.upsertCuratedMemory(input, options)
  }

  private async generateCurationDraftObject(prompt: string): Promise<MemoryCurationModelOutput> {
    const timers = new TimerScope({ name: 'MemoryCurationService.curate' })

    try {
      return await timers.withTimeout(
        CurationModelTimeoutMs,
        async (abortSignal) => {
          const chatConfig = this.configService.chatConfig
          const systemConfig = this.configService.systemConfig
          const runtime = await this.modelResolver.resolve(chatConfig, systemConfig)
          const result = await generateText({
            model: runtime.provider(runtime.model, runtime.modelRequestOptions),
            system: [
              '你是生产环境的记忆清洗助手，负责把原始输入整理成边界清晰、可长期复用的记忆记录。',
              '只保留稳定事实、偏好、决策、约束、纠错、项目/任务上下文和未来可复用步骤；删除寒暄、重复、临时过程、猜测、密钥凭据和敏感原文。',
              '同一主题合并压缩成一条；不同主题拆成多条。每条记忆必须有单一主题和清楚边界。',
              '分层：session=本会话/短期过程，task=具体任务，project=项目范围事实与约定，user=跨项目偏好；禁止输出 knowledge 等非列枚举值。',
              '使用原输入的主要语言输出。按结构化 schema 返回对象，不要输出 Markdown 代码块或额外解释。',
            ].join('\n'),
            messages: [
              {
                role: 'user',
                content: prompt,
              },
            ],
            output: AiOutput.object({
              schema: CurationMemoryDraftOutputSchema,
              name: 'memory_curation_drafts',
              description: 'Structured cleaned long-term memory drafts extracted from raw memory input.',
            }),
            maxRetries: AiSdkMaxRetries,
            abortSignal,
          })

          return result.output as MemoryCurationModelOutput
        },
        { timeoutMessage: '记忆清洗模型调用超时。' }
      )
    } catch (error) {
      log.warn('模型清洗记忆失败，使用确定性兜底', {
        error: AppError.getMessage(error),
      })
      throw error
    } finally {
      timers.dispose()
    }
  }
}

export { MemoryCurationService }
export type { MemoryCurationWriteOptions, MemoryCurationWriteResult }
