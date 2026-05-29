import { z } from 'zod'

import type { WorkspaceKernel } from './core/workspace.js'
import type { ReadInput } from './types/io.js'
import { WorkspaceAgentToolSpecs } from './Workspace.tool.js'
export { createWorkspaceToolSchemaBundle, schemaToInputSchema } from './tool-schema.js'

const CommitEditFinalizerCheckIds = new Set(['external.prettier', 'external.eslint'])
const CommitEditNoDefaultValidatorCheck = '__velaros_commit_edit_no_default_finalizers__'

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

export function createAgentTools(workspace: WorkspaceKernel): AgentToolDefinition[] {
  return WorkspaceAgentToolSpecs.map(({ execute, schema, executeSchema, ...tool }) => ({
    ...tool,
    schema,
    execute: async (input: any) => execute(workspace, (executeSchema ?? schema).parse(input ?? {})),
  }))
}

export async function executeWorkspaceRead(
  workspace: WorkspaceKernel,
  input: ReadInput & { paths?: string[] }
) {
  if (hasArrayItems(input.paths)) {
    const { paths, ...rest } = input
    const files = await Promise.all(paths.map((path: string) => workspace.read({ ...rest, path })))
    return { count: files.length, files }
  }
  return workspace.read(input)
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

async function resolveCommitValidationChecks(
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
