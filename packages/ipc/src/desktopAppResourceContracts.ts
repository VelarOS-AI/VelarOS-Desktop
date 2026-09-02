/** Desktop 应用资源产品契约。 */

/**
 * 可从 VelarOS 插件源下载的重型外置运行时闭集。
 *
 * 插件承载原生库、大型 SDK、浏览器扩展或外部软件运行时；轻量功能装配与贡献轴仍属于 Mod。
 */
export type AppResourcePluginId =
  | 'codegraph'
  | 'markitdown'
  | 'computeruse'
  | 'whisper'
  | 'lancedb'
  | 'claude-agent'
  | 'codex-agent'
  | 'chatgpt'

export type AppResourcePluginCategory =
  'development-code' | 'document' | 'desktop-control' | 'speech' | 'memory' | 'external-agent'

export type AppResourcePluginStatus = 'available' | 'disabled' | 'fallback' | 'missing'

export type AppResourcePluginInstallSource =
  'app-resource' | 'node-package' | 'user-data' | 'not-installed'

export type AppResourcePluginCapabilityStatus = 'available' | 'fallback' | 'disabled'

/** 插件启用后向 Desktop 注册的 macOS/Windows 系统权限入口。 */
export type AppResourcePluginSystemPermission =
  'microphone' | 'screenRecording' | 'accessibility' | 'notification'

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
  'downloading' | 'verifying' | 'extracting' | 'activating' | 'failed'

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
  /** 由插件目录唯一声明；仅 available 插件会把这些权限注册到设置页。 */
  systemPermissions: AppResourcePluginSystemPermission[]
}

export interface AppResourcePluginCatalog {
  generatedAt: number
  plugins: AppResourcePluginRecord[]
}
