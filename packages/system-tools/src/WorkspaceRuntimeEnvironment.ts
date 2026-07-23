import { toNullable } from '@velaros/core'

import type { SystemToolContext } from './Types'

type WorkspaceRuntimeSandboxStatus = 'active' | 'enabled_not_active' | 'disabled'

function buildWorkspaceRuntimeEnvironment(ctx: SystemToolContext, activeRoot: Nullable<string>) {
  const sandbox = toNullable(ctx.workspaceSandbox?.current)
  const workspaceSandboxEnabled = ctx.workspaceSandboxEnabled === true
  const currentToolContextSandboxed = Boolean(sandbox)
  const sandboxStatus: WorkspaceRuntimeSandboxStatus = currentToolContextSandboxed
    ? 'active'
    : workspaceSandboxEnabled
      ? 'enabled_not_active'
      : 'disabled'

  return {
    workspaceSandboxEnabled,
    currentToolContextSandboxed,
    sandboxStatus,
    sandboxMode: toNullable(ctx.workspaceSandbox?.mode),
    activeRoot,
    sourceRoot: sandbox?.sourceRoot ?? activeRoot,
    executionRoot: sandbox?.root ?? activeRoot,
    sandboxRoot: toNullable(sandbox?.root),
    sandboxId: toNullable(sandbox?.id),
  }
}

export { buildWorkspaceRuntimeEnvironment }
