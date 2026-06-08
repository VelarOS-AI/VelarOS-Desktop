import type { LanguageModel, ModelMessage } from 'ai'

import { isHiddenToolSpaceToolName } from '@velaros/core/constants/residentTools'
import { ModelRequestService } from '@velaros/model-runtime'

import type {
  ToolAllocatorAdvisorInput,
  ToolAllocatorAdvisorResult,
} from './SessionToolAllocator'

interface ModelToolAllocatorRuntime {
  model: LanguageModel
  abortSignal?: AbortSignal
}

interface ModelToolAllocatorGenerateTextInput {
  model: LanguageModel
  system: string
  messages: ModelMessage[]
  abortSignal?: AbortSignal
  maxOutputTokens?: number
}

type ModelToolAllocatorGenerateText = (
  input: ModelToolAllocatorGenerateTextInput
) => Promise<{ text: string }>

interface ModelToolAllocatorAdvisorOptions {
  generateText?: ModelToolAllocatorGenerateText
  modelRequestService?: ModelRequestService
  maxOutputTokens?: number
  maxHistoryTurns?: number
}

const ModelToolAllocatorAdvisorSystemPrompt = [
  '你是会话工具分配器，独立于主工作模型。',
  '你的职责是根据最新用户意图、主模型显式工具申请、当前允许范围和轻量工具目录，建议本轮应发放的工具分类或具体工具名。',
  '只根据 catalog 中真实存在的分类和工具作答，不要臆造工具。',
  'catalog 只包含工具名、分类和使用场景；不要要求或推断具体参数 schema。',
  '不要要求主模型连续重复申请同一个未满足能力；如果缺实现或缺前置条件，简短写入 message。',
  '只输出 JSON，不要输出 Markdown 代码块。',
  'JSON 结构：{"grantedCategoryIds":["web"],"grantedToolNames":["web_search"],"message":"简短原因"}。',
  '没有额外工具需要发放时，两个数组都返回空数组。',
].join('\n')

const DefaultModelToolAllocatorAdvisorMaxHistoryTurns = 4

function extractJsonObjectText(text: string): string {
  const trimmed = text.trim()
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  const candidate = fenceMatch?.[1]?.trim() ?? trimmed
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start >= 0 && end > start) return candidate.slice(start, end + 1)

  return candidate
}

function readStringArray(value: unknown): string[] {
  if (!isArray(value)) return []
  return value.filter((item): item is string => isString(item) && !item.trim().isBlank)
}

function parseAdvisorResult(text: string): ToolAllocatorAdvisorResult {
  try {
    const parsed = JSON.parse(extractJsonObjectText(text)) as unknown
    if (isObject(parsed)) {
      const record = parsed as Record<string, unknown>
      const grantedCategoryIds = readStringArray(
        record.grantedCategoryIds
      ) as ToolAllocatorAdvisorResult['grantedCategoryIds']
      return {
        grantedCategoryIds,
        grantedToolNames: readStringArray(record.grantedToolNames),
        message: isString(record.message) ? record.message.trim() : undefined,
      }
    }
  } catch {
    // arch-guard:silent-catch-ok 模型可能没有严格输出 JSON；返回空建议并让 deterministic allocator 兜底。
  }

  return {
    grantedCategoryIds: [],
    grantedToolNames: [],
    message: '工具分配器模型未返回有效 JSON，已退回确定性策略。',
  }
}

function buildLightweightAdvisorInput(input: ToolAllocatorAdvisorInput): ToolAllocatorAdvisorInput {
  return {
    ...input,
    catalog: {
      categories: input.catalog.categories.map((category) => ({
        id: category.id,
        toolNames: category.toolNames.filter(
          (toolName) => !isHiddenToolSpaceToolName(toolName)
        ),
      })),
      tools: input.catalog.tools
        .filter((tool) => !isHiddenToolSpaceToolName(tool.name))
        .map((tool) => {
          const record = tool as typeof tool & { description?: string; inputSchema?: unknown }
          return {
            name: tool.name,
            categoryId: tool.categoryId,
            usage: tool.usage || record.description || tool.name,
          }
        }),
    },
  }
}

function buildAdvisorUserPrompt(input: ToolAllocatorAdvisorInput): string {
  return [
    '本轮工具分配输入 JSON 如下。',
    'catalog 是轻量工具目录，只包含分类、工具名和使用场景；参数 schema 由真实工具暴露路径在下一轮提供。',
    JSON.stringify(buildLightweightAdvisorInput(input)),
  ].join('\n')
}

function buildAdvisorHistoryUserMessage(input: ToolAllocatorAdvisorInput): ModelMessage {
  return {
    role: 'user',
    content: `turn=${input.turn}; latestUserText=${input.latestUserText}`,
  }
}

class ModelToolAllocatorAdvisor {
  private runtime: Nullable<ModelToolAllocatorRuntime> = null
  private readonly history: ModelMessage[] = []
  private readonly generateText: ModelToolAllocatorGenerateText
  private readonly modelRequestService: ModelRequestService
  private readonly maxOutputTokens: number
  private readonly maxHistoryMessages: number

  constructor(options: ModelToolAllocatorAdvisorOptions = {}) {
    this.modelRequestService = options.modelRequestService ?? new ModelRequestService()
    this.generateText =
      options.generateText ??
      (async (input) => ({
        text: await this.modelRequestService.requestToolAllocatorAdvice({
          ...input,
        }),
      }))
    this.maxOutputTokens = options.maxOutputTokens ?? 512
    this.maxHistoryMessages = Math.max(
      0,
      Math.floor(options.maxHistoryTurns ?? DefaultModelToolAllocatorAdvisorMaxHistoryTurns)
    ) * 2
  }

  public configure(runtime: ModelToolAllocatorRuntime): void {
    this.runtime = runtime
  }

  public async advise(input: ToolAllocatorAdvisorInput): Promise<ToolAllocatorAdvisorResult> {
    if (!this.runtime) return {
        grantedCategoryIds: [],
        grantedToolNames: [],
        message: '工具分配器模型尚未配置，已退回确定性策略。',
      }

    const result = await this.generateText({
      model: this.runtime.model,
      system: ModelToolAllocatorAdvisorSystemPrompt,
      messages: [
        ...this.history,
        {
          role: 'user',
          content: buildAdvisorUserPrompt(input),
        },
      ],
      abortSignal: this.runtime.abortSignal,
      maxOutputTokens: this.maxOutputTokens,
    })
    const parsed = parseAdvisorResult(result.text)
    this.history.push(buildAdvisorHistoryUserMessage(input), {
      role: 'assistant',
      content: result.text,
    })
    this.trimHistory()
    return parsed
  }

  private trimHistory(): void {
    if (this.maxHistoryMessages <= 0) {
      this.history.splice(0, this.history.length)
      return
    }

    if (this.history.length > this.maxHistoryMessages) {
      this.history.splice(0, this.history.length - this.maxHistoryMessages)
    }
  }
}

export {
  buildAdvisorUserPrompt,
  buildLightweightAdvisorInput,
  ModelToolAllocatorAdvisor,
  ModelToolAllocatorAdvisorSystemPrompt,
  parseAdvisorResult,
}
export type {
  ModelToolAllocatorAdvisorOptions,
  ModelToolAllocatorGenerateText,
  ModelToolAllocatorGenerateTextInput,
  ModelToolAllocatorRuntime,
}
