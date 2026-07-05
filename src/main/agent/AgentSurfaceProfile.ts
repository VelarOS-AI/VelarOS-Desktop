import { getToolCategoriesForPromptFeatures } from '@velaros/core/constants/promptFeatures'
import {
  DefaultResidentToolCategories,
} from '@velaros/core/constants/toolCategories'
import {
  canUseToolCategoryInSpace,
  filterToolCategoriesForSpace,
  getDefaultToolCategoriesForSpace,
  WorkspaceBundleMemberIds,
} from '@velaros/core/constants/toolSpacePolicy'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  ChatPromptFeatureId,
  ToolCategoryId,
} from '@velaros/core/types'
import { optionalWhenLazy } from '@velaros/core/utils/optionalWhen'

/**
 * 智能体场景（Surface）配置与运行期策略。
 *
 * 场景配置把「聊天 / 记忆管理 / 工作台 / 开发控制台 / 浏览器控制」等入口
 * 的差异收敛成显式配置：工具白名单、上下文采集、记忆自治、模型模式等。
 * 智能体宿主在每次流式执行开始时解析场景并派生运行策略，再交给编码会话追踪器。
 */
type AgentPromptProfileId =
  | 'chat-default'
  | 'memory-management'
  | 'workbench-coding'
  | 'dev-workbench-supervision'
  | 'browser-control'

type AgentContextCollectorId =
  | 'chat-history'
  | 'memory-page-state'
  | 'workbench-project'
  | 'dev-workbench-run'
  | 'browser-page-state'

interface AgentSurfaceToolPolicy {
  baseCategories: readonly ToolCategoryId[]
  allowedCategories?: readonly ToolCategoryId[]
  includeWorkspaceBundleWhenActive: boolean
  includeMemoryWhenAutoEnabled: boolean
  includePromptFeatureCategories: boolean
  restoreApprovedCategories: boolean
}

interface AgentSurfaceContextPolicy {
  collectors: readonly AgentContextCollectorId[]
  includeCodingSignals: boolean
  includeWorkspaceSignals: boolean
  includeBrowserSignals: boolean
}

interface AgentSurfaceMemoryPolicy {
  allowAutoRecall: boolean
  allowAutoWrite: boolean
  allowArchive: boolean
}

interface AgentSurfaceUnsupportedBehavior {
  message: string
}

interface AgentSurfaceProfile {
  id: AgentSurfaceId
  label: string
  sessionNamespace: string
  defaultPromptProfile: AgentPromptProfileId
  toolPolicy: AgentSurfaceToolPolicy
  contextPolicy: AgentSurfaceContextPolicy
  memoryPolicy: AgentSurfaceMemoryPolicy
  unsupportedBehavior: AgentSurfaceUnsupportedBehavior
}

interface ResolveAgentSurfaceInput {
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  developerContext?: LooseOptional<AgentDeveloperContext>
}

interface DeriveSurfaceRunPolicyInput {
  profile: AgentSurfaceProfile
  hasProjectWorkspace: boolean
  browserModeActive?: boolean
  /** 成员会话声明的固定工作区 space（一 session = 一工作区）；有值时优先于运行态推断。 */
  declaredSpace?: LooseOptional<WorkspaceSpaceKind>
  promptFeatures: readonly ChatPromptFeatureId[]
  previousApprovedCategories: readonly ToolCategoryId[]
  autoMemoryEnabled: boolean
}

interface DerivedAgentSurfaceRunPolicy {
  initialToolCategories: ToolCategoryId[]
  initialActiveToolCategories: ToolCategoryId[]
  initialPromptFeatures: ChatPromptFeatureId[]
  restoredApprovedCategories: ToolCategoryId[]
  allowedToolCategories?: ToolCategoryId[]
  memoryAutonomyEnabled: boolean
  shouldCollectCodingContext: boolean
}

const ChatLikeToolPolicy: AgentSurfaceToolPolicy = {
  baseCategories: [...DefaultResidentToolCategories],
  includeWorkspaceBundleWhenActive: true,
  includeMemoryWhenAutoEnabled: true,
  includePromptFeatureCategories: true,
  restoreApprovedCategories: true,
}

