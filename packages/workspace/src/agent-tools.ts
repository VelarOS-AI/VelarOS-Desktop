import { type z } from 'zod'

import {
  compactStructuredToolDescription,
  type ToolDescriptionDetail,
} from '@velaros/core/utils/ToolDescription'

import type { WorkspaceKernel } from './core/workspace.js'
import type { BatchInput, BatchTask } from './types/batch.js'
import type { ReadInput } from './types/io.js'
import { WorkspaceAgentToolSpecs } from './Workspace.tool.js'
export { createWorkspaceToolSchemaBundle, schemaToInputSchema } from './tool-schema.js'

export const CommitEditFinalizerCheckIds = new Set(['external.prettier', 'external.eslint'])
export const CommitEditNoDefaultValidatorCheck = '__velaros_commit_edit_no_default_finalizers__'

type AgentReadInput = Omit<ReadInput, 'path' | 'baseRevision'> & {
  paths: string[]
  baseRevisions?: Record<string, string>
  allowUnbounded?: boolean
}
type AgentBatchTaskOperation =
  | Exclude<BatchTask['op'], { kind: 'read' }>
  | { kind: 'read'; input: AgentReadInput }
type AgentBatchTask = Omit<BatchTask, 'op'> & { op: AgentBatchTaskOperation }
type AgentBatchInput = Omit<BatchInput, 'tasks'> & { tasks: AgentBatchTask[] }

export interface AgentToolDefinition<TInput = unknown> {
  name: string
  description: string
  schema: z.ZodType<TInput>

  execute(input: TInput): Promise<unknown>
}

export interface AgentToolSpec<TInput = any> extends Omit<
  AgentToolDefinition<TInput>,
  'execute'
> {
  executeSchema?: z.ZodType<TInput>
  execute(workspace: WorkspaceKernel, input: TInput): Promise<unknown> | unknown
}

export interface CreateAgentToolsOptions {
  /** 工具描述详细程度（L4 渐进式披露）；默认 'full'，'compact' 仅保留每个分节首条要点。 */
  detail?: ToolDescriptionDetail
}

export function createAgentTools(
  workspace: WorkspaceKernel,
  options: CreateAgentToolsOptions = {}
): AgentToolDefinition[] {
  const detail = options.detail ?? 'full'
  return WorkspaceAgentToolSpecs.map(({ execute, schema, executeSchema, description, ...tool }) => ({
    ...tool,
    description: detail === 'compact' ? compactStructuredToolDescription(description) : description,
    schema,
    execute: async (input: any) => execute(workspace, (executeSchema ?? schema).parse(input ?? {})),
  }))
}

export async function executeWorkspaceRead(
  workspace: WorkspaceKernel,
  input: AgentReadInput
) {
  const { paths, baseRevisions, allowUnbounded: _allowUnbounded, ...rest } = input
  const files = await Promise.all(
    paths.map((path: string) => workspace.read({ ...rest, path, baseRevision: baseRevisions?.[path] }))
  )
  return { count: files.length, files }
}

export async function executeWorkspaceRunBatch(workspace: WorkspaceKernel, input: AgentBatchInput) {
  return workspace.runBatch({
    ...input,
    tasks: input.tasks.map((task) => normalizeAgentBatchTask(workspace, task)),
  })
}

function normalizeAgentBatchTask(workspace: WorkspaceKernel, task: AgentBatchTask): BatchTask {
  if (task.op.kind !== 'read') return task as BatchTask
  const input = task.op.input
  return {
    ...task,
    op: {
      kind: 'custom',
      run: () => executeWorkspaceRead(workspace, input),
    },
  }
}

export async function executeWorkspaceCommitEdit(workspace: WorkspaceKernel, input: any) {
  const { autoApply = true, checks, postconditions, ...prepareInput } = input
  const { checks: validationChecks, deferredFinalizerChecks } =
    await resolveCommitValidationChecks(workspace, checks)
  const tx = await workspace.prepareEdit(prepareInput)
  const validation = await workspace.validate({
    transactionId: tx.transactionId,
    checks: validationChecks,
    postconditions,
  })
  const {
    patches,
    diff: _diff,
    baseSnapshots: _baseSnapshots,
    metadata: _metadata,
    status: _preparedStatus,
    ...transactionSummary
  } = tx
  const baseResult = {
    ...transactionSummary,
    patchCount: patches.length,
    validation,
    ...(deferredFinalizerChecks.length > 0
      ? {
          deferredFinalizerChecks,
          finalizerNote:
            'commit_edit 默认跳过 Prettier/ESLint；这些检查应在最终整理阶段运行，或显式通过 checks 请求。',
        }
      : {}),
  }
  if (!validation.ok) {
    return { ...baseResult, status: 'validation_failed', changed: false, applied: false }
  }
  if (!autoApply) {
    return { ...baseResult, status: 'validated', changed: false, applied: false }
  }
  const apply = await workspace.applyEdit({ transactionId: tx.transactionId })
  return {
    ...baseResult,
    ...apply,
    changed: true,
    applied: true,
  }
}

/**
 * 解析 commit_edit 的默认校验器集合（单一事实来源，供包侧与消费端共享）：
 * 显式 checks 直接透传；否则用 status().validators 去掉 Prettier/ESLint 收尾校验，
 * 把它们挪到 deferredFinalizerChecks，避免每次编辑都触发重格式化。
 */
export async function resolveCommitValidationChecks(
  workspace: WorkspaceKernel,
  checks: string[] | undefined
): Promise<{ checks?: string[]; deferredFinalizerChecks: string[] }> {
  if (checks?.length) return { checks, deferredFinalizerChecks: [] }

  const status = await workspace.status()
  const checksWithoutFinalizers = status.validators.filter(
    (validator) => !CommitEditFinalizerCheckIds.has(validator)
  )
  return {
    checks: !checksWithoutFinalizers.isEmpty
      ? checksWithoutFinalizers
      : [CommitEditNoDefaultValidatorCheck],
    deferredFinalizerChecks: status.validators.filter((validator) =>
      CommitEditFinalizerCheckIds.has(validator)
    ),
  }
}
