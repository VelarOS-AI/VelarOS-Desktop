export type AppResourcePluginId = 'codegraph' | 'markitdown' | 'cloakbrowser'

export type AppResourcePluginCategory = 'code-intelligence' | 'document' | 'browser'

export type AppResourcePluginStatus = 'available' | 'fallback' | 'missing'

export type AppResourcePluginInstallSource =
  | 'app-resource'
  | 'node-package'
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

export interface AppResourcePluginRecord {
  id: AppResourcePluginId
  category: AppResourcePluginCategory
  status: AppResourcePluginStatus
  installed: boolean
  installSource: AppResourcePluginInstallSource
  canInstall: boolean
  fallbackAvailable: boolean
  fallbackReason?: string
  missingReason?: string
  runtime?: AppResourcePluginRuntime
  capabilities: AppResourcePluginCapability[]
}

export interface AppResourcePluginCatalog {
  generatedAt: number
  plugins: AppResourcePluginRecord[]
}
