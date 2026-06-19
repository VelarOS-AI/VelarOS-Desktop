import type {
  AgentRoleId,
  ChatPromptFeatureId,
  ToolCapabilitySchema,
  ToolCategoryId,
  ToolExposurePolicy,
  ToolPermission,
  ToolProviderKind,
  ToolRole,
  ToolSurfaceProfileId,
} from '@velaros/core/types'

interface ToolRegistryCodingSession {
  isToolCategoryAllowed: (categoryId: ToolCategoryId) => boolean
  hasToolCategoryAccess(categoryId: ToolCategoryId): boolean
  hasActiveToolCategoryAccess: (categoryId: ToolCategoryId) => boolean
  hasPromptFeatureAccess: (feature: ChatPromptFeatureId) => boolean
  getToolSurfaceProfile: () => ToolSurfaceProfileId
}

interface ToolRegistryContext {
  role: {
    id: AgentRoleId
  }
  grantedPermissions: ReadonlySet<ToolPermission>
  codingSession: ToolRegistryCodingSession
  isBrowserModeActive(): boolean
  hasWorkspaceRoot(): boolean
  isToolSystemEnabled(toolName: string): boolean
}

interface RegistryTool<TContext extends ToolRegistryContext = ToolRegistryContext> {
  description: string
  role?: ToolRole
  permissions: ToolPermission[]
  capabilities?: ToolCapabilitySchema
  exposure?: ToolExposurePolicy
  isAvailable?: (ctx: TContext) => boolean
}

interface RegisteredTool<TTool extends RegistryTool<any> = RegistryTool<any>> {
  descriptorId?: string
  registrationSignature?: string
  categoryId: ToolCategoryId
  providerId?: string
  providerKind?: ToolProviderKind
  registrationStatus?: 'active' | 'overridden'
  overriddenByProviderId?: string
  overriddenByProviderKind?: ToolProviderKind
  tool: TTool
}

export type { RegisteredTool, RegistryTool, ToolRegistryCodingSession, ToolRegistryContext }
