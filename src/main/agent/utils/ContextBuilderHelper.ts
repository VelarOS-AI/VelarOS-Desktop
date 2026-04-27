import type { ChatConfig } from '@shared/types'
import {
  createBuiltInPromptRegistry,
  type PromptRegistry,
  type PromptSegmentDefinition,
} from '../prompts'

export interface ContextSegment {
  /** 段名（用于 debug） */
  name: string
  /** stable: 很少变动，适合 prompt cache；dynamic: 每次可能不同 */
  stability: 'stable' | 'dynamic'
  /** 返回 null 则不包含此段 */
  build: () => string | null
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

class ContextBuilderHelper {
  createDefaultRegistry(): PromptRegistry {
    return createBuiltInPromptRegistry()
  }

  fromContextSegment(segment: ContextSegment): PromptSegmentDefinition {
    return {
      id: `inline.${segment.name}`,
      label: segment.name,
      stability: segment.stability,
      source: 'inline',
      priority: segment.stability === 'stable' ? 1_000 : 5_000,
      render: () => segment.build(),
    }
  }

  buildPromptAppend(config?: Pick<ChatConfig, 'systemPromptAppend'>): string | null {
    return config?.systemPromptAppend?.trim() || null
  }
}

const contextBuilderHelper = new ContextBuilderHelper()

export { ContextBuilderHelper, contextBuilderHelper }
