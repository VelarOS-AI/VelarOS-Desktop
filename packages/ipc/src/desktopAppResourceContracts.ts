/** Desktop 应用资源产品契约。 */

/**
 * 可从 VelarOS 插件源下载的外置开源项目闭集。
 *
 * 插件是成熟外置项目，VelarOS 只提供接入与下载安装能力；灵活的社区/官方自定义扩展属于
 * Mod。AirJelly Injector 是 AirJelly 在本机自行安装的私有插件，不进入远端目录；网页 Agent
 * 桥属于随包 Mod，也不进入这里。
 */
export type AppResourcePluginId =
  | 'codegraph'
  | 'markitdown'
  | 'computeruse'
  | 'whisper'

export type AppResourcePluginCategory =
  | 'development-code'
  | 'document'
  | 'desktop-control'
  | 'speech'

export type AppResourcePluginStatus = 'available' | 'disabled' | 'fallback' | 'missing'

export type AppResourcePluginInstallSource =
  | 'app-resource'
  | 'node-package'
  | 'user-data'
  | 'not-installed'

export type AppResourcePluginCapabilityStatus = 'available' | 'fallback' | 'disabled'

export interface AppResourcePluginRuntime {
  packageRoot?: string
  command?: string
  moduleEntry?: string
  version?: string
}

export interface AppResourcePluginCapability {
  id: string
  status: AppResourcePluginCapabilityStatus
  reason?: string
}

export type AppResourcePluginInstallPhase =
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'activating'
  | 'failed'

export interface AppResourcePluginInstallState {
  phase: AppResourcePluginInstallPhase
  /** 0-100，仅 downloading 且已知总大小时存在。 */
  percent?: number
  error?: string
}

export interface AppResourcePluginRecord {
  id: AppResourcePluginId
  category: AppResourcePluginCategory
  status: AppResourcePluginStatus
  installed: boolean
  /** 已安装时是否被用户启用；未安装恒为 false。 */
  enabled: boolean
  installSource: AppResourcePluginInstallSource
  canInstall: boolean
  fallbackAvailable: boolean
  fallbackReason?: string
  missingReason?: string
  publisher: string
  /** 上游开源项目主页。 */
  upstreamUrl?: string
  install?: AppResourcePluginInstallState
  runtime?: AppResourcePluginRuntime
  capabilities: AppResourcePluginCapability[]
}

export interface AppResourcePluginCatalog {
  generatedAt: number
  plugins: AppResourcePluginRecord[]
}
