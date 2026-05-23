import type { ChatConfig } from '@velaros/core/types'

import {
  createBuiltInPromptRegistry,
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

function formatPromptSegment(part: PromptContribution): string {
  const attributes = [
    ['id', part.id],
    part.label ? ['label', part.label] : null,
    ['source', part.source],
    ['stability', part.stability],
    ['priority', String(part.priority)],
    ['tier', getPromptPriorityTier(part.priority)],
  ]
    .filter(isPresent)
    .map(([key, value]) => `${key}="${escapeXmlAttribute(value)}"`)
    .join(' ')

  return [
    `  <prompt_segment ${attributes}>`,
    wrapCdata(part.text),
    '  </prompt_segment>',
  ].join('\n')
}

function formatPromptLayer(args: {
  name: 'stable' | 'dynamic'
  cacheable: boolean
  parts: PromptContribution[]
}): string {
  return [
    `<prompt_layer name="${args.name}" cacheable="${args.cacheable}" ordering="priority-asc">`,
    ...args.parts.map((part) => formatPromptSegment(part)),
    '</prompt_layer>',
  ].join('\n')
}

function buildStructuredSystemPrompt(args: {
  stableParts: PromptContribution[]
  dynamicParts: PromptContribution[]
}): { systemPrompt: string; stableCutoff: number } {
  const header = [
    '<system_prompt format="structured-xml" version="2">',
    '<assembly_contract>',
    '  <rule>Prompt is assembled from explicit layers and segments. Lower numeric priority means higher precedence inside the same layer.</rule>',
    '  <rule>Segments marked tier="P0" are critical and override lower-priority guidance when instructions conflict.</rule>',
    '  <rule>Stable segments are cacheable baseline policy; dynamic segments describe this turn and current runtime state.</rule>',
    '</assembly_contract>',
  ].join('\n')
  const stablePrefix = [
    header,
    formatPromptLayer({ name: 'stable', cacheable: true, parts: args.stableParts }),
  ].join('\n')

  if (args.dynamicParts.isEmpty) {
    const systemPrompt = `${stablePrefix}\n</system_prompt>`
    return { systemPrompt, stableCutoff: systemPrompt.length }
  }

  return {
    systemPrompt: [
      stablePrefix,
      formatPromptLayer({ name: 'dynamic', cacheable: false, parts: args.dynamicParts }),
      '</system_prompt>',
    ].join('\n'),
    stableCutoff: stablePrefix.length,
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
    context: Omit<PromptRenderContext, 'chatConfig' | 'identity'> = {}
  ): BuiltContext {
    const composition = this.registry.compose({
      ...context,
      chatConfig: config,
      identity: this.identity,
    })
    const { systemPrompt, stableCutoff } = buildStructuredSystemPrompt({
      stableParts: composition.stableParts,
      dynamicParts: composition.dynamicParts,
    })

    return {
      systemPrompt,
      stableCutoff,
      segments: [...composition.stableParts, ...composition.dynamicParts].map((part) => ({
        id: part.id,
        label: part.label,
        stability: part.stability,
        source: part.source,
        priority: part.priority,
        text: part.text,
      })),
      skippedSegments: composition.skipped.map((part) => ({
        id: part.id,
        label: part.label,
        stability: part.stability,
        source: part.source,
        priority: part.priority,
        reason: part.reason,
      })),
    }
  }

  /** 克隆 registry，保证链式构建不会修改原始 builder。 */
  private clone(): ContextBuilder {
    return new ContextBuilder(this.registry.clone(), this.identity)
  }
}

export { ContextBuilder, contextBuilderHelper,ContextBuilderParts }
export { ContextBuilderParts as ContextBuilderHelper }
