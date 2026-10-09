/** 插件是完整安装单元；内部 Skill 按聊天选择加载。 */
export type PluginPermissionId = 'screen-recording' | 'accessibility'

export interface DesktopPluginManifest {
  readonly schemaVersion: 1
  readonly id: string
  readonly version: string
  readonly name: string
  readonly description: string
  readonly runtime: 'markitdown'
  readonly skills: readonly string[]
  readonly permissions: readonly PluginPermissionId[]
}

export interface DesktopPlugin extends DesktopPluginManifest {
  readonly installedVersion?: string
  readonly enabled: boolean
}

export interface DesktopPluginInstallRequest {
  readonly id: string
  readonly requestId: string
}

export interface PluginPermissionStatus {
  readonly id: PluginPermissionId
  readonly status: 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown'
  readonly plugins: readonly string[]
  readonly canRequest: boolean
}
