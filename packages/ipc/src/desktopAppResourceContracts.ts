/** Desktop 应用资源产品契约。 */

/**
 * 资源插件 id —— **闭集**（蓝图 §8.4 的开放化排在 M2c，那之前这里不预支）。
 *
 * 曾经这里改成过 `string`，理由写作「开放注册表」。但机制一格没动：目录仍是写死的 7 条
 * descriptor，每个插件还各需要一个注入的 resolver，没有 descriptor 与 resolver 的 id 在目录里
 * **根本不存在**。于是「开放化」的全部内容就是把 union 拆成 string——换不来任何新 id 的可能，
 * 却把编译器的穷举检查扔了：以后新增一个随包插件忘了补文案 / 类别，TypeScript 不再报错，
 * 只在运行时 `PluginDescriptors[id]` 拿到 undefined 后炸在 describePlugin 里。
 *
 * 真开放化要连着 descriptor / resolver 注册式改造 + 落盘换成 mod 唯一安装器一起做（M2c）。
 * 在那之前恢复闭集，把穷举保护拿回来。
 */
export type AppResourcePluginId = BundledAppResourcePluginId

/** 随包资源插件 id 闭集（描述符 / 目录 / 文案映射对这批保持穷举）。 */
// cloakbrowser 已从本闭集移除：它不再是「装了才有」的资源插件，而是随应用包内置的浏览器
// 运行时（extraResources），可用性挂 velaros.browser mod 的激活态，不进插件目录。
export type BundledAppResourcePluginId =
  | 'codegraph'
  | 'markitdown'
  | 'computeruse'
  | 'whisper'
  | 'web-agent-bridge'
  | 'airjelly-injector'

export type AppResourcePluginCategory =
  | 'development-code'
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
