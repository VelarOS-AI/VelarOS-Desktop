import type { ChatConfig } from '@shared/types'
import type { AgentConfig } from '../tools/ToolTypes'
import {
  contextBuilderHelper,
  type BuiltContext,
  type ContextSegment,
} from './AgentHelper'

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
  private segments: ContextSegment[] = []

  constructor() {
    this.segments = contextBuilderHelper.createDefaultSegments()
  }

  /** 注册自定义段（在 dynamic 段之后追加） */
  addSegment(segment: ContextSegment): this {
    this.segments.push(segment)
    return this
  }

  /**
   * 注入动态环境信息（每次调用前更新）
   * 例如：活跃窗口标题、用户偏好、最近截图描述
   */
  addDynamicSegment(name: string, content: string): this {
    return this.addSegment({ name, stability: 'dynamic', build: () => content })
  }

  withSegment(name: string, stability: ContextSegment['stability'], content: string): ContextBuilder {
    const clone = this.clone()
    clone.addSegment({ name, stability, build: () => content })
    return clone
  }

  withDynamicSegment(name: string, content: string): ContextBuilder {
    return this.withSegment(name, 'dynamic', content)
  }

  /** 根据 AgentConfig 覆盖 identity 段（子 Agent 场景使用） */
  withIdentity(identity: string): ContextBuilder {
    const clone = this.clone()
    clone.segments = this.segments.map((seg) =>
      seg.name === 'identity'
        ? { ...seg, build: () => identity }
        : seg
    )
    return clone
  }

  build(config?: Pick<ChatConfig, 'systemPromptAppend'>): BuiltContext {
    const stableParts: string[] = []
    const dynamicParts: string[] = []

    for (const seg of this.segments) {
      const text = seg.build()
      if (text === null) continue
      if (seg.stability === 'stable') {
        stableParts.push(text)
      } else {
        dynamicParts.push(text)
      }
    }

    const stableText = stableParts.join('\n\n')
    const dynamicText = dynamicParts.join('\n')
    const basePrompt = dynamicText
      ? `${stableText}\n\n---\n${dynamicText}`
      : stableText
    const promptAppend = contextBuilderHelper.buildPromptAppend(config)
    const systemPrompt = promptAppend
      ? `${basePrompt}\n\n---\n用户附加提示词：\n${promptAppend}`
      : basePrompt

    return {
      systemPrompt,
      stableCutoff: stableText.length,
    }
  }

  private clone(): ContextBuilder {
    const clone = new ContextBuilder()
    clone.segments = [...this.segments]
    return clone
  }
}

export { ContextBuilder }
export type { AgentConfig }
export type { BuiltContext }
