import { isArray, isBlank, isString, isTrue } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { IpcChannel } from '@velaros/ipc'
import { userFacingError } from '@shared/errors/UserFacingError'
import { IpcEndpoint } from '@main/platform/adapters/ipc'
import type { ModCapabilityBrokerPorts } from '@main/kernel/ModCapabilityBroker'
import { invokeModCapability } from '@main/kernel/ModCapabilityBroker'
import type { DesktopModService } from '@main/kernel/ModService'
import type { OfficialModMarketClient } from '@main/kernel/OfficialModMarketClient'
import { pickVelarModArchive } from '@main/platform/adapters/windows/native'

export class ModIpc extends IpcEndpoint {
  constructor(
    private readonly modService: DesktopModService,
    private readonly officialModMarketClient: OfficialModMarketClient,
    private readonly modCapabilityBroker: ModCapabilityBrokerPorts
  ) {
    super()
  }
  protected registerHandlers(): void {
    this.handleResult(IpcChannel.System_ListMods, () => this.modService.getOverview())
    this.handleResult(IpcChannel.System_ListOfficialModMarket, () =>
      this.officialModMarketClient.listCatalog()
    )
    this.handleResult(IpcChannel.System_DownloadOfficialMod, (_event, request) => {
      if (!isString(request?.id) || isBlank(request.id)) {
        throw new AppError('VALIDATION', 'Mod id is required')
      }
      return this.officialModMarketClient.downloadAndScan(request.id)
    })
    this.handleResult(IpcChannel.System_SetModEnabled, (_event, request) => {
      if (!isString(request?.id) || isBlank(request.id)) {
        throw new AppError('VALIDATION', 'Mod id is required')
      }
      return this.modService.setEnabled(request.id, isTrue(request.enabled))
    })
    this.handleResult(IpcChannel.System_ScanModArchive, async (_event, request) => {
      const archivePath =
        isString(request?.path) && !isBlank(request.path)
          ? request.path
          : await pickVelarModArchive()
      if (!archivePath)
        throw userFacingError('VALIDATION', '已取消选择 Mod 安装包', {
          key: 'errors.mod.archivePickCancelled',
        })
      return this.modService.scanArchive(archivePath)
    })
    this.handleResult(IpcChannel.System_InstallScannedModArchive, async (_event, request) => {
      if (!isString(request?.scanId) || isBlank(request.scanId)) {
        throw new AppError('VALIDATION', 'Mod scan id is required')
      }
      if (!isString(request.digest) || isBlank(request.digest)) {
        throw new AppError('VALIDATION', 'Mod archive digest is required')
      }
      if (!isArray(request.grantedPermissions) || !request.grantedPermissions.every(isString)) {
        throw new AppError('VALIDATION', 'Granted Mod permissions must be a string array')
      }
      const result = await this.modService.installScannedArchive({
        scanId: request.scanId,
        digest: request.digest,
        trustConfirmed: isTrue(request.trustConfirmed),
        grantedPermissions: request.grantedPermissions,
        enable: request.enable !== false,
      })
      return { packId: result.pack.id, reloadRequired: result.reloadRequired }
    })
    this.handleResult(IpcChannel.System_UninstallMod, async (_event, request) => {
      if (!isString(request?.id) || isBlank(request.id)) {
        throw new AppError('VALIDATION', 'Mod id is required')
      }
      // 两段式卸载第二段（§3.7）：clearData 显式为真才删产物，默认保留。
      return this.modService.uninstall(request.id, { clearData: isTrue(request.clearData) })
    })
    this.handleResult(IpcChannel.System_RollbackMod, async (_event, request) => {
      if (!isString(request?.id) || isBlank(request.id)) {
        throw new AppError('VALIDATION', 'Mod id is required')
      }
      const result = await this.modService.rollback(request.id)
      return { packId: result.pack.id, reloadRequired: result.reloadRequired }
    })
    this.handleResult(IpcChannel.System_RevokeModPermission, (_event, request) => {
      if (!isString(request?.modId) || isBlank(request.modId)) {
        throw new AppError('VALIDATION', 'Mod id is required')
      }
      if (!isString(request.permission) || isBlank(request.permission)) {
        throw new AppError('VALIDATION', 'Permission is required')
      }
      return this.modService.revokeModPermission(request.modId, request.permission)
    })
    this.handleResult(IpcChannel.System_InvokeModCapability, (_event, request) => {
      if (!isString(request?.capabilityId) || !isString(request.operation)) {
        throw new AppError(
          'VALIDATION',
          'Mod capability invocation requires capabilityId/operation'
        )
      }
      return invokeModCapability(request, this.modCapabilityBroker)
    })
  }
}
