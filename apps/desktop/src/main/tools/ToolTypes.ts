import {
  defineToolRuntimeSpec,
  type DefineToolRuntimeSpecInput,
  type ToolContractRuntimeSpec,
  type ToolContractSurface,
} from '@velaros/core/tool-contract'

import type { ToolContext, ToolPermission } from './ToolContextTypes'

export type * from './ToolContextTypes'

// ─── 工具定义 ─────────────────────────────────────────────────────────────────

export type VelaToolSurface<
  TSurfaceInput extends Record<string, any> = Record<string, any>,
  TBaseInput extends Record<string, any> = Record<string, any>,
> = ToolContractSurface<TSurfaceInput, TBaseInput, ToolContext>

/**
 * 主进程工具定义。
 *
 * VelaTool 是业务工具的统一形状：描述、入参 schema、权限声明、
 * 动态可见性、并发安全性和最终 execute 实现。
 */
export type VelaTool<TInput extends Record<string, any> = Record<string, any>> =
  ToolContractRuntimeSpec<TInput, ToolContext, any, ToolPermission>

export type DefineVelaToolInput<TInput extends Record<string, any> = Record<string, any>> =
  DefineToolRuntimeSpecInput<TInput, ToolContext, any, ToolPermission>

export function defineVelaTool<TInput extends Record<string, any>>(
  input: DefineVelaToolInput<TInput>
): VelaTool<TInput> {
  return defineToolRuntimeSpec(input)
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
