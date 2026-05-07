import type { VelaTool, WorkspaceAuthorizationDecision } from '../../ToolTypes'

type CodingToolContext = Parameters<VelaTool<Record<string, never>>['execute']>[1]

async function runWithDirectory<T>(
  ctx: CodingToolContext,
  cwd: string | undefined,
  action: () => Promise<T>
): Promise<T> {
  if (!cwd) {
    return action()
  }

  return ctx.workspace.runInDirectory(cwd, action)
}

function buildWorkspaceMutationSkippedResult(
  authorization: WorkspaceAuthorizationDecision
): Record<string, unknown> {
  return {
    approved: false,
    skipped: true,
    changed: false,
    rootPath: authorization.rootPath,
    rejectionMessage: authorization.rejectionMessage,
    message: authorization.message,
  }
}

async function prepareWorkspaceMutation(
  ctx: CodingToolContext,
  input: {
    cwd?: string
    operation: string
    targetPath?: string | null
  }
): Promise<WorkspaceAuthorizationDecision | null> {
  const authorization = await ctx.workspace.prepareMutationWorkspace(input)
  return authorization.approved ? null : authorization
}

function isSessionWorkspaceActive(ctx: CodingToolContext): boolean {
  return ctx.system.listWorkspaceRoots().some((entry) => entry.active && entry.source === 'session')
}

function isGitToolAvailable(ctx: CodingToolContext): boolean {
  return !isSessionWorkspaceActive(ctx)
}

export {
  buildWorkspaceMutationSkippedResult,
  isGitToolAvailable,
  prepareWorkspaceMutation,
  runWithDirectory,
}
export type { CodingToolContext }
