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
  systemConfig: Pick<
    SystemConfig,
    'providerRuntimeConfigs' | 'advancedRuntime' | 'auxiliaryModels'
  >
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
  const surfaceProfile = AgentSurfaceRegistry.resolve({
    agentSurfaceId: request.agentSurfaceId,
    developerContext: request.developerContext,
  })
  const memoryPageChatConfig = systemConfig.auxiliaryModels.memoryPageChat
  const modelSelection =
    surfaceProfile.id === 'memory-manager'
      ? memoryPageChatConfig.provider === 'chat-config'
        ? {}
        : {
            provider: memoryPageChatConfig.provider,
            model: memoryPageChatConfig.model,
          }
      : {
          provider: request.provider,
          model: request.model,
        }
  const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, modelSelection)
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
