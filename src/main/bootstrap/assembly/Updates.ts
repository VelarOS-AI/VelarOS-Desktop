import { join, resolve } from 'node:path'

import { app, autoUpdater as nativeUpdater } from 'electron'
import { getAppCacheDir } from 'electron-updater/out/AppAdapter.js'
import electronUpdater from 'electron-updater'

import type {
  DesktopUpdateServiceApi,
  SoftwareReleaseSource,
} from '../../application/services/DesktopUpdateService'
import { DesktopUpdateService } from '../../application/services/DesktopUpdateService'
import EmbeddedDesktopUpdateChannel from '../../domain/rules/UpdatesEmbeddedUpdateChannel'
import { resolveDesktopUpdateChannel } from '../../domain/rules/UpdatesRules'
import { isUpdateWifi } from '../../infrastructure/native/UpdateNetwork'
import { WindowsArchiveUpdater } from '../../infrastructure/native/WindowsArchiveUpdater'
import {
  resolveStandardNodeExecutable,
  type StandardNodeRuntime,
} from '../../infrastructure/StandardNodeRuntime'
import { nodeSeedPath } from '../../infrastructure/storage/RuntimeSeed'
import { UpdateDownloadCache } from '../../infrastructure/storage/UpdateDownloadCache'

/** 构建写入安装包的固定通道；开发构建为 stable。 */
const InstalledDesktopUpdateChannel = resolveDesktopUpdateChannel(EmbeddedDesktopUpdateChannel)

/** 注入原生更新器与安装身份，更新服务只借用账号的发布源接口。 */
export function assembleUpdates(
  releases: SoftwareReleaseSource,
  runtime: StandardNodeRuntime,
  profile: 'lite' | 'pro',
  offlineFeaturesReady: () => boolean
): DesktopUpdateServiceApi {
  return new DesktopUpdateService({
    releases,
    profile,
    // Pro 首装可能仍在后台展开离线归档，此时完整更新必须保留本地来源。
    canReuseSeed: async (id) =>
      (profile === 'lite' || offlineFeaturesReady()) && runtime.canReuse(id),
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
            nodeExecutable: app.isPackaged
              ? join(process.resourcesPath, nodeSeedPath)
              : resolveStandardNodeExecutable(),
            seedNodeExecutable: runtime.ready ? runtime.executable : undefined,
            workerFile: join(process.resourcesPath, 'windows-update.cjs'),
            userDataDirectory: app.getPath('userData'),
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
