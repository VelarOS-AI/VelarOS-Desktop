import { IpcChannel } from '@shared/constants/ipc'
import type {
  SystemDefaultEditorOption,
  SystemOverview,
  SystemProjectRescanResult,
  SystemSessionRequest,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
} from '@shared/types'
import type { SystemService } from '../service/SystemService'
import type { RegisterIpcResult } from '../../ipc/Registrar'
import { normalizeSystemSessionRequest, resolveSystemIpcSessionId } from './Normalizer'

function registerOverviewIpc(register: RegisterIpcResult, systemService: SystemService): void {
  register(
    IpcChannel.System_GetOverview,
    (event, request?: SystemSessionRequest): SystemOverview =>
      systemService.getOverview(resolveSystemIpcSessionId(event, request?.sessionId)),
  )

  register(
    IpcChannel.System_ListDefaultEditors,
    (): Promise<SystemDefaultEditorOption[]> => systemService.listDefaultEditors(),
  )

  register(
    IpcChannel.System_RescanProjectDiscovery,
    (event, request?: SystemSessionRequest): Promise<SystemProjectRescanResult> =>
      systemService.rescanProjectDiscovery(resolveSystemIpcSessionId(event, request?.sessionId)),
  )

  register(
    IpcChannel.System_DeleteSession,
    (event, request?: SystemSessionRequest): Promise<void> =>
      systemService.deleteSession(normalizeSystemSessionRequest(event, request).sessionId),
  )

  register(
    IpcChannel.System_RefreshShellEnvironment,
    (): Promise<SystemShellEnvironmentRefreshResult> => systemService.refreshShellEnvironment(),
  )

  register(
    IpcChannel.System_InstallTool,
    (_event, request: SystemToolInstallRequest): Promise<SystemToolInstallResult> =>
      systemService.installTool(request),
  )
}

export { registerOverviewIpc }
