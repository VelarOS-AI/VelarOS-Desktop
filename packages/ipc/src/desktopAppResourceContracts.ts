/** Desktop-owned product contracts extracted from Kernel Core 0.3. */

/**
 * 资源插件 id —— **开放注册表**（蓝图 §8.4：固定 7 id 闭集 → 开放化）。
 *
 * 类型层不再枚举闭集：任何形态合法的 id 都可作为注册表键（市场驱动的新插件不必改这个联合）。
 * 随包已知的那批见 {@link BundledAppResourcePluginId}；描述符 / 目录 / 文案映射对**已知子集**保持
 * 穷举（`Record<BundledAppResourcePluginId, …>`），故旧 7 id 仍逐一可解析。
 */
export type AppResourcePluginId = string

/** 随包已知的资源插件 id（描述符 / 目录 / 文案映射对这批保持穷举；开放注册表的已知子集）。 */
export type BundledAppResourcePluginId =
  | 'codegraph'
  | 'markitdown'
  | 'cloakbrowser'
  | 'computeruse'
  | 'whisper'
  | 'web-agent-bridge'
  | 'airjelly-injector'

export type AppResourcePluginCategory =
  | 'code-intelligence'
  | 'document'
  | 'browser'
  | 'desktop-control'
  | 'speech'
  | 'internal-connector'

export type AppResourcePluginAudience = 'public' | 'official' | 'authorized'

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
  audience: AppResourcePluginAudience
  publisher: string
  /** 上游开源项目主页；内部官方插件没有公开上游。 */
  upstreamUrl?: string
  install?: AppResourcePluginInstallState
  runtime?: AppResourcePluginRuntime
  capabilities: AppResourcePluginCapability[]
}

export interface AppResourcePluginCatalog {
  generatedAt: number
  plugins: AppResourcePluginRecord[]
}
