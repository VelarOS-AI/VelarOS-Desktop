import { resolveRunProfilePolicyForRuntime } from '@velaros/core/constants/runProfiles'
import type {
  ChatConfig,
  ChatSendRequest,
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

  return {
    chatConfig: effectiveChatConfig,
    surfaceProfile,
    requestOptions: resolvedRequestOptions,
    runProfilePolicy,
  }
}

export { resolveChatRunPlan }
export type { ChatRunPlan, ResolveChatRunPlanInput }
