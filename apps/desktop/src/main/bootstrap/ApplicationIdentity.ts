import type { DesktopUpdateChannel } from '@velaros/ipc'
import type { ExternalAgentBridgeAppEdition } from '@velaros/ipc'

const PackagedAppDisplayName = 'VelarOS Desktop'
const DevelopmentAppDisplayName = 'VelarOS Desktop Dev'

export type ApplicationIconVariant = 'production' | 'development'

/**
 * 开发版必须使用独立应用名：Electron 会据此生成 macOS Keychain 的
 * `<app name> Safe Storage` 服务名。若与正式版共用，未签名 Electron.app
 * 创建的固定 cdhash ACL 会让正式签名包在每次读取密钥时触发系统授权弹窗。
 */
export function resolveAppDisplayName(isPackaged: boolean): string {
  return isPackaged ? PackagedAppDisplayName : DevelopmentAppDisplayName
}

/** 未打包开发进程使用带 DEV 标记的图标；正式安装包始终保留纯品牌图标。 */
export function resolveApplicationIconVariant(isPackaged: boolean): ApplicationIconVariant {
  return isPackaged ? 'production' : 'development'
}

/** 网页桥需要显示实际构建身份，开发态优先于本地默认的 stable 通道。 */
export function resolveApplicationEdition(
  isPackaged: boolean,
  updateChannel: DesktopUpdateChannel
): ExternalAgentBridgeAppEdition {
  if (!isPackaged) return 'development'
  return updateChannel === 'canary' ? 'preview' : 'stable'
}
