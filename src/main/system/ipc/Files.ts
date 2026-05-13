import { IpcChannel } from '@shared/constants/ipc'
import type {
  SystemFileChangePreviewResult,
  SystemFileChangeRequest,
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemOpenPathResult,
  SystemPathActionRequest,
  SystemRevealPathResult,
  SystemRollbackFileChangeResult,
  SystemRestoreFileChangeResult,
} from '@shared/types'
import type { SystemService } from '../service/SystemService'
import type { RegisterIpcResult } from '../../ipc/Registrar'
import {
  normalizeSystemFileChangeRequest,
  normalizeSystemPathActionRequest,
  resolveSystemIpcSessionId,
} from './Normalizer'

function registerFileIpc(register: RegisterIpcResult, systemService: SystemService): void {
  register(
    IpcChannel.System_OpenPath,
    (event, request: SystemPathActionRequest): Promise<SystemOpenPathResult> =>
      systemService.openPath(normalizeSystemPathActionRequest(event, request)),
  )

  register(
    IpcChannel.System_RevealPath,
    (event, request: SystemPathActionRequest): Promise<SystemRevealPathResult> =>
      systemService.revealPath(normalizeSystemPathActionRequest(event, request)),
  )

  register(
    IpcChannel.System_ReadLocalAttachmentFile,
    (event, request: SystemLocalAttachmentFileRequest): Promise<SystemLocalAttachmentFileResult> =>
      systemService.readLocalAttachmentFile({
        ...request,
        sessionId: resolveSystemIpcSessionId(event, request.sessionId),
      }),
  )

  register(
    IpcChannel.System_GetFileChangePreview,
    (event, request: SystemFileChangeRequest): Promise<SystemFileChangePreviewResult> =>
      systemService.getFileChangePreview(normalizeSystemFileChangeRequest(event, request)),
  )

  register(
    IpcChannel.System_RollbackFileChange,
    (event, request: SystemFileChangeRequest): Promise<SystemRollbackFileChangeResult> =>
      systemService.rollbackFileChange(normalizeSystemFileChangeRequest(event, request)),
  )

  register(
    IpcChannel.System_RestoreFileChange,
    (event, request: SystemFileChangeRequest): Promise<SystemRestoreFileChangeResult> =>
      systemService.restoreFileChange(normalizeSystemFileChangeRequest(event, request)),
  )
}

export { registerFileIpc }
