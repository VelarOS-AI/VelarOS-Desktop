import { type AgentSurfaceProfile, resolveRunProfilePolicyForRuntime } from '@velaros-ai/agent'
import {
  resolveChatSendRequestOptions,
  type ResolvedChatSendRequestOptions as KernelResolvedChatSendRequestOptions,
} from '@velaros-ai/agent'
import type { RunProfileRuntimePolicy } from '@velaros-ai/agent/protocol'

import type { ChatConfig, ChatSendRequest, SystemConfig } from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import { DesktopAgentSurfaceProfileProvider } from '../agent/DesktopAgentRuntimePolicy'
import type { ExecutionChatConfigResolver } from '../model/ExecutionChatConfig'

const AgentSurfaceProfiles = new DesktopAgentSurfaceProfileProvider()

interface ResolveChatRunPlanInput {
  request: ChatSendRequest
  chatConfig: ChatConfig
  systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'advancedRuntime' | 'memory'>
}

interface ResolvedChatSendRequestOptions extends Omit<
  KernelResolvedChatSendRequestOptions,
  'scope'
> {
  space: WorkspaceSpaceKind
  autoMemoryEnabled: boolean
  workspaceSandboxEnabled: boolean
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
  const surfaceProfile = AgentSurfaceProfiles.resolve({
    agentSurfaceId: request.agentSurfaceId,
    developerContext: request.developerContext,
  })
  const modelSelection = {
    provider: request.provider,
    model: request.model,
    requireExactModel: request.requireExactModel,
  }
  const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, modelSelection)
  const kernelRequestOptions = resolveChatSendRequestOptions({
    ...request,
    resourceId: request.workspaceRoot,
    scope: request.space,
  })
  const resolvedRequestOptions: ResolvedChatSendRequestOptions = {
    ...kernelRequestOptions,
    space: request.space ?? 'project',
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
