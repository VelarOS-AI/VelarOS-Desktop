import { resolveRunProfilePolicyForRuntime } from '@velaros-ai/core/constants/runProfiles'
import type {
  ChatConfig,
  ChatSendRequest,
  RunProfileRuntimePolicy,
  SystemConfig,
} from '@velaros-ai/core/types'
import {
  resolveChatSendRequestOptions,
  type ResolvedChatSendRequestOptions,
} from '@velaros-ai/core/utils/resolveChatSendRequest'

import { type AgentSurfaceProfile, AgentSurfaceRegistry } from '../agent/AgentSurfaceProfile'
import type { ExecutionChatConfigResolver } from '../model/ExecutionChatConfig'

interface ResolveChatRunPlanInput {
  request: ChatSendRequest
  chatConfig: ChatConfig
  systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'advancedRuntime' | 'memory'>
}

interface ChatRunPlan {
  chatConfig: ChatConfig
  surfaceProfile: AgentSurfaceProfile
  requestOptions: ResolvedChatSendRequestOptions
  runProfilePolicy: RunProfileRuntimePolicy
}

function resolveChatRunPlan(
  { request, chatConfig, systemConfig }: ResolveChatRunPlanInput,
  resolveExecutionChatConfig: ExecutionChatConfigResolver
): ChatRunPlan {
  const surfaceProfile = AgentSurfaceRegistry.resolve({
    agentSurfaceId: request.agentSurfaceId,
    developerContext: request.developerContext,
  })
  const modelSelection = {
    provider: request.provider,
    model: request.model,
  }
  const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, modelSelection)
  const requestOptions = resolveChatSendRequestOptions(request)
  const resolvedRequestOptions: ResolvedChatSendRequestOptions = {
    ...requestOptions,
    autoMemoryEnabled: systemConfig.memory.enabled,
    workspaceSandboxEnabled: systemConfig.advancedRuntime.workspaceSandboxEnabled,
  }
  const runProfilePolicy = resolveRunProfilePolicyForRuntime({
    requested: resolvedRequestOptions.runProfile,
    model: effectiveChatConfig.model,
  })

  return {
    chatConfig: effectiveChatConfig,
    surfaceProfile,
    requestOptions: resolvedRequestOptions,
    runProfilePolicy,
  }
}

export { resolveChatRunPlan }
export type { ChatRunPlan, ResolveChatRunPlanInput }
