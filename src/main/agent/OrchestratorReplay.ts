import {
  cloneOrchestratorSnapshot,
  evaluateAndRecordOrchestratorToolPolicy,
  type EvidenceOperation,
  EvidenceReplayRunner,
  type EvidenceReplayRunResult,
  formatOrchestratorDenial,
  type OrchestratorRuntimeSnapshot,
} from '@velaros/agent-runtime'

import { AppError } from '@shared/error'

import type { ToolRegistry } from '../tools/ToolRegistry'
import type { ToolContext } from '../tools/ToolTypes'

export interface OrchestratorReplayToolInput {
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
  toolContext: ToolContext
  snapshot?: LooseOptional<OrchestratorRuntimeSnapshot>
  abortSignal?: AbortSignal
}

export type OrchestratorReplayToolResult =
  | { ok: true; output: unknown }
  | { ok: false; error: string }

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
  public async executeTool(input: OrchestratorReplayToolInput): Promise<OrchestratorReplayToolResult> {
    const tool = this.toolRegistry.get(input.toolName)
    if (!tool) {
      return { ok: false, error: `没有找到可回放工具：${input.toolName}` }
    }

    const replaySnapshot = this.resolveReplaySnapshot(input)
    const available = this.toolRegistry.listAvailable(
      input.toolContext,
      [input.toolName],
      'enabled'
    )
    if (!available.some((entry) => entry.name === input.toolName)) {
      return {
        ok: false,
        error: `当前上下文不可使用该回放工具：${input.toolName}`,
      }
    }

    const descriptor = this.toolRegistry.getDescriptor(input.toolName)
    const evaluation = evaluateAndRecordOrchestratorToolPolicy({
      toolCallId: input.toolCallId,
      toolName: input.toolName,
      tool,
      args: input.args,
      toolContext: input.toolContext,
      categoryId: descriptor?.categoryId,
      snapshot: replaySnapshot,
    })
    if (!evaluation.decision.allowed && replaySnapshot) {
      return {
        ok: false,
        error: formatOrchestratorDenial({
          toolName: input.toolName,
          snapshot: replaySnapshot,
          decision: evaluation.decision,
        }),
      }
    }

    const parseResult = tool.schema.safeParse(input.args)
    if (!parseResult.success) {
      const issues = parseResult.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ')
      return {
        ok: false,
        error: `回放工具参数校验失败：${input.toolName}。结构错误：${issues}`,
      }
    }

    try {
      const output = await tool.execute(parseResult.data, {
        ...input.toolContext,
        abortSignal: input.abortSignal ?? input.toolContext.abortSignal,
        log: Log.tag(`ReplayTool:${input.toolName}`),
      })
      return { ok: true, output }
    } catch (err) {
      const appError = AppError.from(err)
      return { ok: false, error: appError.message }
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
    if (snapshot.mode === 'on') {
      return {
        ...snapshot,
        phase: 'Replay',
      }
    }
    return snapshot
  }
}
