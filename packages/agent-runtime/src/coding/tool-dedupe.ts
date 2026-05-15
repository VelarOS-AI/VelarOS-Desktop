import type { ChatPromptFeatureId, ToolCategoryId } from '@velaros/core/types'

import {
  defaultRuntimePromptFeaturePolicy,
  type RuntimePromptFeaturePolicy,
} from '../tools/prompt-feature-policy'

const IDEMPOTENT_TOOL_CALLS = new Set([
  'enable_tool_categories',
  'disable_tool_categories',
  'update_plan',
])

interface CodingToolCallDeduperOptions {
  getEnabledToolCategories: () => ReadonlySet<ToolCategoryId>
  getEnabledPromptFeatures: () => ReadonlySet<ChatPromptFeatureId>
  getSessionApprovedToolCategories: () => ReadonlySet<ToolCategoryId>
  promptFeaturePolicy?: RuntimePromptFeaturePolicy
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

function buildToolFingerprint(
  toolName: string,
  args: Record<string, unknown>
): string | null {
  if (!IDEMPOTENT_TOOL_CALLS.has(toolName)) {
    return null
  }

  if (toolName === 'enable_tool_categories' || toolName === 'disable_tool_categories') {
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

/**
 * ToolCallDeduper — 拦截幂等工具的“重复刷屏”行为。
 *
 * 背景：模型有时会连续多次发出完全相同的 enable_tool_categories / disable_tool_categories / update_plan，
 * 既浪费 token 又会让用户看到大段重复输出。这里基于规范化后的入参指纹来：
 *  - 命中相同 fingerprint：返回提示文案，由调用方写入工具结果替代真正的执行；
 *  - enable_tool_categories 还会判断本次申请的能力是否其实已经开启（包含 office 的会话级授权），
 *    若已开启则返回 “redundant feature” 文案，引导模型直接调用具体工具。
 *
 * fingerprint 规范化通过 `normalizeToolCallFingerprintValue` 对对象 key 排序，
 * 保证模型用不同 key 顺序生成的参数仍可命中同一指纹。
 */
class ToolCallDeduper {
  private readonly lastIdempotentToolCallFingerprints = new Map<string, string>()
  private readonly promptFeaturePolicy: RuntimePromptFeaturePolicy

  constructor(private readonly options: CodingToolCallDeduperOptions) {
    this.promptFeaturePolicy = options.promptFeaturePolicy ?? defaultRuntimePromptFeaturePolicy
  }

  recordIdempotentToolCall(toolName: string, args: Record<string, unknown>): void {
    const fingerprint = buildToolFingerprint(toolName, args)
    if (!fingerprint) {
      return
    }

    this.lastIdempotentToolCallFingerprints.set(toolName, fingerprint)
  }

  getRepeatedIdempotentToolCallMessage(
    toolName: string,
    args: Record<string, unknown>
  ): string | null {
    const fingerprint = buildToolFingerprint(toolName, args)
    if (!fingerprint || this.lastIdempotentToolCallFingerprints.get(toolName) !== fingerprint) {
      return null
    }

    if (toolName === 'update_plan') {
      return [
        '已拦截重复计划更新：当前计划内容与刚才完全相同。',
        '不要继续重复 update_plan；请直接调用实际执行工具推进任务，或在无法推进时说明阻塞点并询问用户。',
      ].join('\n')
    }

    if (toolName === 'disable_tool_categories') {
      return [
        '已拦截重复的按需能力卸载：相同的分类或插件标记刚才已经处理过。',
        '不要继续重复 disable_tool_categories；若已收回能力，请继续下一步任务。',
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

    const requestedPromptFeatures = this.promptFeaturePolicy.normalize(
      readStringArray(args.promptFeatures) as ChatPromptFeatureId[]
    )
    const requestedCategories = [
      ...new Set([
        ...(readStringArray(args.categories) as ToolCategoryId[]),
        ...this.promptFeaturePolicy.getCategoriesForFeatures(requestedPromptFeatures),
      ]),
    ]
    const requestedCategoryPromptFeatures = requestedPromptFeatures.length
      ? []
      : this.promptFeaturePolicy.getFeaturesForCategories(requestedCategories)
    const requestedFeatures = this.promptFeaturePolicy.normalize([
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
      requestedCategories.includes('office') ||
      requestedFeatures.some((feature) => this.promptFeaturePolicy.isOfficeFeature(feature))
    if (requestsOfficeApproval && !sessionApprovedToolCategories.has('office')) {
      return null
    }

    return [
      '请求的插件或工具分类已经启用，无需重复加载。',
      '请停止申请插件，直接调用已开放的具体工具继续执行；例如 Office Word 任务应调用 create_word_document。',
    ].join('\n')
  }
}

export { buildToolFingerprint,ToolCallDeduper }
export type { CodingToolCallDeduperOptions }
export { ToolCallDeduper as CodingToolCallDeduper }
export { buildToolFingerprint as buildIdempotentToolCallFingerprint }
