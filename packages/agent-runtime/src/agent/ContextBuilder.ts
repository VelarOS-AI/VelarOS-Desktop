import type { ChatConfig } from '@velaros/core/types'

import {
  createBuiltInPromptRegistry,
  type PromptBudgetOptions,
  type PromptContribution,
  type PromptRegistry,
  type PromptRenderContext,
  type PromptSegmentDefinition,
  type PromptSegmentProvider,
} from '../prompts'

export interface ContextSegment {
  /** 段名（用于 debug） */
  name: string
  /** stable: 很少变动，适合 prompt cache；dynamic: 每次可能不同 */
  stability: 'stable' | 'dynamic'
  /** 构建段内容 */
  build: () => Nullable<string>
}

export interface BuiltContext {
  /** 组装好的完整 system prompt */
  systemPrompt: string
  /**
   * stable 段的结束索引（在 systemPrompt 中）
   * 可用于向 LLM SDK 提示 cache 边界（未来接入 Anthropic cache_control 时用）
   */
  stableCutoff: number
  /** 参与本轮装配的 prompt 段，供 debug 和后续可视化使用 */
  segments: Array<{
    id: string
    label?: string
    stability: ContextSegment['stability']
    source: string
    priority: number
    text: string
  }>
  skippedSegments: Array<{
    id: string
    label?: string
    stability: ContextSegment['stability']
    source: string
    priority: number
    reason: string
  }>
  promptBudget: Nullable<{
    profile: string
    maxChars: number
    charsBefore: number
    charsAfter: number
    trimmedSegmentCount: number
  }>
}

class ContextBuilderParts {
  public createDefaultRegistry(): PromptRegistry {
    return createBuiltInPromptRegistry()
  }

  public fromContextSegment(segment: ContextSegment): PromptSegmentDefinition {
    return {
      id: `inline.${segment.name}`,
      label: segment.name,
      stability: segment.stability,
      source: 'inline',
      priority: segment.stability === 'stable' ? 1_000 : 5_000,
      render: () => segment.build(),
    }
  }

  public buildPromptAppend(config?: Pick<ChatConfig, 'systemPromptAppend'>): Nullable<string> {
    return config?.systemPromptAppend?.trim() || null
  }
}

const contextBuilderHelper = new ContextBuilderParts()

function escapeXmlAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function wrapCdata(text: string): string {
  return `<![CDATA[\n${text.replaceAll(']]>', ']]]]><![CDATA[>')}\n]]>`
}

function getPromptPriorityTier(priority: number): 'P0' | 'P1' | 'P2' | 'P3' {
  if (priority < 100) {
    return 'P0'
  }
  if (priority < 1_000) {
    return 'P1'
  }
  if (priority < 3_000) {
    return 'P2'
  }
  return 'P3'
}

type StructuredPromptPart = PromptContribution & {
  mergedIds?: string[]
  priorityEnd?: number
}

type StructuredPromptFormat = 'standard' | 'minimal'

function canMergeStructuredPromptPart(part: PromptContribution): boolean {
  if (part.source === 'user' || part.source === 'inline') {
    return false
  }

  return part.priority >= 1_000
}

function mergeStructuredPromptParts(parts: PromptContribution[]): StructuredPromptPart[] {
  const merged: StructuredPromptPart[] = []

  for (const part of parts) {
    const tier = getPromptPriorityTier(part.priority)
    const previous = merged.at(-1)
    const previousIds = previous?.mergedIds ?? (previous ? [previous.id] : [])
    const previousTextLength = previous?.text.length ?? 0
    const canMergeWithPrevious =
      previous &&
      canMergeStructuredPromptPart(previous) &&
      canMergeStructuredPromptPart(part) &&
      previous.stability === part.stability &&
      previous.source === part.source &&
      getPromptPriorityTier(previous.priority) === tier &&
      previousTextLength + part.text.length <= 12_000

    if (!canMergeWithPrevious) {
      merged.push({ ...part })
      continue
    }

    previous.id =
      previousIds.length === 1
        ? `${previousIds[0]}+${part.id}`
        : `${previousIds[0]}+...+${part.id}`
    previous.label = previous.label ?? part.label
    previous.priorityEnd = Math.max(previous.priorityEnd ?? previous.priority, part.priority)
    previous.mergedIds = [...previousIds, part.id]
    previous.text = [previous.text, part.text].join('\n\n')
  }

  return merged
}

