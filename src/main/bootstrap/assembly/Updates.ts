import { app } from 'electron'
import electronUpdater from 'electron-updater'

import type {
  DesktopUpdateServiceApi,
  SoftwareReleaseSource,
} from '../../application/services/DesktopUpdateService'
import { DesktopUpdateService } from '../../application/services/DesktopUpdateService'
import EmbeddedDesktopUpdateChannel from '../../domain/rules/UpdatesEmbeddedUpdateChannel'
import { resolveDesktopUpdateChannel } from '../../domain/rules/UpdatesRules'

/** 构建写入安装包的固定通道；开发构建为 stable。 */
export const InstalledDesktopUpdateChannel = resolveDesktopUpdateChannel(
  EmbeddedDesktopUpdateChannel
)

/** 注入原生更新器与安装身份，更新服务只借用账号的发布源接口。 */
export function assembleUpdates(releases: SoftwareReleaseSource): DesktopUpdateServiceApi {
  return new DesktopUpdateService({
    releases,
    updater: electronUpdater.autoUpdater,
    channel: InstalledDesktopUpdateChannel,
    currentVersion: app.getVersion(),
    isPackaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
  })
}
