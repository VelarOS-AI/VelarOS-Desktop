import type { z } from 'zod'
import type { ToolContext, ToolPermission } from './ToolContextTypes'

export type * from './ToolContextTypes'

// ─── 工具定义 ─────────────────────────────────────────────────────────────────

export interface VelaTool<TInput extends Record<string, unknown> = Record<string, unknown>> {
  description: string
  schema: z.ZodType<TInput>
  permissions: ToolPermission[]
  /**
   * 运行时可见性声明 — 用于按当前上下文动态隐藏工具。
   * 返回 false 时，工具不会出现在模型可用工具列表中。
   */
  isAvailable?: (ctx: ToolContext) => boolean
  /**
   * 并发安全声明 — 决定工具是否可以与其他工具并行执行
   * 纯读取/无副作用的工具应返回 true（list_tools、open_url 等）
   * 有副作用的工具返回 false（写文件、执行命令、控制输入等）
   */
  isConcurrencySafe?: (input: TInput) => boolean
  execute: (input: TInput, ctx: ToolContext) => Promise<unknown>
}

// ─── Loop 内部 Turn 状态（对应 Claude Code query.ts State） ───────────────────

export interface TurnState {
  /** 当前是第几轮（从 1 开始） */
  turn: number
  /** 本轮是否产生了 tool call（决定是否继续循环） */
  hasToolUse: boolean
  /** 累积的 text delta */
  accumulatedText: string
  /** 本轮是否已经向上游暴露过可见输出，避免重试导致重复内容或副作用 */
  hasVisibleOutput: boolean
}
