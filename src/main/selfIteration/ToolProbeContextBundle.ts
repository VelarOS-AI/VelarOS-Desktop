import { randomUUID } from 'node:crypto'

import {
  AgentPermissionPolicy,
  createOrchestratorRuntimeState,
  resolveSoloLoopTools,
  type SoloProfile,
} from '@velaros/agent-runtime'
import { getToolCategoriesForPromptFeatures } from '@velaros/core/constants/promptFeatures'
import {
  DefaultEnabledToolCategories,
  WorkspaceBundleMemberIds,
} from '@velaros/core/constants/toolCategories'
import type { KnowledgeDomain, MemoryDomain } from '@velaros/memory-knowledge'

import { AppError } from '@shared/error'
import type {
  ChatPromptFeatureId,
  SelfIterationSupervisorProbeToolRequest,
  SelfIterationSupervisorRuntimeContextRequest,
  ToolCategoryId,
} from '@shared/types'

import { CodingSessionTracker } from '../agent/CodingSessionTracker'
import type { ToolContextBuilder } from '../agent/context/ToolContext'
import type { ConfigService } from '../config/Service'
import { resolveExecutionChatConfig } from '../model/ExecutionChatConfig'
import type { SystemDomainService } from '../system/domain/Service'
import type { ToolRegistry } from '../tools/ToolRegistry'
import type { ToolBrowserRuntimeApi } from '../tools/ToolTypes'
import type {
  WorkspaceDomainService,
  WorkspaceKernelRegistry,
  WorkspaceRootService,
} from '../workspace/domain'

import type { SelfIterationDomainService } from './Domain'
import { buildProbeExecutionApi } from './ToolProbeExecutionApi'
import {
  normalizeOrchestratorPhase,
  resolvePermissionApprovalMode,
  shouldUseOrchestrator,
} from './ToolProbeRuntimeRequest'

interface ToolProbeContextBundleDependencies {
  contextHelper: ToolContextBuilder
  soloModeProfile: SoloProfile
  toolRegistry: ToolRegistry
  memoryDomainService: MemoryDomain
  knowledgeDomainService: KnowledgeDomain
  selfIterationDomainService: SelfIterationDomainService
  systemDomainService: SystemDomainService
  workspaceRootService: WorkspaceRootService
  workspaceDomainService: WorkspaceDomainService
  workspaceKernelRegistry: WorkspaceKernelRegistry
  browserRuntime: ToolBrowserRuntimeApi
  configService: ConfigService
}

interface BuildToolProbeContextBundleOptions {
  dependencies: ToolProbeContextBundleDependencies
  request: SelfIterationSupervisorProbeToolRequest | SelfIterationSupervisorRuntimeContextRequest
  sessionId: string
  promptFeatures: ChatPromptFeatureId[]
}

interface ToolProbeContextBundle {
  availableToolCount: number
  enabledToolCategories: ToolCategoryId[]
  allowedTools: string[]
  resolution: ReturnType<SoloProfile['resolve']>
  toolContext: ReturnType<ToolContextBuilder['buildToolContext']>
}

const PermissionPolicy = new AgentPermissionPolicy()

function buildToolProbeContextBundle({
  dependencies,
  request,
  sessionId,
  promptFeatures,
}: BuildToolProbeContextBundleOptions): ToolProbeContextBundle {
  const systemConfig = dependencies.configService.systemConfig
  const chatConfig = dependencies.configService.chatConfig
  const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, {
    provider: request.executionProfile?.providerId,
    model: request.executionProfile?.modelId,
  })
  const hasProjectWorkspace =
    dependencies.workspaceRootService.hasActiveProjectRoot(sessionId) &&
    !dependencies.workspaceRootService.isBrowserModeActive(sessionId)
  const thinkingDepth = request.executionProfile?.thinkingDepth ?? systemConfig.thinkingDepth
  const autoMemoryEnabled = systemConfig.memory.autoMemoryEnabled && thinkingDepth !== 'fast'
  const initialToolCategories = [
    ...new Set<ToolCategoryId>([
      ...DefaultEnabledToolCategories,
      ...(hasProjectWorkspace ? WorkspaceBundleMemberIds : []),
      ...(autoMemoryEnabled ? (['memory'] as const) : []),
      ...getToolCategoriesForPromptFeatures(promptFeatures),
    ]),
  ]
  const codingSession = new CodingSessionTracker(
    initialToolCategories,
    promptFeatures,
    initialToolCategories,
    undefined,
    {
      memoryAutonomyEnabled: autoMemoryEnabled,
      thinkingDepth,
    }
  )
  const resolution = dependencies.soloModeProfile.resolve({
    browserModeActive: dependencies.workspaceRootService.isBrowserModeActive(sessionId),
    knownToolNames: dependencies.toolRegistry.names,
    hasWorkspaceRoot: hasProjectWorkspace,
    selectedSkillIds: [],
  })
  const abortController = new AbortController()
  const provider = effectiveChatConfig.provider
  const model = effectiveChatConfig.model
  const orchestrator = optionalWhen(
    shouldUseOrchestrator(request.executionProfile),
    createOrchestratorRuntimeState({
      mode: 'on',
      phase: normalizeOrchestratorPhase(request.orchestratorPhase),
      phaseRunId: `probe:${sessionId}:${randomUUID()}`,
      workUnitId: 'external-ai-probe',
    })
  )
  const toolContext = dependencies.contextHelper.buildToolContext({
    abortController,
    config: {
      sessionId,
      windowId: 0,
      locale: 'zh-CN',
      selectedSkillIds: [],
      developerContext: 'self-iteration-workbench',
      provider,
      model,
      apiKey: effectiveChatConfig.apiKey,
      baseURL: effectiveChatConfig.baseURL,
      grantedPermissions: PermissionPolicy.resolveGrantedPermissions(),
      permissionApprovalMode: resolvePermissionApprovalMode(request),
    },
    codingSession,
    roleState: {
      getAllowedToolNames: () => resolution.allowedTools,
      getEnabledToolCategories: () => resolution.enabledToolCategories,
      getResolution: () => resolution,
    },
    disabledToolNames: systemConfig.disabledToolNames,
    memoryDomainService: dependencies.memoryDomainService,
    knowledgeDomainService: dependencies.knowledgeDomainService,
    selfIterationDomainService: dependencies.selfIterationDomainService,
    systemDomainService: dependencies.systemDomainService,
    workspaceRootService: dependencies.workspaceRootService,
    workspaceDomainService: dependencies.workspaceDomainService,
    workspaceKernelRegistry: dependencies.workspaceKernelRegistry,
    browserRuntime: dependencies.browserRuntime,
    execution: buildProbeExecutionApi(request),
    orchestrator,
    query: async () => {
      throw new AppError('VALIDATION', 'Tool probe 不支持通过 ctx.query 拉起子代理。')
    },
  })
  codingSession.attachToolContext(toolContext)

  return {
    availableToolCount: toolContext.listTools('enabled').length,
    enabledToolCategories: toolContext.getEnabledToolCategories(),
    allowedTools: resolveSoloLoopTools({
      configuredTools: undefined,
      roleAllowedTools: resolution.allowedTools,
      enabledToolNames: toolContext
        .listToolCategories('enabled')
        .flatMap((entry) => entry.tools.map((tool) => tool.name)),
    }),
    resolution,
    toolContext,
  }
}

export { buildToolProbeContextBundle }
export type { ToolProbeContextBundle, ToolProbeContextBundleDependencies }
