import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import type { MemoryUpsertInput } from '@velaros/core/types'
import { TimerScope } from '@velaros/core/utils/TimerScope'
import {
  CurationMaxMemories,
  type MemoryCurationModelOutput,
  MemoryCurationPipeline,
  type MemoryCurationWriteOptions,
  type MemoryCurationWriteResult,
  type MemoryDomain,
} from '@velaros/memory'
import { AgentModelResolver, ModelRequestService } from '@velaros/model-runtime'

import type { ConfigService } from '../config/Service'
import { resolveAuxiliaryModelRuntime } from '../model/AuxiliaryModelRuntime'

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
    private readonly configService: ConfigService,
    private readonly modelRequestService: ModelRequestService = new ModelRequestService()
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
          const runtime = await resolveAuxiliaryModelRuntime({
            taskId: 'memoryCuration',
            chatConfig,
            systemConfig,
            modelResolver: this.modelResolver,
          })
          return this.modelRequestService.curateMemoryDrafts<MemoryCurationModelOutput>({
            model: runtime.provider(runtime.model, runtime.modelRequestOptions),
            modelRequestOptions: runtime.modelRequestOptions,
            prompt,
            schema: CurationMemoryDraftOutputSchema,
            schemaName: 'memory_curation_drafts',
            schemaDescription: 'Structured cleaned long-term memory drafts extracted from raw memory input.',
            maxRetries: AiSdkMaxRetries,
            abortSignal,
            mapOutput: (output) => output as MemoryCurationModelOutput,
          })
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
