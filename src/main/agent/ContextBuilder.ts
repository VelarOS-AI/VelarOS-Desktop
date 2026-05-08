import type { ChatConfig } from '@shared/types'
import type { AgentConfig } from '../tools/ToolTypes'
import {
  type PromptRegistry,
  type PromptRenderContext,
  type PromptSegmentDefinition,
  type PromptSegmentProvider,
} from './prompts'
import {
  contextBuilderHelper,
  type BuiltContext,
  type ContextSegment,
} from './utils/ContextBuilderHelper'

/**
 * ContextBuilder — Context Engineering 核心
 *
 * 设计来源：Claude Code "CacheSafeParams / 分段上下文" 模式
 *
 * 核心思路：system prompt 不是一段固定字符串，而是由多个"段"动态组装而成。
 * 每个段有不同的稳定性特征：
 *   - stable 段：很少变动（identity、capabilities）→ 适合 prompt cache
 *   - dynamic 段：每次都不同（当前时间、活跃窗口、用户偏好）→ 放在末尾
 *
 * 这样即使 dynamic 段每次变化，cache 仍然能命中 stable 段，
 * 节省 token 费用，同时让 agent 始终感知最新的环境状态。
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
  addSegment(segment: ContextSegment): this {
    this.registry.register(contextBuilderHelper.fromContextSegment(segment))
    return this
  }

  /** 注册结构化 prompt 段定义。 */
  registerPromptSegment(segment: PromptSegmentDefinition): this {
    this.registry.register(segment)
    return this
  }

  /** 注册一个 prompt provider，它可以一次提供多个段。 */
  registerPromptProvider(provider: PromptSegmentProvider): this {
    this.registry.registerProvider(provider)
    return this
  }

  /**
   * 注入动态环境信息（每次调用前更新）
   * 例如：活跃窗口标题、用户偏好、最近截图描述
   */
  addDynamicSegment(name: string, content: string): this {
    return this.addSegment({ name, stability: 'dynamic', build: () => content })
  }

  withSegment(
    name: string,
    stability: ContextSegment['stability'],
    content: string
  ): ContextBuilder {
    // with* 方法返回 clone，避免上游共享 builder 被子任务污染。
    const clone = this.clone()
    clone.addSegment({ name, stability, build: () => content })
    return clone
  }

  /** 返回追加 dynamic 段后的 builder clone。 */
  withDynamicSegment(name: string, content: string): ContextBuilder {
    return this.withSegment(name, 'dynamic', content)
  }

  /** 根据 AgentConfig 覆盖 identity 段（子 Agent 场景使用） */
  withIdentity(identity: string): ContextBuilder {
    return new ContextBuilder(this.registry.clone(), identity)
  }

  /** 禁用某个 prompt segment，通常由系统配置的 segmentOverrides 驱动。 */
  withoutPromptSegment(id: string, reason: string): ContextBuilder {
    const clone = this.clone()
    clone.registry.suppress(id, reason)
    return clone
  }

  /** 组装最终 system prompt，并返回段 trace，供调试面板展示。 */
  build(
    config?: Pick<ChatConfig, 'systemPromptAppend'>,
    context: Omit<PromptRenderContext, 'chatConfig' | 'identity'> = {}
  ): BuiltContext {
    // compose 会应用 provider、facts、overrides 和 stable/dynamic 排序。
    const composition = this.registry.compose({
      ...context,
      chatConfig: config,
      identity: this.identity,
    })
    const stableText = composition.stableParts.map((part) => part.text).join('\n\n')
    const dynamicText = composition.dynamicParts.map((part) => part.text).join('\n\n')
    // stable 段放前面，dynamic 段用 --- 隔开，方便 prompt cache 命中稳定前缀。
    const basePrompt = dynamicText ? `${stableText}\n\n---\n${dynamicText}` : stableText

    return {
      systemPrompt: basePrompt,
      stableCutoff: stableText.length,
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

export { ContextBuilder }
export type { AgentConfig }
export type { BuiltContext }
