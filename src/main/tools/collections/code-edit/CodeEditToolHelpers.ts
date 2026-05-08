import type { WorkspaceAuthorizationDecision } from '../../ToolTypes'

/** code-edit 写操作被授权拒绝时的统一返回结构。 */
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

export { buildWorkspaceMutationSkippedResult }
