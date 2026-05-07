import type { ModelMessage } from 'ai'
import type {
  ChatConfig,
  ChatPromptFeatureId,
  PromptSegmentTrace,
  SkippedPromptSegmentTrace,
  SystemConfig,
} from '@shared/types'
import type { AgentRoleResolution } from '../AgentRoleEngine'
import type { CodingContextOptions } from './AgentMemoryHelper'
import type { CodingContextSignals } from './AgentContextHelper'
import type { ContextBuilder } from '../ContextBuilder'
import type { ToolContext } from '../../tools/ToolTypes'
import {
  BuiltInPromptCatalog,
  createKnowledgePromptSegment,
  createMemoryPromptSegment,
  createRolePromptSegment,
  createSkillPromptSegment,
} from '../prompts'
import { AgentContextHelper } from './AgentContextHelper'
import { AgentKnowledgeHelper } from './AgentKnowledgeHelper'
import { AgentMemoryHelper } from './AgentMemoryHelper'
import type { CodingSessionTracker } from '../CodingSessionTracker'
import {
  AgentTurnContextPayloadBuilder,
  type BuildTurnContextPayloadArgs,
} from './AgentTurnContextPayloadBuilder'
import { AgentRuntimePromptStateBuilder } from './AgentRuntimePromptStateBuilder'

interface BuildSystemPromptArgs {
  chatConfig: ChatConfig
  systemConfig: SystemConfig
  messages: ModelMessage[]
  roleResolution: AgentRoleResolution
  toolContext: ToolContext
  identity?: string
  codingSignals: CodingContextSignals | null
  promptFeatures?: ChatPromptFeatureId[]
  stepBudget?: {
    turn: number
    maxSteps: number
  }
}

class AgentRunContextHelper {
  private readonly turnContextPayloadBuilder = new AgentTurnContextPayloadBuilder()
  private readonly runtimePromptStateBuilder = new AgentRuntimePromptStateBuilder()

  constructor(
    private readonly contextBuilder: ContextBuilder,
    private readonly contextHelper: AgentContextHelper,
    private readonly memoryHelper: AgentMemoryHelper,
    private readonly knowledgeHelper: AgentKnowledgeHelper
  ) {}

  async buildSystemPrompt({
    chatConfig,
    systemConfig,
    messages,
    roleResolution,
    toolContext,
    identity,
    codingSignals,
    promptFeatures,
    stepBudget,
  }: BuildSystemPromptArgs): Promise<{
    systemPrompt: string
    devEnvironmentContext: string | null
    stableCutoff: number
    promptSegments: PromptSegmentTrace[]
    skippedPromptSegments: SkippedPromptSegmentTrace[]
  }> {
    const runtimeState = await this.runtimePromptStateBuilder.build({
      toolContext,
      roleResolution,
      messages,
      selectedPromptFeatures: promptFeatures,
      stepBudget,
    })
    let builder = identity ? this.contextBuilder.withIdentity(identity) : this.contextBuilder
    builder = builder.registerPromptSegment(
      createRolePromptSegment(roleResolution.id, roleResolution.systemPrompt)
    )
    builder = builder.registerPromptSegment(
      createSkillPromptSegment(roleResolution.id, roleResolution.skillMarkdown)
    )
    for (const segment of runtimeState.segments) {
      builder = builder.registerPromptSegment(segment)
    }

    const codingContext = codingSignals ? this.createCodingContext(messages, codingSignals) : null
    const knowledgeContext = codingSignals
      ? this.knowledgeHelper.buildKnowledgeRecallContext(codingSignals.knowledgeHits)
      : null
    const codeRecallContext = codingSignals
      ? this.knowledgeHelper.buildCodeRecallContext(codingSignals.codeKnowledgeHits)
      : null
    const recallContext = codingContext
      ? this.memoryHelper.buildCodingRecallContext(codingContext)
      : null
    const strategyContext = codingContext
      ? this.memoryHelper.buildCodingStrategyContext(codingContext)
      : null
    const executionGuardrail = codingContext
      ? this.memoryHelper.buildCodingExecutionGuardrail(codingContext)
      : null

    if (knowledgeContext) {
      builder = builder.registerPromptSegment(
        createKnowledgePromptSegment('coding-knowledge', knowledgeContext)
      )
    }

    if (codeRecallContext) {
      builder = builder.registerPromptSegment(
        createKnowledgePromptSegment('coding-code-rag', codeRecallContext)
      )
    }

    if (recallContext) {
      builder = builder.registerPromptSegment(
        createMemoryPromptSegment('coding-memory', recallContext)
      )
    }

    if (strategyContext) {
      builder = builder.registerPromptSegment(
        createMemoryPromptSegment('coding-strategy', strategyContext)
      )
    }

    if (executionGuardrail) {
      builder = builder.registerPromptSegment(
        createMemoryPromptSegment('coding-guardrail', executionGuardrail)
      )
    }

    const built = builder.build(chatConfig, {
      facts: runtimeState.facts,
      overrides: systemConfig.prompt.segmentOverrides,
    })

    return {
      systemPrompt: built.systemPrompt,
      stableCutoff: built.stableCutoff,
      promptSegments: built.segments,
      skippedPromptSegments: built.skippedSegments,
      devEnvironmentContext: runtimeState.devEnvironmentContext,
    }
  }

