import type { VelaTool, WorkspaceAuthorizationDecision } from '../../ToolTypes'

/** coding 工具 execute 函数使用的上下文类型。 */
type CodingToolContext = Parameters<VelaTool<Record<string, never>>['execute']>[1]

/** 在可选 cwd 下执行工作区操作；未传 cwd 时使用当前 active root。 */
async function runWithDirectory<T>(
  ctx: CodingToolContext,
  cwd: string | undefined,
  action: () => Promise<T>
): Promise<T> {
  if (!cwd) {
    return action()
  }

  // runInDirectory 会临时切换工作区视角，action 结束后由 workspace 层恢复。
  return ctx.workspace.runInDirectory(cwd, action)
}

/** 工作区写操作被拒绝时的统一工具返回结构。 */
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

/** 写入/删除/移动前统一请求工作区授权；通过时返回 null。 */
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

/** 判断当前 active root 是否是临时 session 工作区。 */
function isSessionWorkspaceActive(ctx: CodingToolContext): boolean {
  return ctx.system.listWorkspaceRoots().some((entry) => entry.active && entry.source === 'session')
}

/** session 临时工作区通常没有 Git 边界，因此隐藏 Git 类工具。 */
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
