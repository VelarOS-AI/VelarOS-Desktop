import { getToolCategoriesForPromptFeatures } from '@velaros/core/constants/promptFeatures'
import {
  DefaultEnabledToolCategories,
  WorkspaceBundleMemberIds,
} from '@velaros/core/constants/toolCategories'

import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  ChatPromptFeatureId,
  ThinkingDepth,
  ToolCategoryId,
} from '@shared/types'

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

interface AgentSurfaceModelPolicy {
  allowTeamMode: boolean
  allowOrchestratorMode: boolean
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
  modelPolicy: AgentSurfaceModelPolicy
  unsupportedBehavior: AgentSurfaceUnsupportedBehavior
}

interface ResolveAgentSurfaceInput {
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  developerContext?: LooseOptional<AgentDeveloperContext>
}

interface DeriveSurfaceRunPolicyInput {
  profile: AgentSurfaceProfile
  hasProjectWorkspace: boolean
  promptFeatures: readonly ChatPromptFeatureId[]
  previousApprovedCategories: readonly ToolCategoryId[]
  systemAutoMemoryEnabled: boolean
  thinkingDepth: ThinkingDepth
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

interface ActivateToolCategoriesForTurnIntentInput {
  activeCategories: readonly ToolCategoryId[]
  enabledCategories: readonly ToolCategoryId[]
  userText: string
}

const ChatLikeToolPolicy: AgentSurfaceToolPolicy = {
  baseCategories: [...DefaultEnabledToolCategories, 'system-control'],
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

const ChatLikeModelPolicy: AgentSurfaceModelPolicy = {
  allowTeamMode: true,
  allowOrchestratorMode: true,
}

function filterActiveWorkspaceCategories(categoryId: ToolCategoryId): boolean {
  return categoryId !== 'workspace-edit' && categoryId !== 'workspace-execute'
}

const AgentSurfaceProfiles: Record<AgentSurfaceId, AgentSurfaceProfile> = {
  chat: {
    id: 'chat',
    label: 'Chat',
    sessionNamespace: 'chat',
    defaultPromptProfile: 'chat-default',
    toolPolicy: ChatLikeToolPolicy,
    contextPolicy: ChatLikeContextPolicy,
    memoryPolicy: ChatLikeMemoryPolicy,
    modelPolicy: ChatLikeModelPolicy,
    unsupportedBehavior: {
      message: '当前聊天场景支持完整 AI 能力。',
    },
  },
  'memory-manager': {
    id: 'memory-manager',
    label: 'Memory Manager',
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
    modelPolicy: {
      allowTeamMode: false,
      allowOrchestratorMode: false,
    },
    unsupportedBehavior: {
      message: '当前记忆管理场景只支持检索、读取、保存、合并和归档记忆。',
    },
  },
  'workbench-ai': {
    id: 'workbench-ai',
    label: 'Workbench AI',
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
    modelPolicy: {
      allowTeamMode: false,
      allowOrchestratorMode: true,
    },
    unsupportedBehavior: {
      message: '当前 Workbench AI 场景只支持当前项目内的理解、编辑、运行和验证。',
    },
  },
  'dev-workbench': {
    id: 'dev-workbench',
    label: 'Dev Console',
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
    modelPolicy: ChatLikeModelPolicy,
    unsupportedBehavior: {
      message: '当前开发控制台场景用于可审计地观察和驱动内部 AI。',
    },
  },
  'browser-control': {
    id: 'browser-control',
    label: 'Browser Control',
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
    modelPolicy: {
      allowTeamMode: false,
      allowOrchestratorMode: false,
    },
    unsupportedBehavior: {
      message: '当前浏览器控制场景只支持受控网页观察和操作。',
    },
  },
}

function resolveAgentSurfaceId(input: ResolveAgentSurfaceInput): AgentSurfaceId {
  if (input.agentSurfaceId) {
    return input.agentSurfaceId
  }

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

const WorkspaceEditIntentPattern =
  /修复|修改|改一下|实现|新增|添加|删除|重构|落地|补上|恢复|写入|编辑|fix|change|modify|implement|add|delete|refactor|patch/i

const WorkspaceExecuteIntentPattern =
  /运行|测试|验证|构建|启动|执行|跑一下|run|test|verify|build|start|execute|lint|typecheck/i

function addActiveCategoryIfEnabled(
  categories: Set<ToolCategoryId>,
  enabledCategories: ReadonlySet<ToolCategoryId>,
  categoryId: ToolCategoryId
): void {
  if (enabledCategories.has(categoryId)) {
    categories.add(categoryId)
  }
}

function activateToolCategoriesForTurnIntent({
  activeCategories,
  enabledCategories,
  userText,
}: ActivateToolCategoriesForTurnIntentInput): ToolCategoryId[] {
  const enabledSet = new Set(enabledCategories)
  const categories = new Set<ToolCategoryId>(
    activeCategories.filter((categoryId) => enabledSet.has(categoryId))
  )
  const normalizedText = userText.trim()

  if (WorkspaceEditIntentPattern.test(normalizedText)) {
    addActiveCategoryIfEnabled(categories, enabledSet, 'workspace-edit')
  }
  if (WorkspaceExecuteIntentPattern.test(normalizedText)) {
    addActiveCategoryIfEnabled(categories, enabledSet, 'workspace-execute')
  }

  return [...categories]
}

function deriveAgentSurfaceRunPolicy({
  profile,
  hasProjectWorkspace,
  promptFeatures,
  previousApprovedCategories,
  systemAutoMemoryEnabled,
  thinkingDepth,
}: DeriveSurfaceRunPolicyInput): DerivedAgentSurfaceRunPolicy {
  const allowedCategories = profile.toolPolicy.allowedCategories
  const memoryAutonomyEnabled =
    profile.memoryPolicy.allowAutoWrite && systemAutoMemoryEnabled && thinkingDepth !== 'fast'
  const initialPromptFeatures = profile.toolPolicy.includePromptFeatureCategories
    ? [...promptFeatures]
    : []
  const restoredApprovedCategories = profile.toolPolicy.restoreApprovedCategories
    ? previousApprovedCategories.filter(
        (categoryId) =>
          isCategoryAllowed(categoryId, allowedCategories) &&
          (thinkingDepth !== 'fast' || categoryId !== 'memory')
      )
    : []
  const initialToolCategories = uniqueToolCategories(
    [
      ...profile.toolPolicy.baseCategories,
      ...(profile.toolPolicy.includeWorkspaceBundleWhenActive && hasProjectWorkspace
        ? WorkspaceBundleMemberIds
        : []),
      ...(profile.toolPolicy.includeMemoryWhenAutoEnabled && memoryAutonomyEnabled
        ? (['memory'] as const)
        : []),
      ...(profile.toolPolicy.includePromptFeatureCategories
        ? getToolCategoriesForPromptFeatures(initialPromptFeatures)
        : []),
      ...restoredApprovedCategories,
    ].filter((categoryId) => isCategoryAllowed(categoryId, allowedCategories))
  )
  const initialActiveToolCategories = uniqueToolCategories(
    [
      ...profile.toolPolicy.baseCategories.filter(filterActiveWorkspaceCategories),
      ...(profile.toolPolicy.includeWorkspaceBundleWhenActive && hasProjectWorkspace
        ? (['workspace-inspect'] as const)
        : []),
      ...(profile.toolPolicy.includeMemoryWhenAutoEnabled && memoryAutonomyEnabled
        ? (['memory'] as const)
        : []),
      ...(profile.toolPolicy.includePromptFeatureCategories
        ? getToolCategoriesForPromptFeatures(initialPromptFeatures).filter(
            filterActiveWorkspaceCategories
          )
        : []),
    ].filter(
      (categoryId) =>
        isCategoryAllowed(categoryId, allowedCategories) &&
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
      hasProjectWorkspace,
  }
}

/** 统一解析各个 AI 场景的 profile，并派生运行期策略。 */
class AgentSurfaceRegistry {
  /** 根据显式 surface id 或迁移期 developerContext 解析场景 profile。 */
  public static resolve(input: ResolveAgentSurfaceInput): AgentSurfaceProfile {
    return AgentSurfaceProfiles[resolveAgentSurfaceId(input)]
  }

  /** 将场景 profile、项目状态和会话状态合成为单次运行策略。 */
  public static deriveRunPolicy(input: DeriveSurfaceRunPolicyInput): DerivedAgentSurfaceRunPolicy {
    return deriveAgentSurfaceRunPolicy(input)
  }

  public static get profiles(): Readonly<Record<AgentSurfaceId, AgentSurfaceProfile>> {
    return AgentSurfaceProfiles
  }
}

export {
  activateToolCategoriesForTurnIntent,
  type AgentSurfaceProfile,
  AgentSurfaceRegistry,
  type DerivedAgentSurfaceRunPolicy,
}
