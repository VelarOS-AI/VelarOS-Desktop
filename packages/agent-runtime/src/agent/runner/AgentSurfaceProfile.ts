import {
  filterPromptFeaturesForWorkspace,
  getToolCategoriesForPromptFeatures,
} from '@velaros/core/constants/promptFeatures'
import {
  AllToolCategories,
  DefaultResidentToolCategories,
} from '@velaros/core/constants/toolCategories'
import {
  canUseToolCategoryInSpace,
  filterToolCategoriesForSpace,
  getDefaultToolCategoriesForSpace,
  WorkspaceBundleMemberIds,
} from '@velaros/core/constants/toolSpacePolicy'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { getSpaceDescriptor } from '@velaros/core/spaces/spaceDescriptors'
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
 * 场景配置把「聊天 / 工作台 / 浏览器控制」等入口
 * 的差异收敛成显式配置：工具白名单、上下文采集、记忆自治、模型模式等。
 * 智能体宿主在每次流式执行开始时解析场景并派生运行策略，再交给编码会话追踪器。
 */
type AgentPromptProfileId = 'chat-default' | 'workbench-coding' | 'browser-control'

type AgentContextCollectorId = 'chat-history' | 'workbench-project' | 'browser-page-state'

interface AgentSurfaceToolPolicy {
  baseCategories: readonly ToolCategoryId[]
  allowedCategories?: readonly ToolCategoryId[]
  includeWorkspaceBundleWhenActive: boolean
  includeMemoryWhenAutoEnabled: boolean
  includePromptFeatureCategories: boolean
  restoreApprovedCategories: boolean
  /** 允许同一主 Agent 执行在互斥工作区身份之间切换。 */
  allowRuntimeWorkspaceSwitching?: boolean
  /** 仅对当前 surface 隐藏的工具名。 */
  hiddenToolNames?: readonly string[]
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

interface AgentSurfaceCollaborationPolicy {
  /** 是否装配 dispatchSubAgent/query 等子 Agent 执行入口。 */
  allowSubAgents: boolean
  /** 是否为本轮创建 workspace crew runtime、lane 和浏览器租约。 */
  allowWorkspaceCrew: boolean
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
  collaborationPolicy: AgentSurfaceCollaborationPolicy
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
  activeSpace: WorkspaceSpaceKind
  initialToolCategories: ToolCategoryId[]
  initialActiveToolCategories: ToolCategoryId[]
  initialPromptFeatures: ChatPromptFeatureId[]
  restoredApprovedCategories: ToolCategoryId[]
  allowedToolCategories?: ToolCategoryId[]
  memoryAutonomyEnabled: boolean
  shouldCollectCodingContext: boolean
  allowSubAgents: boolean
  allowWorkspaceCrew: boolean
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
    collaborationPolicy: {
      allowSubAgents: true,
      allowWorkspaceCrew: true,
    },
    unsupportedBehavior: {
      message: '当前聊天场景支持完整 AI 能力。',
    },
  },
  'workbench-ai': {
    id: 'workbench-ai',
    label: '工作台 AI',
    sessionNamespace: 'workbench-ai',
    defaultPromptProfile: 'workbench-coding',
    toolPolicy: {
      baseCategories: ['general', ...WorkspaceBundleMemberIds, 'code-intelligence', 'memory'],
      allowedCategories: AllToolCategories,
      includeWorkspaceBundleWhenActive: false,
      includeMemoryWhenAutoEnabled: false,
      includePromptFeatureCategories: true,
      restoreApprovedCategories: true,
      allowRuntimeWorkspaceSwitching: true,
    },
    contextPolicy: {
      collectors: ['workbench-project'],
      includeCodingSignals: true,
      includeWorkspaceSignals: true,
      includeBrowserSignals: true,
    },
    memoryPolicy: ChatLikeMemoryPolicy,
    collaborationPolicy: {
      allowSubAgents: true,
      allowWorkspaceCrew: true,
    },
    unsupportedBehavior: {
      message: '当前 Workbench AI 可在互斥的项目、系统与浏览器工作区身份间切换。',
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
      hiddenToolNames: ['dispatch_agent', 'run_agent_workflow'],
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
    collaborationPolicy: {
      allowSubAgents: false,
      allowWorkspaceCrew: false,
    },
    unsupportedBehavior: {
      message: '当前浏览器控制场景只支持受控网页观察和操作。',
    },
  },
  'scheduled-task': {
    id: 'scheduled-task',
    label: '后台定时任务',
    sessionNamespace: 'scheduled-task',
    defaultPromptProfile: 'chat-default',
    toolPolicy: {
      baseCategories: ['general'],
      allowedCategories: [
        'general',
        'web',
        'browser',
        'office',
        'system-control',
        'workspace-inspect',
        'workspace-edit',
        'workspace-execute',
      ],
      includeWorkspaceBundleWhenActive: true,
      includeMemoryWhenAutoEnabled: false,
      includePromptFeatureCategories: true,
      restoreApprovedCategories: false,
      hiddenToolNames: ['dispatch_agent', 'run_agent_workflow'],
    },
    contextPolicy: {
      collectors: [],
      includeCodingSignals: true,
      includeWorkspaceSignals: true,
      includeBrowserSignals: true,
    },
    memoryPolicy: {
      allowAutoRecall: false,
      allowAutoWrite: false,
      allowArchive: false,
    },
    collaborationPolicy: {
      allowSubAgents: false,
      allowWorkspaceCrew: false,
    },
    unsupportedBehavior: {
      message: '后台定时任务只使用任务策略白名单内的无人值守能力。',
    },
  },
}

function resolveAgentSurfaceId(input: ResolveAgentSurfaceInput): AgentSurfaceId {
  return input.agentSurfaceId ?? 'chat'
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
  const memoryAutonomyEnabled = profile.memoryPolicy.allowAutoWrite && autoMemoryEnabled
  const activeSpace = resolveActiveWorkspaceSpace({
    browserModeActive,
    hasProjectWorkspace,
    declaredSpace,
  })
  const initialPromptFeatures = profile.toolPolicy.includePromptFeatureCategories
    ? filterPromptFeaturesForWorkspace(promptFeatures, activeSpace)
    : []
  // 子 Agent 目前只承担项目内/跨项目协作。System 与 Browser 身份即使属于同一
  // surface，也不能装配或保留派发入口；Workbench 切回 Project 后才重新可用。
  // 空间可组装（宪章 §2）：绑定根的空间才承载项目协作，读 descriptor.binding。
  const projectCollaborationActive = getSpaceDescriptor(activeSpace).binding === 'root'
  const toolSpaceState = {
    activeSpace,
    // 声明式 Project 空间即事实：activeSpace 已由 declaredSpace/推断裁定为 Project。
    // 工作区根在工具调用时按执行根重新解析；但异步队列会丢失 runWithRootOverride 的
    // AsyncLocalStorage 作用域，令 hasActiveProjectRoot 在策略推导期误报 false，
    // 进而把 requiresProjectRoot 的工作区类别(inspect/edit/execute)全部过滤掉。
    // 类别可用性以 activeSpace 为准，与隔离检查(isToolCategoryHiddenByWorkspaceIsolation)
    // 及 getDefaultToolCategoriesForSpace 的判定保持一致。
    hasProjectWorkspace: hasProjectWorkspace || getSpaceDescriptor(activeSpace).binding === 'root',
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
        isCategoryAvailableForRun(categoryId) && initialToolCategories.includes(categoryId)
    )
  )

  return {
    activeSpace,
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
    allowSubAgents: profile.collaborationPolicy.allowSubAgents && projectCollaborationActive,
    allowWorkspaceCrew:
      profile.collaborationPolicy.allowWorkspaceCrew && projectCollaborationActive,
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

export { type AgentSurfaceProfile, AgentSurfaceRegistry, type DerivedAgentSurfaceRunPolicy }
