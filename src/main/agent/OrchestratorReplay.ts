import {
  cloneOrchestratorSnapshot,
  evaluateAndRecordOrchestratorToolPolicy,
  type EvidenceOperation,
  EvidenceReplayRunner,
  type EvidenceReplayRunResult,
  formatOrchestratorDenial,
  type OrchestratorRuntimeSnapshot,
  validateToolArgsWithNormalization,
} from '@velaros/agent-runtime'

import { AppError } from '@shared/error'

import type { ToolRegistry } from '../tools/ToolRegistry'
import type { ToolContext } from '../tools/ToolTypes'

export interface OrchestratorReplayToolInput {
  toolCallId: string
  toolName: string
  args?: Record<string, any>
  toolContext: ToolContext
  snapshot?: LooseOptional<OrchestratorRuntimeSnapshot>
  abortSignal?: AbortSignal
}

export type OrchestratorReplayToolResult =
  | { ok: true; output: any }
  | { ok: false; error: string; output: Record<string, any> }

export interface OrchestratorReplayEvidenceInput {
  operations: EvidenceOperation[]
  toolContext: ToolContext
  snapshot?: LooseOptional<OrchestratorRuntimeSnapshot>
  abortSignal?: AbortSignal
  maxCapsuleChars?: number
  maxCapsulesPerOperation?: number
}

/**
 * 编排器证据回放审计器。
 *
 * 回放读取会绕过常规模型工具执行链路，让读取动作可被审计，同时避免变成模型可见的工具结果或界面事件。
 */
export class OrchestratorReplayAudit {
  constructor(private readonly toolRegistry: ToolRegistry) {}

  /** 执行证据操作回放，并返回整理后的证据胶囊结果。 */
  public async executeEvidenceOperations(
    input: OrchestratorReplayEvidenceInput
  ): Promise<EvidenceReplayRunResult> {
    const runner = new EvidenceReplayRunner({
      executeTool: ({ toolCallId, toolName, args, abortSignal }) =>
        this.executeTool({
          toolCallId,
          toolName,
          args,
          toolContext: input.toolContext,
          snapshot: input.snapshot,
          abortSignal: abortSignal ?? input.abortSignal,
        }),
    })

    return runner.run({
      operations: input.operations,
      abortSignal: input.abortSignal,
      maxCapsuleChars: input.maxCapsuleChars,
      maxCapsulesPerOperation: input.maxCapsulesPerOperation,
    })
  }

  /** 在回放上下文中执行单个工具，并套用编排器工具策略校验。 */
  public async executeTool(
    input: OrchestratorReplayToolInput
  ): Promise<OrchestratorReplayToolResult> {
    // 1) 工具存在性与当前上下文可见性（不走 ToolExecutor，避免污染会话历史）。
    const tool = this.toolRegistry.get(input.toolName)
    if (!tool) {
      const error = `没有找到可回放工具：${input.toolName}`
      return {
        ok: false,
        error,
        output: this.buildFailureOutput('tool_not_found', error, input.toolName),
      }
    }

    const replaySnapshot = this.resolveReplaySnapshot(input)
    const available = this.toolRegistry.listAvailable(
      input.toolContext,
      [input.toolName],
      'enabled'
    )
    if (!available.some((entry) => entry.name === input.toolName)) {
      const error = `当前上下文不可使用该回放工具：${input.toolName}`
      return {
        ok: false,
        error,
        output: this.buildFailureOutput('tool_unavailable', error, input.toolName),
      }
    }

    // 2) 参数 schema 校验：回放同样拦截截断 JSON，避免脏证据进入编排器账本。
    const parseResult = validateToolArgsWithNormalization(tool.schema, input.args)
    if (!parseResult.success) {
      const issues = parseResult.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ')
      const error = `回放工具参数校验失败：${input.toolName}。结构错误：${issues}`
      return {
        ok: false,
        error,
        output: this.buildFailureOutput('schema_validation_failed', error, input.toolName, {
          schemaIssues: parseResult.issues,
        }),
      }
    }

    const args = parseResult.args
    const descriptor = this.toolRegistry.getDescriptor(input.toolName)
    // 3) 编排器写策略：发现/回放阶段禁止 mutating 工具偷偷落盘。
    const evaluation = evaluateAndRecordOrchestratorToolPolicy({
      toolCallId: input.toolCallId,
      toolName: input.toolName,
      tool,
      args,
      toolContext: input.toolContext,
      categoryId: descriptor?.categoryId,
      snapshot: replaySnapshot,
    })
    if (!evaluation.decision.allowed && replaySnapshot) {
      const error = formatOrchestratorDenial({
        toolName: input.toolName,
        snapshot: replaySnapshot,
        decision: evaluation.decision,
      })
      return {
        ok: false,
        error,
        output: this.buildFailureOutput('tool_policy_denied', error, input.toolName),
      }
    }

    try {
      // 4) 直接 execute：不经过 ToolExecutionPolicy.prepare，但共享同一套 schema/策略核心。
      const output = await tool.execute(parseResult.data, {
        ...input.toolContext,
        abortSignal: input.abortSignal ?? input.toolContext.abortSignal,
        log: Log.tag(`ReplayTool:${input.toolName}`),
      })
      return { ok: true, output }
    } catch (err) {
      const appError = AppError.from(err)
      return {
        ok: false,
        error: appError.message,
        output: this.buildFailureOutput('tool_execution_failed', appError.message, input.toolName, {
          code: appError.code,
        }),
      }
    }
  }

  private buildFailureOutput(
    error: string,
    reason: string,
    toolName: string,
    details?: Record<string, any>
  ): Record<string, any> {
    return {
      error,
      reason,
      toolName,
      details: toOptional(details),
    }
  }

  private resolveReplaySnapshot(
    input: OrchestratorReplayToolInput
  ): Nullable<OrchestratorRuntimeSnapshot> {
    const liveSnapshot = input.snapshot ?? input.toolContext.orchestrator?.getSnapshot()
    if (!liveSnapshot) {
      return null
    }

    const snapshot = cloneOrchestratorSnapshot(liveSnapshot)
    // 回放专用阶段：下游策略会把读取视为证据刷新而非 apply。
    if (snapshot.mode === 'on') {
      return {
        ...snapshot,
        phase: 'Replay',
      }
    }
    return snapshot
  }
}
