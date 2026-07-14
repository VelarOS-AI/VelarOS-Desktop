import type { Result } from '@velaros/core/result'
import type {
  SystemBackgroundTaskTerminateResult,
  SystemFileChangePreviewResult,
} from '@velaros/core/types'

export interface LocalAttachmentReadRequest {
  sessionId: string
  path: string
  name: string
  mediaType: string
  expectedSize?: number
}

export interface LocalAttachmentReadResult {
  data: Uint8Array
  mediaType: string
}

/** 工具渲染 / 消息块组件所需的可注入能力；由 feature 层绑定 IPC，组件库留空。 */
export interface ChatToolRenderCapabilities {
  readLocalAttachmentFile?: (
    request: LocalAttachmentReadRequest
  ) => Promise<Result<LocalAttachmentReadResult>>
  getFileChangePreview?: (
    sessionId: string,
    changeId: string,
    path?: string
  ) => Promise<Result<SystemFileChangePreviewResult>>
  openWorkspacePath?: (sessionId: string, path: string) => Promise<Result<unknown>>
  revealWorkspacePath?: (sessionId: string, path: string) => Promise<Result<unknown>>
  restoreFileChange?: (
    sessionId: string,
    changeId: string,
    path?: string
  ) => Promise<Result<unknown>>
  rollbackFileChange?: (
    sessionId: string,
    changeId: string,
    path?: string
  ) => Promise<Result<unknown>>
  terminateBackgroundTask?: (
    sessionId: string,
    taskId: string,
    force?: boolean
  ) => Promise<Result<SystemBackgroundTaskTerminateResult>>
}

export const emptyChatToolRenderCapabilities: ChatToolRenderCapabilities = {}
