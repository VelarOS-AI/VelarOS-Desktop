import type React from 'react'

import type { ToolCallBlock } from '@velaros/core/types'

/**
 * ToolRenderRegistry — 工具渲染注册中心（渲染层）
 *
 * 设计来源：Claude Code "colocated tool render" 模式
 * 每个工具可以注册自己的展示组件，而不是共用一个通用 JSON 转储。
 * 未注册的工具回退到默认的 ToolCallBlock 组件。
 *
 * 使用方式：
 *   // 在 tool-render registration 文件中声明
 *   defineToolRenderRegistration({ toolNames: ['run_command'], component: CommandToolRender })
 *
 *   // 在 MessageBubble 中消费
 *   const Component = ToolRenderRegistry.get(block.toolName)
 *   return <Component block={block} />
 */

export type ToolRenderComponent = React.ComponentType<{
  block: ToolCallBlock
  compact?: boolean
  sessionId?: string
  planUpdateIndex?: number
  formatPathForDisplay?: (path: string) => string
}>

export interface ToolRenderRegistration {
  toolNames: readonly string[]
  component: ToolRenderComponent
}

export function defineToolRenderRegistration(
  registration: ToolRenderRegistration
): ToolRenderRegistration {
  return registration
}

class ToolRenderRegistryClass {
  private readonly registry = new Map<string, ToolRenderComponent>()
  private fallback: Nullable<ToolRenderComponent> = null

  /** 注册工具对应的渲染组件 */
  public register(toolName: string, component: ToolRenderComponent): this {
    this.registry.set(toolName, component)
    return this
  }

  /** 注册一组工具渲染声明，供自动发现的 registration modules 使用。 */
  public registerRegistration(registration: ToolRenderRegistration): this {
    registration.toolNames.forEach((toolName) => {
      this.register(toolName, registration.component)
    })
    return this
  }

  /** 注册未匹配时的默认组件（由 ToolCallBlock 调用） */
  public setFallback(component: ToolRenderComponent): this {
    this.fallback = component
    return this
  }

  /** 获取工具对应的渲染组件，未注册时返回 fallback */
  public get(toolName: string): Nullable<ToolRenderComponent> {
    return this.registry.get(toolName) ?? this.fallback
  }
}

export const ToolRenderRegistry = new ToolRenderRegistryClass()
