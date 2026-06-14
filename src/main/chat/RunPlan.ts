import { resolveRunProfilePolicyForRuntime } from '@velaros/core/constants/runProfiles'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type {
  ChatConfig,
  ChatSendRequest,
  CodingOrchestratorMode,
  RunProfileRuntimePolicy,
  SystemConfig,
} from '@velaros/core/types'
import {
  resolveChatSendRequestOptions,
  type ResolvedChatSendRequestOptions,
} from '@velaros/core/utils/resolveChatSendRequest'

import { type AgentSurfaceProfile, AgentSurfaceRegistry } from '../agent/AgentSurfaceProfile'
import { resolveExecutionChatConfig } from '../model/ExecutionChatConfig'

interface ResolveChatRunPlanInput {
  request: ChatSendRequest
  chatConfig: ChatConfig
  systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'advancedRuntime'>
}

interface ChatRunPlan {
  chatConfig: ChatConfig
  surfaceProfile: AgentSurfaceProfile
  requestOptions: ResolvedChatSendRequestOptions
  runProfilePolicy: RunProfileRuntimePolicy
  orchestratorMode: CodingOrchestratorMode
}

function resolveChatRunPlan({
  request,
  chatConfig,
  systemConfig,
}: ResolveChatRunPlanInput): ChatRunPlan {
  const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, {
    provider: request.provider,
    model: request.model,
  })
  const surfaceProfile = AgentSurfaceRegistry.resolve({
    agentSurfaceId: request.agentSurfaceId,
    developerContext: request.developerContext,
  })
  const requestOptions = resolveChatSendRequestOptions(request)
  const resolvedRequestOptions: ResolvedChatSendRequestOptions = {
    ...requestOptions,
    autoMemoryEnabled: systemConfig.advancedRuntime.autoMemoryEnabled,
    workspaceSandboxEnabled: systemConfig.advancedRuntime.workspaceSandboxEnabled,
  }
  const runProfilePolicy = resolveRunProfilePolicyForRuntime({
    requested: resolvedRequestOptions.runProfile,
    model: effectiveChatConfig.model,
  })
  const requestedOrchestratorMode: CodingOrchestratorMode =
    resolvedRequestOptions.requestedOrchestratorMode === 'on' ? 'on' : 'off'
  const orchestratorMode: CodingOrchestratorMode =
    requestedOrchestratorMode === 'on' &&
    resolvedRequestOptions.space === WorkspaceSpaceKind.Project &&
    surfaceProfile.modelPolicy.allowOrchestratorMode
      ? 'on'
      : 'off'

  return {
    chatConfig: effectiveChatConfig,
    surfaceProfile,
    requestOptions: resolvedRequestOptions,
    runProfilePolicy,
    orchestratorMode,
  }
}

export { resolveChatRunPlan }
export type { ChatRunPlan, ResolveChatRunPlanInput }
