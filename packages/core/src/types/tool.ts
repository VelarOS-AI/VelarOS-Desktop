export type ToolPermission =
  | 'fs:read'
  | 'fs:write'
  | 'process:exec'
  | 'process:exec:unsafe'
  | 'system:open'
  | 'system:app'
  | 'workspace:root'
  | 'screen:capture'
  | 'window:track'
  | 'input:control'
  | 'network'
  | 'memory:read'
  | 'memory:write'

export type ToolCategoryId =
  | 'general'
  | 'web'
  | 'browser'
  | 'memory'
  | 'knowledge'
  | 'office'
  | 'system-control'
  /** 虚拟总开关：在 enable_tool_categories 中展开为 workspace-inspect / edit / execute。 */
  | 'workspace'
  | 'workspace-inspect'
  | 'workspace-edit'
  | 'workspace-execute'

export type ToolAvailabilityScope = 'enabled' | 'all'

export type ToolProviderKind =
  | 'builtin'
  | 'mcp'
  | 'browser'
  | 'app-connector'
  | 'project-local'
  | 'plugin'

export interface ToolProviderDescriptor {
  id: string
  kind: ToolProviderKind
  label: string
  enabled: boolean
  toolCount: number
}

export interface ToolCategoryDefinition {
  id: ToolCategoryId
  label: string
  description: string
  defaultEnabled: boolean
  requiresExplicitEnable: boolean
}

export interface ToolDescriptor {
  descriptorId?: string
  name: string
  description: string
  permissions: ToolPermission[]
  categoryId: ToolCategoryId
  systemEnabled: boolean
  providerId?: string
  providerKind?: ToolProviderKind
  registrationStatus?: 'active' | 'overridden'
  overriddenByProviderId?: string
  overriddenByProviderKind?: ToolProviderKind
}

export interface ToolCategoryOverview {
  category: ToolCategoryDefinition
  enabled: boolean
  tools: ToolDescriptor[]
}

export interface ToolOverview {
  enabledCategories: ToolCategoryId[]
  disabledToolNames: string[]
  providers: ToolProviderDescriptor[]
  categories: ToolCategoryOverview[]
  totalTools: number
}

export interface CapabilityAutoApprovalNotice {
  id: string
  categories: ToolCategoryId[]
  promptFeatures: string[]
  reason: string
  message: string
  approvedAt: number
}

export interface CapabilityAutoApprovalNoticeBlock {
  type: 'capability-auto-approval'
  notice: CapabilityAutoApprovalNotice
}
