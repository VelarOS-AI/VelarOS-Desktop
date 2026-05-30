import type { WorkspaceKernelToolName } from '@velaros/core/constants/workspaceToolNames'
import { isFunction } from '@velaros/core/typeGuards'
import { type AgentToolSpec, WorkspaceAgentToolSpecs } from '@velaros/workspace'

import { AppError } from '@shared/error'

import {
  defineWorkspaceVelaTool,
  type DefineWorkspaceVelaToolOptions,
} from './workspaceToolMiddleware'

type WorkspaceAgentToolSpecFor<TInput extends Record<string, any>> = AgentToolSpec<TInput>

type DesktopWorkspaceToolOptions<TInput extends Record<string, any>> = Omit<
  DefineWorkspaceVelaToolOptions<TInput>,
  'description'
> & {
  description?: string | ((spec: WorkspaceAgentToolSpecFor<TInput>) => string)
}

const WorkspaceAgentToolSpecsByName = new Map<string, AgentToolSpec>(
  WorkspaceAgentToolSpecs.map((spec) => [spec.name, spec])
)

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
  const description = isFunction(options.description)
    ? options.description(spec)
    : (options.description ?? spec.description)

  return defineWorkspaceVelaTool({
    ...options,
    description,
  })
}