  async buildSoloModeSystemPrompt({
    chatConfig,
    systemConfig,
    messages,
    roleResolution,
    toolContext,
    promptFeatures,
    stepBudget,
  }: {
    chatConfig: ChatConfig
    systemConfig: SystemConfig
    messages: ModelMessage[]
    roleResolution: AgentRoleResolution
    toolContext: ToolContext
    stepBudget?: {
      turn: number
      maxSteps: number
    }
    promptFeatures?: ChatPromptFeatureId[]
  }): Promise<{
    systemPrompt: string
    devEnvironmentContext: string | null
    stableCutoff: number
    promptSegments: PromptSegmentTrace[]
    skippedPromptSegments: SkippedPromptSegmentTrace[]
  }> {
    const runtimeState = await this.runtimePromptStateBuilder.build({
      toolContext,
      roleResolution,
      messages,
      selectedPromptFeatures: promptFeatures,
      stepBudget,
    })
    let builder = this.contextBuilder.withIdentity(BuiltInPromptCatalog.identities.soloMode)
    builder = builder.registerPromptSegment(
      createRolePromptSegment('solo-mode', roleResolution.systemPrompt)
    )
    builder = builder.registerPromptSegment(
      createSkillPromptSegment(roleResolution.id, roleResolution.skillMarkdown)
    )
    for (const segment of runtimeState.segments) {
      builder = builder.registerPromptSegment(segment)
    }

    const built = builder.build(chatConfig, {
      facts: runtimeState.facts,
      overrides: systemConfig.prompt.segmentOverrides,
    })

    return {
      systemPrompt: built.systemPrompt,
      stableCutoff: built.stableCutoff,
      promptSegments: built.segments,
      skippedPromptSegments: built.skippedSegments,
      devEnvironmentContext: runtimeState.devEnvironmentContext,
    }
  }

  buildTurnContextPayload(args: BuildTurnContextPayloadArgs) {
    return this.turnContextPayloadBuilder.build(args)
  }

  buildPreflightReminder(
    codingSignals: CodingContextSignals | null,
    codingSession: CodingSessionTracker,
    messages: ModelMessage[]
  ): string | null {
    const snapshot = codingSession.getSnapshot()
    if (snapshot.hasWorkspaceInspection || !codingSignals) {
      return null
    }

    if (!this.contextHelper.hasStrongCodingSignals(codingSignals)) {
      return null
    }

    return this.memoryHelper.buildCodingPreflightReminder(
      this.createCodingContext(messages, codingSignals)
    )
  }

  buildInitialStrategyReminder(
    codingSignals: CodingContextSignals | null,
    messages: ModelMessage[]
  ): string | null {
    if (!codingSignals || !this.contextHelper.hasStrongCodingSignals(codingSignals)) {
      return null
    }

    return this.memoryHelper.buildInitialCodingStrategyReminder(
      this.createCodingContext(messages, codingSignals)
    )
  }

  buildStalledRecoveryReminder(
    codingSignals: CodingContextSignals | null,
    codingSession: CodingSessionTracker,
    messages: ModelMessage[]
  ): string | null {
    if (!codingSignals || codingSession.getSnapshot().hasWorkspaceInspection) {
      return null
    }

    return this.memoryHelper.buildStalledCodingRecoveryReminder(
      this.createCodingContext(messages, codingSignals)
    )
  }

  buildFailedVerificationStalledReminder(
    codingSignals: CodingContextSignals | null,
    codingSession: CodingSessionTracker,
    messages: ModelMessage[]
  ): string | null {
    if (!codingSignals) {
      return null
    }

    const failure = codingSession.getSnapshot().activeVerificationFailure
    if (!failure) {
      return null
    }

    return this.memoryHelper.buildFailedVerificationRecoveryReminder({
      ...this.createCodingContext(messages, codingSignals),
      failedCommand: failure.command,
      failureStatus: failure.status,
      failureIssues: failure.issues,
    })
  }

  private createCodingContext(
    initialMessages: ModelMessage[],
    signals: CodingContextSignals
  ): CodingContextOptions {
    return {
      initialMessages,
      ...signals,
    }
  }

}

export { AgentRunContextHelper }