function formatPromptSegment(
  part: StructuredPromptPart,
  format: StructuredPromptFormat
): string {
  if (format === 'minimal') {
    return [`  <seg>`, wrapCdata(part.text), '  </seg>'].join('\n')
  }

  const priorityRange = part.priorityEnd
    ? `${part.priority}-${part.priorityEnd}`
    : String(part.priority)
  const attributes = [
    ['id', part.id],
    ['src', part.source],
    ['st', part.stability],
    ['p', priorityRange],
    ['tier', getPromptPriorityTier(part.priority)],
    part.mergedIds ? ['n', String(part.mergedIds.length)] : null,
  ]
    .filter(isPresent)
    .map(([key, value]) => `${key}="${escapeXmlAttribute(value)}"`)
    .join(' ')

  return [`  <seg ${attributes}>`, wrapCdata(part.text), '  </seg>'].join('\n')
}

function formatPromptLayer(args: {
  name: 'stable' | 'dynamic'
  cacheable: boolean
  parts: PromptContribution[]
  format: StructuredPromptFormat
}): string {
  const parts = mergeStructuredPromptParts(args.parts)

  if (args.format === 'minimal') {
    const tag = args.name === 'stable' ? 's' : 'd'
    return [
      `<${tag}>`,
      ...parts.map((part) => formatPromptSegment(part, args.format)),
      `</${tag}>`,
    ].join('\n')
  }

  return [
    `<layer name="${args.name}" cache="${args.cacheable ? 1 : 0}">`,
    ...parts.map((part) => formatPromptSegment(part, args.format)),
    '</layer>',
  ].join('\n')
}

function buildStructuredSystemPrompt(args: {
  stableParts: PromptContribution[]
  dynamicParts: PromptContribution[]
  format?: StructuredPromptFormat
}): { systemPrompt: string; stableCutoff: number } {
  const format = args.format ?? 'standard'
  const header =
    format === 'minimal'
      ? '<sp>'
      : [
          '<sp v="2">',
          '<rules>sp=system prompt. layer groups stable/cacheable and dynamic/current-turn text. seg=prompt block. src=source; st=stability; p=priority, lower wins; tier=P0..P3; n=merged segment count. P0 wins conflicts.</rules>',
        ].join('\n')
  const stablePrefix = [
    header,
    formatPromptLayer({
      name: 'stable',
      cacheable: true,
      parts: args.stableParts,
      format,
    }),
  ].join('\n')

  if (args.dynamicParts.isEmpty) {
    const systemPrompt = `${stablePrefix}\n</sp>`
    return { systemPrompt, stableCutoff: systemPrompt.length }
  }

  return {
    systemPrompt: [
      stablePrefix,
      formatPromptLayer({
        name: 'dynamic',
        cacheable: false,
        parts: args.dynamicParts,
        format,
      }),
      '</sp>',
    ].join('\n'),
    stableCutoff: stablePrefix.length,
  }
}

function canTrimPromptPart(part: PromptContribution): boolean {
  if (part.source === 'user') {
    return false
  }

  return part.priority >= 1_000
}

function applyPromptBudget(args: {
  stableParts: PromptContribution[]
  dynamicParts: PromptContribution[]
  skipped: BuiltContext['skippedSegments']
  budget?: LooseOptional<PromptBudgetOptions>
  format: StructuredPromptFormat
}): {
  stableParts: PromptContribution[]
  dynamicParts: PromptContribution[]
  skipped: BuiltContext['skippedSegments']
  budgetTrace: BuiltContext['promptBudget']
} {
  if (!args.budget || args.budget.maxChars <= 0) {
    return {
      stableParts: args.stableParts,
      dynamicParts: args.dynamicParts,
      skipped: args.skipped,
      budgetTrace: null,
    }
  }

  const stableParts = [...args.stableParts]
  const dynamicParts = [...args.dynamicParts]
  const skipped = [...args.skipped]
  const initialPrompt = buildStructuredSystemPrompt({
    stableParts,
    dynamicParts,
    format: args.format,
  }).systemPrompt
  const charsBefore = initialPrompt.length
  let trimmedSegmentCount = 0

  while (
    buildStructuredSystemPrompt({
      stableParts,
      dynamicParts,
      format: args.format,
    }).systemPrompt.length >
    args.budget.maxChars
  ) {
    const candidates = [...stableParts, ...dynamicParts]
      .filter(canTrimPromptPart)
      .sort((left, right) => {
        if (left.priority !== right.priority) {
          return right.priority - left.priority
        }

        return right.text.length - left.text.length
      })
    const candidate = candidates[0]
    if (!candidate) {
      break
    }

    const stableIndex = stableParts.findIndex((part) => part.id === candidate.id)
    if (stableIndex >= 0) {
      stableParts.splice(stableIndex, 1)
    } else {
      const dynamicIndex = dynamicParts.findIndex((part) => part.id === candidate.id)
      if (dynamicIndex >= 0) {
        dynamicParts.splice(dynamicIndex, 1)
      }
    }

    trimmedSegmentCount += 1
    skipped.push({
      id: candidate.id,
      label: candidate.label,
      stability: candidate.stability,
      source: candidate.source,
      priority: candidate.priority,
      reason: `trimmed by run profile ${args.budget.profile} (max ${args.budget.maxChars} chars)`,
    })
  }

  const charsAfter = buildStructuredSystemPrompt({
    stableParts,
    dynamicParts,
    format: args.format,
  }).systemPrompt.length

  return {
    stableParts,
    dynamicParts,
    skipped,
    budgetTrace: {
      profile: args.budget.profile,
      maxChars: args.budget.maxChars,
      charsBefore,
      charsAfter,
      trimmedSegmentCount,
    },
  }
}

