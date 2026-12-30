import { join, resolve } from 'node:path'

import { app, autoUpdater as nativeUpdater } from 'electron'
import { getAppCacheDir } from 'electron-updater/out/AppAdapter.js'
import electronUpdater from 'electron-updater'

import type {
  DesktopUpdateServiceApi,
  SoftwareReleaseSource,
} from '../../application/services/DesktopUpdateService'
import { DesktopUpdateService } from '../../application/services/DesktopUpdateService'
import { UpdatePreferencesStore } from '../../infrastructure/storage/UpdatePreferencesStore'
import EmbeddedDesktopUpdateChannel from '../../domain/rules/UpdatesEmbeddedUpdateChannel'
import { resolveDesktopUpdateChannel } from '../../domain/rules/UpdatesRules'
import { isUpdateWifi } from '@velaros-ai/host-runtime/UpdateNetwork'
import { WindowsArchiveUpdater } from '../../infrastructure/native/WindowsArchiveUpdater'
import type { StandardNodeRuntime } from '../../infrastructure/StandardNodeRuntime'
import { UpdateDownloadCache } from '@velaros-ai/host-runtime/UpdateDownloadCache'
import { StoragePaths } from '@shared/constants/storage'

/** 安装包默认通道；用户可在设置中切换并持久化到本机。 */
const InstalledDesktopUpdateChannel = resolveDesktopUpdateChannel(EmbeddedDesktopUpdateChannel)

/** 注入原生更新器与安装身份，更新服务只借用账号的发布源接口。 */
export function assembleUpdates(
  releases: SoftwareReleaseSource,
  runtime: StandardNodeRuntime,
  dataRoot: string,
  profile: 'lite' | 'pro',
  installationReady: () => boolean
): DesktopUpdateServiceApi {
  const preferences = new UpdatePreferencesStore(
    join(dataRoot, StoragePaths.APP_ROOT_DIR, 'update-preferences.json'),
    InstalledDesktopUpdateChannel
  )
  return new DesktopUpdateService({
    releases,
    profile,
    preferences,
    // Pro 首装可能仍在后台展开离线归档，此时完整更新必须保留本地来源。
    canReuseSeed: async (id) => installationReady() && runtime.canReuse(id),
    isWifi: isUpdateWifi,
    downloadCache: new UpdateDownloadCache(
      join(app.getPath('userData'), 'update-downloads'),
      app.isPackaged
        ? {
            version: app.getVersion(),
            pendingDirectory: join(getAppCacheDir(), 'velaros-desktop-updater', 'pending'),
            reusableApp:
              process.platform === 'darwin' ? resolve(process.resourcesPath, '../..') : undefined,
          }
        : undefined
    ),
    updater:
      process.platform === 'win32'
        ? new WindowsArchiveUpdater({
            appId: 'com.velaros.desktop',
            executable: process.execPath,
            seedNodeExecutable:
              runtime.ready && !runtime.usesEmbeddedNode ? runtime.executable : undefined,
            workerFile: join(process.resourcesPath, 'windows-update.cjs'),
            maintenanceFile: join(process.resourcesPath, 'windows-maintenance.ps1'),
            userDataDirectory: app.getPath('userData'),
            dataRoot,
          })
        : electronUpdater.autoUpdater,
    onMacInstallReady:
      process.platform === 'darwin' && app.isPackaged
        ? (listener) => {
            nativeUpdater.on('update-downloaded', listener)
            return () => nativeUpdater.removeListener('update-downloaded', listener)
          }
        : undefined,
    channel: InstalledDesktopUpdateChannel,
    currentVersion: app.getVersion(),
    isPackaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
  })
}
