import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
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
  /** 会话声明/切换后的当前工作区身份；可选——外部 stub 缺失时空间判定回退运行态推断。 */
  getActiveWorkspaceSpace?: () => WorkspaceSpaceKind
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
  /** 输出禁止 page-out、始终内联（发现/索引类工具，如 tool_map）。 */
  outputInline?: boolean
  /** 运行依赖不存在时从工具发现层彻底移除，而不是展示为不可用。 */
  hideWhenUnavailable?: boolean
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