/**
 * ContextBuilder — Context Engineering 核心。
 *
 * system prompt 由多个稳定性不同的段动态组装：
 * stable 段放前面，dynamic 段放末尾，让 prompt cache 更容易命中稳定前缀。
 */
class ContextBuilder {
  /** prompt 段注册表，负责排序、过滤和 stable/dynamic 分组。 */
  private readonly registry: PromptRegistry
  /** 可覆盖 identity 段，常用于 solo mode 或子 Agent。 */
  private readonly identity?: string

  constructor(
    registry: PromptRegistry = contextBuilderHelper.createDefaultRegistry(),
    identity?: string
  ) {
    this.registry = registry
    this.identity = identity
  }

  /** 注册自定义段（在 dynamic 段之后追加） */
  public addSegment(segment: ContextSegment): this {
    this.registry.register(contextBuilderHelper.fromContextSegment(segment))
    return this
  }

  /** 注册结构化 prompt 段定义。 */
  public registerPromptSegment(segment: PromptSegmentDefinition): this {
    this.registry.register(segment)
    return this
  }

  /** 注册一个 prompt provider，它可以一次提供多个段。 */
  public registerPromptProvider(provider: PromptSegmentProvider): this {
    this.registry.registerProvider(provider)
    return this
  }

  /** 注入动态环境信息（每次调用前更新）。 */
  public addDynamicSegment(name: string, content: string): this {
    return this.addSegment({ name, stability: 'dynamic', build: () => content })
  }

  public withSegment(
    name: string,
    stability: ContextSegment['stability'],
    content: string
  ): ContextBuilder {
    const clone = this.clone()
    clone.addSegment({ name, stability, build: () => content })
    return clone
  }

  /** 返回追加 dynamic 段后的 builder clone。 */
  public withDynamicSegment(name: string, content: string): ContextBuilder {
    return this.withSegment(name, 'dynamic', content)
  }

  /** 覆盖 identity 段（子 Agent 场景使用）。 */
  public withIdentity(identity: string): ContextBuilder {
    return new ContextBuilder(this.registry.clone(), identity)
  }

  /** 禁用某个 prompt segment，通常由系统配置的 segmentOverrides 驱动。 */
  public withoutPromptSegment(id: string, reason: string): ContextBuilder {
    const clone = this.clone()
    clone.registry.suppress(id, reason)
    return clone
  }

  /** 组装最终 system prompt，并返回段 trace，供调试面板展示。 */
  public build(
    config?: Pick<ChatConfig, 'systemPromptAppend'>,
    context: Omit<PromptRenderContext, 'chatConfig' | 'identity'> = {},
    options: { promptBudget?: LooseOptional<PromptBudgetOptions> } = {}
  ): BuiltContext {
    const composition = this.registry.compose({
      ...context,
      chatConfig: config,
      identity: this.identity,
    })
    const format: StructuredPromptFormat =
      options.promptBudget?.profile === 'tiny' ? 'minimal' : 'standard'
    const budgeted = applyPromptBudget({
      stableParts: composition.stableParts,
      dynamicParts: composition.dynamicParts,
      skipped: composition.skipped,
      budget: options.promptBudget,
      format,
    })
    const { systemPrompt, stableCutoff } = buildStructuredSystemPrompt({
      stableParts: budgeted.stableParts,
      dynamicParts: budgeted.dynamicParts,
      format,
    })

    return {
      systemPrompt,
      stableCutoff,
      segments: [...budgeted.stableParts, ...budgeted.dynamicParts].map((part) => ({
        id: part.id,
        label: part.label,
        stability: part.stability,
        source: part.source,
        priority: part.priority,
        text: part.text,
      })),
      skippedSegments: budgeted.skipped.map((part) => ({
        id: part.id,
        label: part.label,
        stability: part.stability,
        source: part.source,
        priority: part.priority,
        reason: part.reason,
      })),
      promptBudget: budgeted.budgetTrace,
    }
  }

  /** 克隆 registry，保证链式构建不会修改原始 builder。 */
  private clone(): ContextBuilder {
    return new ContextBuilder(this.registry.clone(), this.identity)
  }
}

export { ContextBuilder, contextBuilderHelper, ContextBuilderParts }
export { ContextBuilderParts as ContextBuilderHelper }
