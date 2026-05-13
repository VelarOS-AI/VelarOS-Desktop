import type {
  AgentRoleId,
  ChatPromptFeatureId,
  ToolCategoryId,
  ToolPermission,
  ToolProviderKind,
} from '@velaros/core/types'

interface ToolRegistryCodingSession {
  hasToolCategoryAccess(categoryId: ToolCategoryId): boolean
  hasPromptFeatureAccess?: (feature: ChatPromptFeatureId) => boolean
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
  permissions: ToolPermission[]
  isAvailable?: (ctx: TContext) => boolean
}

interface RegisteredTool<TTool extends RegistryTool<any> = RegistryTool<any>> {
  descriptorId?: string
  categoryId: ToolCategoryId
  providerId?: string
  providerKind?: ToolProviderKind
  registrationStatus?: 'active' | 'overridden'
  overriddenByProviderId?: string
  overriddenByProviderKind?: ToolProviderKind
  tool: TTool
}

export type {
  RegisteredTool,
  RegistryTool,
  ToolRegistryCodingSession,
  ToolRegistryContext,
}
