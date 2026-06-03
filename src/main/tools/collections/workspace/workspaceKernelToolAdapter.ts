import type { WorkspaceKernelToolName } from '@velaros/core/constants/workspaceToolNames'
import type { ToolContractDescriptionSpec } from '@velaros/core/tool-contract'
import { isFunction } from '@velaros/core/typeGuards'
import type { ToolCategoryId } from '@velaros/core/types'
import { type AgentToolSpec, WorkspaceAgentToolSpecs } from '@velaros/workspace'

import { AppError } from '@shared/error'

import {
  defineWorkspaceVelaTool,
  type DefineWorkspaceVelaToolOptions,
  type WorkspaceToolRunContext,
} from './workspaceToolMiddleware'

type WorkspaceAgentToolSpecFor<TInput extends Record<string, any>> = AgentToolSpec<TInput>
type DesktopWorkspaceDescriptionPatch = Partial<Omit<ToolContractDescriptionSpec, 'role'>>

type DesktopWorkspaceToolOptions<TInput extends Record<string, any>> = Omit<
  DefineWorkspaceVelaToolOptions<TInput>,
  | 'name'
  | 'category'
  | 'role'
  | 'summary'
  | 'suitable'
  | 'forbidden'
  | 'protocol'
  | 'usage'
  | 'examples'
  | 'notes'
  | 'execute'
> & {
  descriptionPatch?:
    | DesktopWorkspaceDescriptionPatch
    | ((spec: WorkspaceAgentToolSpecFor<TInput>) => DesktopWorkspaceDescriptionPatch)
  execute: (run: WorkspaceToolRunContext<TInput>) => Promise<unknown>
}

const WorkspaceRoleToCategory: Partial<Record<ToolContractDescriptionSpec['role'], ToolCategoryId>> = {
  inspect: 'workspace-inspect',
  edit: 'workspace-edit',
  execute: 'workspace-execute',
}

const WorkspaceAgentToolSpecsByName = new Map<string, AgentToolSpec>(
  WorkspaceAgentToolSpecs.map((spec) => [spec.name, spec])
)

export function validateDesktopWorkspaceToolExamples(
  toolName: string,
  schema: AgentToolSpec<Record<string, any>>['schema'],
  examples: ReadonlyArray<Record<string, unknown>>
): void {
  for (const example of examples) {
    const parsed = schema.safeParse(example)
    if (parsed.success) {
      continue
    }

    const issues = parsed.error.issues
      .map((issue) => {
        const path = issue.path.map(String).join('.') || '<root>'
        return `${path}: ${issue.message}`
      })
      .join('; ')

    throw new AppError(
      'INVARIANT',
      `Workspace tool ${toolName} description example does not satisfy desktop schema: ${JSON.stringify(example)} (${issues})`
    )
  }
}

export function getWorkspaceAgentToolSpec(toolName: WorkspaceKernelToolName): AgentToolSpec {
  const spec = WorkspaceAgentToolSpecsByName.get(toolName)
  if (!spec) {
    throw new AppError('INVARIANT', `Missing @velaros/workspace agent tool spec for ${toolName}`)
  }
  return spec
}

export function defineDesktopWorkspaceTool<TInput extends Record<string, any>>(
  toolName: WorkspaceKernelToolName,
  options: DesktopWorkspaceToolOptions<TInput>
) {
  const spec = getWorkspaceAgentToolSpec(toolName) as WorkspaceAgentToolSpecFor<TInput>
  const patch = isFunction(options.descriptionPatch)
    ? options.descriptionPatch(spec)
    : options.descriptionPatch
  const descriptionSpec: ToolContractDescriptionSpec = {
    ...spec.descriptionSpec,
    ...patch,
  }
  validateDesktopWorkspaceToolExamples(toolName, options.schema, descriptionSpec.examples)
  for (const [surfaceName, surface] of Object.entries(options.surfaces ?? {})) {
    if (!surface) continue
    validateDesktopWorkspaceToolExamples(`${toolName}.${surfaceName}`, surface.schema, surface.examples)
  }
  const category = WorkspaceRoleToCategory[descriptionSpec.role]
  if (!category) {
    throw new AppError('INVARIANT', `Unsupported workspace tool role: ${descriptionSpec.role}`)
  }

  return defineWorkspaceVelaTool({
    ...options,
    name: toolName,
    category,
    ...descriptionSpec,
  })
}
