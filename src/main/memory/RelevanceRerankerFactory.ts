import { z } from 'zod'

import { MemoryRelevanceReranker, type MemorySelectFn } from '@velaros/memory'
import {
  AgentModelResolver,
  ModelRequestService,
} from '@velaros/model-runtime'

import type { ConfigService } from '../config/Service'
import { resolveAuxiliaryModelRuntime } from '../model/AuxiliaryModelRuntime'

const MaxSelectedMemories = 8
const SelectModelMaxRetries = 0

const MemorySelectionOutputSchema = z.object({
  selected_ids: z.array(z.string()).optional(),
})

interface MemoryRelevanceRerankerDeps {
  modelResolver?: AgentModelResolver
  modelRequestService?: ModelRequestService
}

/**
 * 构造接入真实模型的记忆相关性重排器。
 *
 * 纯重排逻辑在 `@velaros/memory` 的 {@link MemoryRelevanceReranker}；这里只负责把
 * “按候选清单挑选相关 id”的步骤接到 velar 的模型运行时（{@link ModelRequestService}），
 * 复用 MemoryService 同款的模型解析方式。任何模型错误都会抛出，由 reranker 统一降级。
 */
export function createMemoryRelevanceReranker(
  configService: ConfigService,
  deps: MemoryRelevanceRerankerDeps = {}
): MemoryRelevanceReranker {
  const modelResolver = deps.modelResolver ?? new AgentModelResolver()
  const modelRequestService = deps.modelRequestService ?? new ModelRequestService()

  const select: MemorySelectFn = async ({ query, manifest, candidateIds, recentTools, signal }) => {
    const runtime = await resolveAuxiliaryModelRuntime({
      taskId: 'memoryRelevance',
      chatConfig: configService.chatConfig,
      systemConfig: configService.systemConfig,
      modelResolver,
    })
    const result = await modelRequestService.selectRelevantMemories<{ selected_ids?: string[] }>({
      model: runtime.provider(runtime.model, runtime.modelRequestOptions),
      modelRequestOptions: runtime.modelRequestOptions,
      prompt: buildSelectionPrompt(query, manifest, recentTools),
      schema: MemorySelectionOutputSchema,
      schemaName: 'memory_relevance_selection',
      schemaDescription:
        'Ids of stored memories that are clearly useful for the user query, ordered most relevant first.',
      maxRetries: SelectModelMaxRetries,
      abortSignal: signal,
      mapOutput: (output) => output as { selected_ids?: string[] },
    })

    const validIds = new Set(candidateIds)
    return (result.selected_ids ?? []).filter((id) => validIds.has(id))
  }

  return new MemoryRelevanceReranker(select, { maxSelected: MaxSelectedMemories })
}

function buildSelectionPrompt(
  query: string,
  manifest: string,
  recentTools: readonly string[]
): string {
  const toolsSection = !recentTools.isEmpty
    ? `\n\nRecently used tools: ${recentTools.join(', ')}`
    : ''
  return [
    `Query: ${query}`,
    '',
    'Candidate memories:',
    manifest,
    toolsSection,
    '',
    `Return up to ${MaxSelectedMemories} ids in "selected_ids", most relevant first.`,
  ].join('\n')
}
