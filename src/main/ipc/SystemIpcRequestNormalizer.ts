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
  SystemWorkspaceGitSwitchBranchRequest,
  SystemWorkspaceRootMutationRequest,
} from '@shared/types'
import { resolveWindowSessionId } from '../services/utils/WindowSessionHelper'

function getSystemIpcSenderWindowId(event: IpcMainInvokeEvent): number | undefined {
  return BrowserWindow.fromWebContents(event.sender)?.id
}

function resolveSystemIpcSessionId(event: IpcMainInvokeEvent, sessionId?: string): string {
  return resolveWindowSessionId(getSystemIpcSenderWindowId(event), sessionId)
}

function normalizeSystemSessionRequest(
  event: IpcMainInvokeEvent,
  request: SystemSessionRequest | undefined
): SystemSessionRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request?.sessionId),
  }
}

function normalizeSystemWorkspaceRootMutationRequest(
  event: IpcMainInvokeEvent,
  request: SystemWorkspaceRootMutationRequest
): SystemWorkspaceRootMutationRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    path: request.path,
  }
}

function normalizeSystemPathActionRequest(
  event: IpcMainInvokeEvent,
  request: SystemPathActionRequest
): SystemPathActionRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    path: request.path,
  }
}

function normalizeSystemFileChangeRequest(
  event: IpcMainInvokeEvent,
  request: SystemFileChangeRequest
): SystemFileChangeRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    changeId: request.changeId,
  }
}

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

function normalizeSystemWorkspaceGitDiffRequest(
  event: IpcMainInvokeEvent,
  request: SystemWorkspaceGitDiffRequest
): SystemWorkspaceGitDiffRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    commitSha: request.commitSha,
    path: request.path,
    staged: request.staged,
    maxChars: request.maxChars,
  }
}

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

function normalizeSystemWorkspaceGitCreateBranchRequest(
  event: IpcMainInvokeEvent,
  request: SystemWorkspaceGitCreateBranchRequest
): SystemWorkspaceGitCreateBranchRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    branch: request.branch,
  }
}

function normalizeSystemWorkspaceGitActionRequest(
  event: IpcMainInvokeEvent,
  request: SystemWorkspaceGitActionRequest
): SystemWorkspaceGitActionRequest {
  return {
    sessionId: resolveSystemIpcSessionId(event, request.sessionId),
    action: request.action,
  }
}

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
  normalizeSystemWorkspaceGitSwitchBranchRequest,
  normalizeSystemWorkspaceRootMutationRequest,
  resolveSystemIpcSessionId,
}
