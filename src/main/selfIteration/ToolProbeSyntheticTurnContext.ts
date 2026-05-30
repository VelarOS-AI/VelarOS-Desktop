import type { CodingContextCoordinator } from '@velaros/agent-runtime'

import type {
  ChatPromptFeatureId,
  SelfIterationRuntimeContextProbeResult,
  SelfIterationSupervisorRuntimeContextRequest,
} from '@shared/types'

import type { RunContext } from '../agent/context/RunContext'
import type { ModelRuntime } from '../agent/runtime/ModelRuntime'
import type { ConfigService } from '../config/Service'
import { resolveExecutionChatConfig } from '../model/ExecutionChatConfig'
import type { WorkspaceRootService } from '../workspace/domain'

import type { ToolProbeContextBundle } from './ToolProbeContextBundle'
import { normalizeRuntimeMessages } from './ToolProbeRuntimeRequest'

interface ToolProbeSyntheticTurnContextDependencies {
  runContextHelper: RunContext
  codingContextCoordinator: CodingContextCoordinator
  runtimeHelper: ModelRuntime
  configService: ConfigService
  workspaceRootService: WorkspaceRootService
}

interface BuildToolProbeSyntheticTurnContextOptions {
  dependencies: ToolProbeSyntheticTurnContextDependencies
  request: SelfIterationSupervisorRuntimeContextRequest
  sessionId: string
  promptFeatures: ChatPromptFeatureId[]
  bundle: ToolProbeContextBundle
}

interface ToolProbeSyntheticTurnContext {
  model: SelfIterationRuntimeContextProbeResult['model']
  turnContext: NonNullable<SelfIterationRuntimeContextProbeResult['turnContext']>
}

async function buildToolProbeSyntheticTurnContext({
  dependencies,
  request,
  sessionId,
  promptFeatures,
  bundle,
}: BuildToolProbeSyntheticTurnContextOptions): Promise<ToolProbeSyntheticTurnContext> {
  const systemConfig = dependencies.configService.systemConfig
  const chatConfig = dependencies.configService.chatConfig
  const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, {
    provider: request.executionProfile?.providerId,
    model: request.executionProfile?.modelId,
  })
  const messages = normalizeRuntimeMessages(request)
  const hasProjectWorkspace =
    dependencies.workspaceRootService.hasActiveProjectRoot(sessionId) &&
    !dependencies.workspaceRootService.isBrowserModeActive(sessionId)
  const thinkingDepth = request.executionProfile?.thinkingDepth ?? systemConfig.thinkingDepth
  const codingSignals = hasProjectWorkspace
    ? await dependencies.codingContextCoordinator.collectSignals(messages, {
        maxSteps: request.executionProfile?.maxSteps,
        developerContext: 'self-iteration-workbench',
        thinkingDepth,
      })
    : null
  const maxSteps = dependencies.runtimeHelper.getMaxSteps({
    maxSteps: request.executionProfile?.maxSteps,
  })
  const roleRuntime = await dependencies.runtimeHelper.resolveRoleRuntime(
    {
      provider: effectiveChatConfig.provider,
      model: effectiveChatConfig.model,
      apiKey: effectiveChatConfig.apiKey,
      baseURL: effectiveChatConfig.baseURL,
      thinkingDepth,
    },
    {
      providerRuntimeConfigs: systemConfig.providerRuntimeConfigs,
      openRouter: systemConfig.openRouter,
    }
  )
  const prompt = await dependencies.runContextHelper.buildSoloModeSystemPrompt({
    chatConfig: effectiveChatConfig,
    systemConfig,
    messages,
    roleResolution: bundle.resolution,
    toolContext: bundle.toolContext,
    codingSignals,
    promptFeatures,
    thinkingDepth,
    stepBudget: {
      turn: 1,
      maxSteps,
    },
  })
  const model = {
    provider: roleRuntime.providerId,
    model: roleRuntime.model,
    contextWindow: toNullable(roleRuntime.contextWindow),
    resolutionSource: roleRuntime.resolutionSource,
    resolutionTrace: roleRuntime.resolutionTrace,
    fallbackReason: toNullable(roleRuntime.fallbackReason),
  }

  return {
    model,
    turnContext: dependencies.runContextHelper.buildTurnContextPayload({
      turn: 1,
      roleResolution: bundle.resolution,
      roleRuntimeModel: model,
      systemPrompt: prompt.systemPrompt,
      devEnvironmentContext: prompt.devEnvironmentContext,
      stableCutoff: prompt.stableCutoff,
      promptSegments: prompt.promptSegments,
      skippedPromptSegments: prompt.skippedPromptSegments,
      recalledMemories: prompt.recalledMemories,
      history: messages,
      toolContext: bundle.toolContext,
      allowedTools: bundle.allowedTools,
    }),
  }
}

export { buildToolProbeSyntheticTurnContext }
export type { ToolProbeSyntheticTurnContext, ToolProbeSyntheticTurnContextDependencies }
