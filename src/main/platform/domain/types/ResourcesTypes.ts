import type {
  AppResourcePluginCategory,
  AppResourcePluginId,
  AppResourcePluginRuntime,
  AppResourcePluginSystemPermission,
} from '@velaros/ipc'

/** 产品资源目录的静态描述。 */
export interface AppResourcePluginDescriptor {
  id: AppResourcePluginId
  category: AppResourcePluginCategory
  upstreamUrl: string
  publisher: string
  /** 安装并启用后点亮的增强能力。 */
  enhancedCapabilities: string[]
  /** 缺失/停用时顶上的兜底能力；没有则功能整体禁用。 */
  fallbackCapability?: string
  fallbackReason?: string
  missingReason: string
  /** 插件启用后才注册；设置页按 id 合并重复权限。 */
  systemPermissions?: readonly AppResourcePluginSystemPermission[]
}

/** 已验证的当前平台下载产物。 */
export interface PluginArtifact {
  file: string
  sha256: string
  size: number
  version: string
  url: URL
}

/** 定位器确认已安装的资源必须带物理包目录。 */
export interface InstalledAppResourceRuntime extends AppResourcePluginRuntime {
  packageRoot: string
}

/** 已安装的 SDK 或原生库模块。 */
export interface ModulePluginRuntimeSpec {
  packageRoot: string
  moduleEntry: string
  command?: string
  version: string
}

/** ChatGPT 插件内的匹配版本扩展。 */
export interface ChatGptPluginRuntimeSpec {
  packageRoot: string
  extensionRoot: string
  version: string
}

/** 本机语音转录 CLI 和模型文件。 */
export interface WhisperRuntimeSpec {
  command: string
  modelPath: string
  packageRoot: string
  version: string
}
