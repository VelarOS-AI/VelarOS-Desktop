import type { ChatConfig } from '@shared/types'
import { BuiltInOrchestratedSystemPrompt } from '@shared/constants/chat'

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
}

class ContextBuilderHelper {
  createDefaultSegments(): ContextSegment[] {
    return [
      {
        name: 'identity',
        stability: 'stable',
        build: () => BuiltInOrchestratedSystemPrompt,
      },
      {
        name: 'datetime',
        stability: 'dynamic',
        build: () => `当前时间：${new Date().toLocaleString()}`,
      },
    ]
  }

  buildPromptAppend(config?: Pick<ChatConfig, 'systemPromptAppend'>): string | null {
    const appendix = config?.systemPromptAppend?.trim()
    return appendix || null
  }
}

const contextBuilderHelper = new ContextBuilderHelper()

export { ContextBuilderHelper, contextBuilderHelper }
