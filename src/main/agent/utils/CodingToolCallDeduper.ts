import type { ChatPromptFeatureId, ToolCategoryId } from '@shared/types'
import {
  getPromptFeaturesForToolCategories,
  getToolCategoriesForPromptFeatures,
  isOfficePromptFeature,
  normalizePromptFeatures,
} from '../../tools/utils/PromptFeatureToolAccess'

const IDEMPOTENT_TOOL_CALLS = new Set(['enable_tool_categories', 'update_plan'])

interface CodingToolCallDeduperOptions {
  getEnabledToolCategories: () => ReadonlySet<ToolCategoryId>
  getEnabledPromptFeatures: () => ReadonlySet<ChatPromptFeatureId>
  getSessionApprovedToolCategories: () => ReadonlySet<ToolCategoryId>
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : []
}

function normalizeToolCallFingerprintValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(normalizeToolCallFingerprintValue)
  }

  if (!value || typeof value !== 'object') {
    return value
  }

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nestedValue]) => [key, normalizeToolCallFingerprintValue(nestedValue)])
  )
}

function buildIdempotentToolCallFingerprint(
  toolName: string,
  args: Record<string, unknown>
): string | null {
  if (!IDEMPOTENT_TOOL_CALLS.has(toolName)) {
    return null
  }

  if (toolName === 'enable_tool_categories') {
    return JSON.stringify({
      categories: readStringArray(args.categories).sort(),
      promptFeatures: readStringArray(args.promptFeatures).sort(),
    })
  }

  if (toolName === 'update_plan') {
    return JSON.stringify(normalizeToolCallFingerprintValue(args.plan ?? args))
  }

  return JSON.stringify(normalizeToolCallFingerprintValue(args))
}

class CodingToolCallDeduper {
  private readonly lastIdempotentToolCallFingerprints = new Map<string, string>()

  constructor(private readonly options: CodingToolCallDeduperOptions) {}

  recordIdempotentToolCall(toolName: string, args: Record<string, unknown>): void {
    const fingerprint = buildIdempotentToolCallFingerprint(toolName, args)
    if (!fingerprint) {
      return
    }

    this.lastIdempotentToolCallFingerprints.set(toolName, fingerprint)
  }

  getRepeatedIdempotentToolCallMessage(
    toolName: string,
    args: Record<string, unknown>
  ): string | null {
    const fingerprint = buildIdempotentToolCallFingerprint(toolName, args)
    if (!fingerprint || this.lastIdempotentToolCallFingerprints.get(toolName) !== fingerprint) {
      return null
    }

    if (toolName === 'update_plan') {
      return [
        '已拦截重复计划更新：当前计划内容与刚才完全相同。',
        '不要继续重复 update_plan；请直接调用实际执行工具推进任务，或在无法推进时说明阻塞点并询问用户。',
      ].join('\n')
    }

    return [
      '已拦截重复能力加载：相同的插件或工具分类刚才已经处理过。',
      '不要继续重复 enable_tool_categories；若能力已开放，请直接调用对应具体工具。',
    ].join('\n')
  }

  getRedundantPromptFeatureMessage(
    toolName: string,
    args: Record<string, unknown>
  ): string | null {
    if (toolName !== 'enable_tool_categories') {
      return null
    }

    const requestedPromptFeatures = normalizePromptFeatures(
      readStringArray(args.promptFeatures) as ChatPromptFeatureId[]
    )
    const requestedCategories = [
      ...new Set([
        ...(readStringArray(args.categories) as ToolCategoryId[]),
        ...getToolCategoriesForPromptFeatures(requestedPromptFeatures),
      ]),
    ]
    const requestedCategoryPromptFeatures = requestedPromptFeatures.length
      ? []
      : getPromptFeaturesForToolCategories(requestedCategories)
    const requestedFeatures = normalizePromptFeatures([
      ...requestedPromptFeatures,
      ...requestedCategoryPromptFeatures,
    ])

    if (!requestedCategories.length && !requestedFeatures.length) {
      return null
    }

    const enabledToolCategories = this.options.getEnabledToolCategories()
    const enabledPromptFeatures = this.options.getEnabledPromptFeatures()
    const sessionApprovedToolCategories = this.options.getSessionApprovedToolCategories()
    const hasMissingCategory = requestedCategories.some(
      (categoryId) => !enabledToolCategories.has(categoryId)
    )
    const hasMissingFeature = requestedFeatures.some(
      (feature) => !enabledPromptFeatures.has(feature)
    )

    if (hasMissingCategory || hasMissingFeature) {
      return null
    }

    const requestsOfficeApproval =
      requestedCategories.includes('office') || requestedFeatures.some(isOfficePromptFeature)
    if (requestsOfficeApproval && !sessionApprovedToolCategories.has('office')) {
      return null
    }

    return [
      '请求的插件或工具分类已经启用，无需重复加载。',
      '请停止申请插件，直接调用已开放的具体工具继续执行；例如 Office Word 任务应调用 create_word_document。',
    ].join('\n')
  }
}

export { CodingToolCallDeduper }