const ChatLikeContextPolicy: AgentSurfaceContextPolicy = {
  collectors: ['chat-history'],
  includeCodingSignals: true,
  includeWorkspaceSignals: true,
  includeBrowserSignals: true,
}

const ChatLikeMemoryPolicy: AgentSurfaceMemoryPolicy = {
  allowAutoRecall: true,
  allowAutoWrite: true,
  allowArchive: false,
}

const AgentSurfaceProfiles: Record<AgentSurfaceId, AgentSurfaceProfile> = {
  chat: {
    id: 'chat',
    label: '聊天',
    sessionNamespace: 'chat',
    defaultPromptProfile: 'chat-default',
    toolPolicy: ChatLikeToolPolicy,
    contextPolicy: ChatLikeContextPolicy,
    memoryPolicy: ChatLikeMemoryPolicy,
    unsupportedBehavior: {
      message: '当前聊天场景支持完整 AI 能力。',
    },
  },
  'memory-manager': {
    id: 'memory-manager',
    label: '记忆管理',
    sessionNamespace: 'memory-manager',
    defaultPromptProfile: 'memory-management',
    toolPolicy: {
      baseCategories: ['memory'],
      allowedCategories: ['memory'],
      includeWorkspaceBundleWhenActive: false,
      includeMemoryWhenAutoEnabled: false,
      includePromptFeatureCategories: false,
      restoreApprovedCategories: false,
    },
    contextPolicy: {
      collectors: ['memory-page-state'],
      includeCodingSignals: false,
      includeWorkspaceSignals: false,
      includeBrowserSignals: false,
    },
    memoryPolicy: {
      allowAutoRecall: false,
      allowAutoWrite: false,
      allowArchive: true,
    },
    unsupportedBehavior: {
      message: '当前记忆管理场景只支持检索、读取、保存、合并和归档记忆。',
    },
  },
  'workbench-ai': {
    id: 'workbench-ai',
    label: '工作台 AI',
    sessionNamespace: 'workbench-ai',
    defaultPromptProfile: 'workbench-coding',
    toolPolicy: {
      baseCategories: ['general', ...WorkspaceBundleMemberIds, 'code-intelligence', 'memory'],
      allowedCategories: [
        'general',
        ...WorkspaceBundleMemberIds,
        'code-intelligence',
        'memory',
        'knowledge',
      ],
      includeWorkspaceBundleWhenActive: false,
      includeMemoryWhenAutoEnabled: false,
      includePromptFeatureCategories: false,
      restoreApprovedCategories: true,
    },
    contextPolicy: {
      collectors: ['workbench-project'],
      includeCodingSignals: true,
      includeWorkspaceSignals: true,
      includeBrowserSignals: false,
    },
    memoryPolicy: ChatLikeMemoryPolicy,
    unsupportedBehavior: {
      message: '当前 Workbench AI 场景只支持当前项目内的理解、编辑、运行和验证。',
    },
  },
  'dev-workbench': {
    id: 'dev-workbench',
    label: '开发控制台',
    sessionNamespace: 'dev-workbench',
    defaultPromptProfile: 'dev-workbench-supervision',
    toolPolicy: ChatLikeToolPolicy,
    contextPolicy: {
      collectors: ['dev-workbench-run'],
      includeCodingSignals: true,
      includeWorkspaceSignals: true,
      includeBrowserSignals: true,
    },
    memoryPolicy: ChatLikeMemoryPolicy,
    unsupportedBehavior: {
      message: '当前开发控制台场景用于可审计地观察和驱动内部 AI。',
    },
  },
  'browser-control': {
    id: 'browser-control',
    label: '浏览器控制',
    sessionNamespace: 'browser-control',
    defaultPromptProfile: 'browser-control',
    toolPolicy: {
      baseCategories: ['browser'],
      allowedCategories: ['browser'],
      includeWorkspaceBundleWhenActive: false,
      includeMemoryWhenAutoEnabled: false,
      includePromptFeatureCategories: false,
      restoreApprovedCategories: false,
    },
    contextPolicy: {
      collectors: ['browser-page-state'],
      includeCodingSignals: false,
      includeWorkspaceSignals: false,
      includeBrowserSignals: true,
    },
    memoryPolicy: {
      allowAutoRecall: false,
      allowAutoWrite: false,
      allowArchive: false,
    },
    unsupportedBehavior: {
      message: '当前浏览器控制场景只支持受控网页观察和操作。',
    },
  },
}

