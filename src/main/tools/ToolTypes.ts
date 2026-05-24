import type { z } from 'zod'

import type { ToolEffectDescriptor } from '@velaros/agent-runtime'
import type {
  ToolCapabilitySchema,
  ToolExposurePolicy,
  ToolSurfaceProfileId,
} from '@velaros/core/types'

import type { ToolContext, ToolPermission } from './ToolContextTypes'

export type * from './ToolContextTypes'

// ─── 工具定义 ─────────────────────────────────────────────────────────────────

export interface VelaToolSurface<
  TSurfaceInput extends Record<string, unknown> = Record<string, unknown>,
  TBaseInput extends Record<string, unknown> = Record<string, unknown>,
> {
  /** 当前 surface 暴露给模型的工具说明。 */
  description: string
  /** 当前 surface 暴露给模型的入参 schema。 */
  schema: z.ZodType<TSurfaceInput>
  /** 把当前 surface 入参转换为工具内部主 schema；不得执行副作用。 */
  normalize?: (input: TSurfaceInput, ctx: ToolContext) => TBaseInput
}

/**
 * 主进程工具定义。
 *
 * VelaTool 是业务工具的统一形状：描述、入参 schema、权限声明、
 * 动态可见性、并发安全性和最终 execute 实现。
 */
export interface VelaTool<TInput extends Record<string, unknown> = Record<string, unknown>> {
  /** 暴露给模型的工具说明，会直接影响模型是否正确调用工具。 */
  description: string
  /** zod 入参 schema，注册到 AI SDK 时会转成 inputSchema。 */
  schema: z.ZodType<TInput>
  /** 可选的分层工具模式；用于给不同模型/用户选择暴露不同复杂度的 schema。 */
  surfaces?: Partial<Record<ToolSurfaceProfileId, VelaToolSurface<any, TInput>>>
  /** 工具需要的权限；未授权时工具不会暴露给模型。 */
  permissions: ToolPermission[]
  /** 显式能力声明；用于 UI 展示、调度器副作用判断和跨线程安全协议。 */
  capabilities?: ToolCapabilitySchema
  /** 运行模式下的暴露优先级；内置工具默认走统一 catalog，外部 provider 可覆盖。 */
  exposure?: ToolExposurePolicy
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
  /**
   * 可选的副作用描述 resolver。
   * 这里只能表达弱提示和调用形态，不得表示“本调用已获准”；
   * 最终阶段准入必须经过 allowToolInPhase。
   */
  resolveToolEffect?: (input: TInput, ctx: ToolContext) => ToolEffectDescriptor
  /** 工具执行函数，所有外部能力都通过 ctx 注入，不直接 new 服务。 */
  execute: (input: TInput, ctx: ToolContext) => Promise<unknown>
}

// ─── Loop 内部 Turn 状态（对应 Claude Code query.ts State） ───────────────────

/** 单轮模型调用期间的状态快照。 */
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
