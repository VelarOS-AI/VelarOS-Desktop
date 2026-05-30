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

export interface WorkspaceToolDescriptionSpec extends Omit<ToolContractDescriptionSpec, 'role' | 'examples'> {
  role: WorkspaceToolRole
  examples: NonEmptyToolContractList<Record<string, unknown>>
}

interface DefineWorkspaceToolInput<TInput> extends WorkspaceToolDescriptionSpec {
  name: string
  schema: z.ZodType<TInput>
  executeSchema?: z.ZodType<TInput>
  execute: AgentToolSpec<TInput>['execute']
}

const WorkspaceToolExampleRegistry = new ToolContractExampleRegistry()

export function buildToolDescription(name: string, spec: WorkspaceToolDescriptionSpec): string {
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
  const descriptionSpec: ToolContractDescriptionSpec = {
    role: input.role,
    summary: input.summary,
    suitable: input.suitable,
    forbidden: input.forbidden,
    protocol: input.protocol,
    usage: input.usage,
    examples: input.examples,
    notes: input.notes,
  }

  return {
    name: input.name,
    descriptionSpec,
    description: buildToolDescription(input.name, input),
    schema: input.schema,
    executeSchema: input.executeSchema,
    execute: input.execute,
  }
}

export function getWorkspaceToolExampleInputs(): ReadonlyMap<string, ReadonlyArray<Record<string, unknown>>> {
  return WorkspaceToolExampleRegistry.snapshot()
}
