import { type z } from 'zod'

import {
  buildToolContractDescription,
  type NonEmptyToolContractList,
  type ToolContractDescriptionSpec,
  ToolContractExampleRegistry,
} from '@velaros/core/tool-contract'
import type { ToolCategoryId } from '@velaros/core/types'

import type { AgentToolSpec } from './agent-tools.js'

type WorkspaceToolRole = 'inspect' | 'edit' | 'execute'

const RoleToCategoryId: Record<WorkspaceToolRole, ToolCategoryId> = {
  inspect: 'workspace-inspect',
  edit: 'workspace-edit',
  execute: 'workspace-execute',
}

interface ToolDescriptionSpec extends Omit<ToolContractDescriptionSpec, 'role' | 'examples'> {
  role: WorkspaceToolRole
  examples: NonEmptyToolContractList<Record<string, unknown>>
}

interface DefineWorkspaceToolInput<TInput> extends ToolDescriptionSpec {
  name: string
  schema: z.ZodType<TInput>
  executeSchema?: z.ZodType<TInput>
  execute: AgentToolSpec<TInput>['execute']
}

const WorkspaceToolExampleRegistry = new ToolContractExampleRegistry()

export function buildToolDescription(name: string, spec: ToolDescriptionSpec): string {
  return buildToolContractDescription(
    name,
    RoleToCategoryId[spec.role],
    spec,
    WorkspaceToolExampleRegistry
  )
}

export function defineWorkspaceTool<TInput extends Record<string, unknown>>(
  input: DefineWorkspaceToolInput<TInput>
): AgentToolSpec<TInput> {
  return {
    name: input.name,
    description: buildToolDescription(input.name, input),
    schema: input.schema,
    executeSchema: input.executeSchema,
    execute: input.execute,
  }
}

export function getWorkspaceToolExampleInputs(): ReadonlyMap<string, ReadonlyArray<Record<string, unknown>>> {
  return WorkspaceToolExampleRegistry.snapshot()
}