function resolveAgentSurfaceId(input: ResolveAgentSurfaceInput): AgentSurfaceId {
  // 新入口优先读 agentSurfaceId；developerContext 仅作迁移期回退。
  if (input.agentSurfaceId) return input.agentSurfaceId

  switch (input.developerContext) {
    case 'memory-manager':
      return 'memory-manager'
    case 'dev-workbench':
      return 'dev-workbench'
    default:
      return 'chat'
  }
}

function uniqueToolCategories(categories: readonly ToolCategoryId[]): ToolCategoryId[] {
  return [...new Set(categories)]
}

function isCategoryAllowed(
  categoryId: ToolCategoryId,
  allowedCategories: LooseOptional<readonly ToolCategoryId[]>
): boolean {
  return !allowedCategories || allowedCategories.includes(categoryId)
}

function resolveActiveWorkspaceSpace(input: {
  browserModeActive: boolean
  hasProjectWorkspace: boolean
  declaredSpace?: LooseOptional<WorkspaceSpaceKind>
}): WorkspaceSpaceKind {
  // 声明式优先：成员会话的 space 创建即固定，是事实而非推断；
  // 运行态推断只作为无声明请求（子 agent、旧调用方）的回退。
  if (input.declaredSpace) return input.declaredSpace
  if (input.browserModeActive) return WorkspaceSpaceKind.Browser
  if (input.hasProjectWorkspace) return WorkspaceSpaceKind.Project

  return WorkspaceSpaceKind.System
}

function resolveActiveWorkspaceSpaceCategories(input: {
  activeSpace: WorkspaceSpaceKind
  includeWorkspaceBundleWhenActive: boolean
}): readonly ToolCategoryId[] {
  if (!input.includeWorkspaceBundleWhenActive) return []
  return getDefaultToolCategoriesForSpace(input.activeSpace, { includeShared: false })
}

