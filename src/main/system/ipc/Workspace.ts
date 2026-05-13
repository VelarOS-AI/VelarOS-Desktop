import { IpcChannel } from '@shared/constants/ipc'
import type { SystemOverview, SystemWorkspaceRootMutationRequest } from '@shared/types'
import type { SystemService } from '../service/SystemService'
import type { RegisterIpcResult } from '../../ipc/Registrar'
import { normalizeSystemWorkspaceRootMutationRequest } from './Normalizer'

function registerWorkspaceIpc(register: RegisterIpcResult, systemService: SystemService): void {
  register(
    IpcChannel.System_AddWorkspaceRoot,
    (event, request: SystemWorkspaceRootMutationRequest): SystemOverview =>
      systemService.addWorkspaceRoot(normalizeSystemWorkspaceRootMutationRequest(event, request)),
  )

  register(
    IpcChannel.System_RemoveWorkspaceRoot,
    (event, request: SystemWorkspaceRootMutationRequest): SystemOverview =>
      systemService.removeWorkspaceRoot(
        normalizeSystemWorkspaceRootMutationRequest(event, request),
      ),
  )

  register(
    IpcChannel.System_SetActiveWorkspaceRoot,
    (event, request: SystemWorkspaceRootMutationRequest): SystemOverview =>
      systemService.setActiveWorkspaceRoot(
        normalizeSystemWorkspaceRootMutationRequest(event, request),
      ),
  )
}

export { registerWorkspaceIpc }
