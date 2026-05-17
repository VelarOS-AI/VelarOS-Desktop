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
  snapshot?: OrchestratorRuntimeSnapshot | null
  abortSignal?: AbortSignal
}

export type OrchestratorReplayToolResult =
  | { ok: true; output: unknown }
  | { ok: false; error: string }

export interface OrchestratorReplayEvidenceInput {
  operations: EvidenceOperation[]
  toolContext: ToolContext
  snapshot?: OrchestratorRuntimeSnapshot | null
  abortSignal?: AbortSignal
  maxCapsuleChars?: number
  maxCapsulesPerOperation?: number
}

/**
 * Minimal Replay path for MVP.
 *
 * This intentionally bypasses ToolExecutor so replay reads can be audited without
 * becoming model-visible tool results or UI tool events.
 */
export class OrchestratorReplayAudit {
  constructor(private readonly toolRegistry: ToolRegistry) {}

  async executeEvidenceOperations(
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

  async executeTool(input: OrchestratorReplayToolInput): Promise<OrchestratorReplayToolResult> {
    const tool = this.toolRegistry.get(input.toolName)
    if (!tool) {
      return { ok: false, error: `No such replay tool: ${input.toolName}` }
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
        error: `Replay tool is not available in the current context: ${input.toolName}`,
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
        error: `Replay tool arguments validation failed for "${input.toolName}". Schema errors: ${issues}`,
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
  ): OrchestratorRuntimeSnapshot | null {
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
