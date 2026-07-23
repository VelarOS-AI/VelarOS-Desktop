import {
  defineToolRuntimeSpec,
  type DefineToolRuntimeSpecInput,
  type ToolContractRuntimeSpec,
  type ToolContractSurface,
} from '@velaros/core/tool-contract'

import type { KernelToolContext, ToolContext, ToolPermission } from './ToolContextTypes'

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
 *
 * 上下文分层（tool-library 迁移解锁面）：`TCtx` 泛化到 `KernelToolContext`——generic 工具可绑核心面
 * （`VelaTool<TInput, KernelToolContext>`），迁进 `@velaros/kernel` 后其 execute 只依赖 host 无关的
 * 核心切片；desktop-product 工具沿用默认的完整 `ToolContext`（含 memory / browser / scheduling 等
 * 扩展面）。运行期注册表始终以完整 `ToolContext` 派发，核心面绑定因逆变兼容而无摩擦装配。
 */
export type VelaTool<
  TInput extends Record<string, any> = Record<string, any>,
  TCtx extends KernelToolContext = ToolContext,
> = ToolContractRuntimeSpec<TInput, TCtx, any, ToolPermission>

export type DefineVelaToolInput<
  TInput extends Record<string, any> = Record<string, any>,
  TCtx extends KernelToolContext = ToolContext,
> = DefineToolRuntimeSpecInput<TInput, TCtx, any, ToolPermission>

export function defineVelaTool<
  TInput extends Record<string, any>,
  TCtx extends KernelToolContext = ToolContext,
>(input: DefineVelaToolInput<TInput, TCtx>): VelaTool<TInput, TCtx> {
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
