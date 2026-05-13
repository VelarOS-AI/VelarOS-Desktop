import { BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import type {
  SystemBrowserScreenshotRequest,
  SystemFileChangeRequest,
  SystemPathActionRequest,
  SystemSessionRequest,
  SystemWorkspaceGitActionRequest,
  SystemWorkspaceGitCommitMessageRequest,
  SystemWorkspaceGitCommitRequest,
  SystemWorkspaceGitCreateBranchRequest,
  SystemWorkspaceGitDiffRequest,
  SystemWorkspaceGitFileActionRequest,
  SystemWorkspaceGitLogRequest,
  SystemWorkspaceGitSummaryAtPathRequest,
  SystemWorkspaceGitSwitchBranchRequest,
  SystemWorkspaceRootMutationRequest,
} from '@shared/types'
import { resolveWindowSessionId } from '@velaros/agent-runtime'

/** 从 IPC event 反查发送方窗口 id。 */
function getSystemIpcSenderWindowId(event: IpcMainInvokeEvent): number | undefined {
  return BrowserWindow.fromWebContents(event.sender)?.id
}

/** 解析 System IPC 的 sessionId；renderer 没传时使用窗口绑定的会话。 */
function resolveSystemIpcSessionId(event: IpcMainInvokeEvent, sessionId?: string): string {
  return resolveWindowSessionId(getSystemIpcSenderWindowId(event), sessionId)
}

/** 规范化只需要 sessionId 的请求。 */
function normalizeSystemSessionRequest(
  event: IpcMainInvokeEvent,
  request: SystemSessionRequest | undefined
): SystemSessionRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request?.sessionId),
  }
}

/** 规范化在指定路径读取 Git 摘要的请求。 */
function normalizeSystemWorkspaceGitSummaryAtPathRequest(
  event: IpcMainInvokeEvent,
  request: SystemWorkspaceGitSummaryAtPathRequest | undefined
): SystemWorkspaceGitSummaryAtPathRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request?.sessionId),
    rootPath: typeof request?.rootPath === 'string' ? request.rootPath : '',
  }
}

/** 规范化工作区 root 增删切换请求。 */
function normalizeSystemWorkspaceRootMutationRequest(
  event: IpcMainInvokeEvent,
  request: SystemWorkspaceRootMutationRequest
): SystemWorkspaceRootMutationRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    path: request.path,
  }
}

/** 规范化 open/reveal path 请求。 */
function normalizeSystemPathActionRequest(
  event: IpcMainInvokeEvent,
  request: SystemPathActionRequest
): SystemPathActionRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    path: request.path,
  }
}

/** 规范化文件变更预览/回滚/恢复请求。 */
function normalizeSystemFileChangeRequest(
  event: IpcMainInvokeEvent,
  request: SystemFileChangeRequest
): SystemFileChangeRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    changeId: request.changeId,
  }
}

/** 规范化浏览器截图请求，并过滤非法尺寸。 */
function normalizeSystemBrowserScreenshotRequest(
  event: IpcMainInvokeEvent,
  request: SystemBrowserScreenshotRequest | undefined
): SystemBrowserScreenshotRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request?.sessionId),
    path: request?.path,
    width: normalizeOptionalScreenshotDimension(request?.width),
    height: normalizeOptionalScreenshotDimension(request?.height),
  }
}

/** 规范化 git commit 请求；允许 request 为空走默认 session。 */
function normalizeSystemWorkspaceGitCommitRequest(
  event: IpcMainInvokeEvent,
  request: SystemWorkspaceGitCommitRequest | undefined
): SystemWorkspaceGitCommitRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request?.sessionId),
    locale: request?.locale,
    message: request?.message,
    paths: request?.paths,
  }
}

/** 规范化生成 commit message 请求。 */
function normalizeSystemWorkspaceGitCommitMessageRequest(
  event: IpcMainInvokeEvent,
  request: SystemWorkspaceGitCommitMessageRequest
): SystemWorkspaceGitCommitMessageRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    locale: request.locale,
    paths: request.paths,
  }
}

/** 规范化 git diff 请求。 */
function normalizeSystemWorkspaceGitDiffRequest(
  event: IpcMainInvokeEvent,
  request: SystemWorkspaceGitDiffRequest
): SystemWorkspaceGitDiffRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    commitSha: request.commitSha,
    path: request.path,
    originalPath: request.originalPath,
    staged: request.staged,
    maxChars: request.maxChars,
  }
}

/** 规范化 git log 请求。 */
function normalizeSystemWorkspaceGitLogRequest(
  event: IpcMainInvokeEvent,
  request: SystemWorkspaceGitLogRequest
): SystemWorkspaceGitLogRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    branch: request.branch,
    limit: request.limit,
  }
}

/** 规范化单文件 git 操作请求。 */
function normalizeSystemWorkspaceGitFileActionRequest(
  event: IpcMainInvokeEvent,
  request: SystemWorkspaceGitFileActionRequest
): SystemWorkspaceGitFileActionRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    path: request.path,
    action: request.action,
  }
}

/** 规范化切换分支请求。 */
function normalizeSystemWorkspaceGitSwitchBranchRequest(
  event: IpcMainInvokeEvent,
  request: SystemWorkspaceGitSwitchBranchRequest
): SystemWorkspaceGitSwitchBranchRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    branch: request.branch,
    create: request.create,
    locale: request.locale,
  }
}

/** 规范化创建分支请求。 */
function normalizeSystemWorkspaceGitCreateBranchRequest(
  event: IpcMainInvokeEvent,
  request: SystemWorkspaceGitCreateBranchRequest
): SystemWorkspaceGitCreateBranchRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    branch: request.branch,
  }
}

/** 规范化工作区级 git 操作请求。 */
function normalizeSystemWorkspaceGitActionRequest(
  event: IpcMainInvokeEvent,
  request: SystemWorkspaceGitActionRequest
): SystemWorkspaceGitActionRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    action: request.action,
  }
}

/** 只接受有限数字截图尺寸，其它值丢弃交给服务层默认。 */
function normalizeOptionalScreenshotDimension(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export {
  normalizeSystemBrowserScreenshotRequest,
  normalizeSystemFileChangeRequest,
  normalizeSystemPathActionRequest,
  normalizeSystemSessionRequest,
  normalizeSystemWorkspaceGitActionRequest,
  normalizeSystemWorkspaceGitCommitMessageRequest,
  normalizeSystemWorkspaceGitCommitRequest,
  normalizeSystemWorkspaceGitCreateBranchRequest,
  normalizeSystemWorkspaceGitDiffRequest,
  normalizeSystemWorkspaceGitFileActionRequest,
  normalizeSystemWorkspaceGitLogRequest,
  normalizeSystemWorkspaceGitSummaryAtPathRequest,
  normalizeSystemWorkspaceGitSwitchBranchRequest,
  normalizeSystemWorkspaceRootMutationRequest,
  resolveSystemIpcSessionId,
}