function deriveAgentSurfaceRunPolicy({
  profile,
  hasProjectWorkspace,
  browserModeActive = false,
  declaredSpace,
  promptFeatures,
  previousApprovedCategories,
  autoMemoryEnabled,
}: DeriveSurfaceRunPolicyInput): DerivedAgentSurfaceRunPolicy {
  const allowedCategories = profile.toolPolicy.allowedCategories
  const memoryAutonomyEnabled =
    profile.memoryPolicy.allowAutoWrite && autoMemoryEnabled
  const initialPromptFeatures = profile.toolPolicy.includePromptFeatureCategories
    ? [...promptFeatures]
    : []
  const activeSpace = resolveActiveWorkspaceSpace({
    browserModeActive,
    hasProjectWorkspace,
    declaredSpace,
  })
  const toolSpaceState = {
    activeSpace,
    // 声明式 Project 空间即事实：activeSpace 已由 declaredSpace/推断裁定为 Project。
    // 工作区根在工具调用时按执行根重新解析；但异步队列会丢失 runWithRootOverride 的
    // AsyncLocalStorage 作用域，令 hasActiveProjectRoot 在策略推导期误报 false，
    // 进而把 requiresProjectRoot 的工作区类别(inspect/edit/execute)全部过滤掉。
    // 类别可用性以 activeSpace 为准，与隔离检查(isToolCategoryHiddenByWorkspaceIsolation)
    // 及 getDefaultToolCategoriesForSpace 的判定保持一致。
    hasProjectWorkspace: hasProjectWorkspace || activeSpace === WorkspaceSpaceKind.Project,
  }
  const isCategoryAvailableForRun = (categoryId: ToolCategoryId): boolean =>
    isCategoryAllowed(categoryId, allowedCategories) &&
    canUseToolCategoryInSpace(categoryId, toolSpaceState).allowed
  const activeWorkspaceSpaceCategories = resolveActiveWorkspaceSpaceCategories({
    activeSpace,
    includeWorkspaceBundleWhenActive: profile.toolPolicy.includeWorkspaceBundleWhenActive,
  })
  const promptFeatureCategories = profile.toolPolicy.includePromptFeatureCategories
    ? filterToolCategoriesForSpace(
        getToolCategoriesForPromptFeatures(initialPromptFeatures),
        toolSpaceState
      )
    : []
  // 跨轮次恢复用户已批准的工具类别（例如 office），但仍在场景白名单内。
  const restoredApprovedCategories = profile.toolPolicy.restoreApprovedCategories
    ? previousApprovedCategories.filter(isCategoryAvailableForRun)
    : []
  const initialToolCategories = uniqueToolCategories(
    [
      ...profile.toolPolicy.baseCategories,
      ...activeWorkspaceSpaceCategories,
      ...(profile.toolPolicy.includeMemoryWhenAutoEnabled && memoryAutonomyEnabled
        ? (['memory'] as const)
        : []),
      ...promptFeatureCategories,
      ...restoredApprovedCategories,
    ].filter(isCategoryAvailableForRun)
  )
  // active 是「本轮默认可见」子集。三个工作区统一理念：**当前空间自己的空间级工具默认全部
  // 激活+常驻**（系统=system-control / 项目=inspect+edit+execute / 浏览器=browser），
  // 其他空间的工具由 canUseToolCategoryInSpace 的隔离判定挡在 enabled 之外、根本不可见。
  // 不再按用户话术意图临时开 edit/execute——那会逼模型每步先 tool_map/tool_replace 换入，
  // 也与「自己空间常用工具常驻」的产品定义相悖。预算不够时的收敛交给下游 exposure 层。
  const initialActiveToolCategories = uniqueToolCategories(
    [
      ...profile.toolPolicy.baseCategories,
      ...activeWorkspaceSpaceCategories,
      ...(profile.toolPolicy.includeMemoryWhenAutoEnabled && memoryAutonomyEnabled
        ? (['memory'] as const)
        : []),
      ...promptFeatureCategories,
    ].filter(
      (categoryId) =>
        isCategoryAvailableForRun(categoryId) &&
        initialToolCategories.includes(categoryId)
    )
  )

  return {
    initialToolCategories,
    initialActiveToolCategories,
    initialPromptFeatures,
    restoredApprovedCategories,
    allowedToolCategories: optionalWhenLazy(allowedCategories, () => [...allowedCategories!]),
    memoryAutonomyEnabled,
    shouldCollectCodingContext:
      profile.contextPolicy.includeCodingSignals &&
      profile.contextPolicy.includeWorkspaceSignals &&
      hasProjectWorkspace &&
      !browserModeActive,
  }
}

/** 统一解析各个 AI 场景的配置，并派生运行期策略。 */
class AgentSurfaceRegistry {
  /** 根据显式场景 id 或迁移期 developerContext 解析场景配置。 */
  public static resolve(input: ResolveAgentSurfaceInput): AgentSurfaceProfile {
    return AgentSurfaceProfiles[resolveAgentSurfaceId(input)]
  }

  /** 将场景配置、项目状态和会话状态合成为单次运行策略。 */
  public static deriveRunPolicy(input: DeriveSurfaceRunPolicyInput): DerivedAgentSurfaceRunPolicy {
    return deriveAgentSurfaceRunPolicy(input)
  }

  public static get profiles(): Readonly<Record<AgentSurfaceId, AgentSurfaceProfile>> {
    return AgentSurfaceProfiles
  }
}

export {
  type AgentSurfaceProfile,
  AgentSurfaceRegistry,
  type DerivedAgentSurfaceRunPolicy,
}
