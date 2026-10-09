import type { DesktopPluginManifest } from '@velaros/ipc'

/** 文件代次固定资源，activation 固定每次启用的授权身份。 */
export interface InstalledPluginRecord {
  readonly manifest: DesktopPluginManifest
  readonly generation: string
  readonly activation: string
  readonly enabled: boolean
}
