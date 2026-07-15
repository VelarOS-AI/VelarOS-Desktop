const PackagedAppDisplayName = 'VelarOS Desktop'
const DevelopmentAppDisplayName = 'VelarOS Desktop Dev'

/**
 * 开发版必须使用独立应用名：Electron 会据此生成 macOS Keychain 的
 * `<app name> Safe Storage` 服务名。若与正式版共用，未签名 Electron.app
 * 创建的固定 cdhash ACL 会让正式签名包在每次读取密钥时触发系统授权弹窗。
 */
export function resolveAppDisplayName(isPackaged: boolean): string {
  return isPackaged ? PackagedAppDisplayName : DevelopmentAppDisplayName
}
