/** 旧发行清单与原生权限适配合同；产品安装和聊天选择统一由 Feature 持有。 */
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

export interface PluginPermissionStatus {
  readonly id: PluginPermissionId
  readonly status: 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown'
  readonly plugins: readonly string[]
  readonly canRequest: boolean
}
