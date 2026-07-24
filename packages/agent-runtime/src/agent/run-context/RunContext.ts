import type { ModelMessage } from 'ai'

import { getSpaceDescriptor } from '@velaros/core/spaces/spaceDescriptors'
import type {
  AgentContextPhase,
  ChatConfig,
  ChatPromptFeatureId,
  PromptSegmentTrace,
  RecalledMemoryTrace,
  RunProfileId,
  SkippedPromptSegmentTrace,
  SystemConfig,
} from '@velaros/core/types'

import {
  BuiltInPromptCatalog,
  createKnowledgePromptSegment,
  createMemoryPromptSegment,
  createSelectedSkillPromptSegment,
  createSkillPromptSegment,
  createThinkingDepthPromptSegment,
} from '../../prompts'
import type { RuntimePromptFeaturePolicy } from '../../tools'
import type { CodingContextSignals } from '../CodingContext'
import type { CodingSessionTracker } from '../CodingSessionTracker'
import type { ContextBuilder } from '../ContextBuilder'
import type { AgentMemoryHelper, CodingContextOptions } from '../memory'
import {
  PromptStateBuilder,
  type PromptStatePreparedToolCategories,
  type PromptStateToolContext,
  type PromptStateWorkspaceSignalsCoordinator,
} from '../PromptState'
import type { AgentRoleResolution } from '../RoleTypes'

import type {
  RunContextCodingSignalHelper,
  RunContextKnowledgeHelper,
  RunContextToolContext,
} from './host-ports'
import { type BuildTurnContextPayloadArgs, TurnPayload } from './TurnPayload'

interface BuildSystemPromptArgs {
  /** 聊天模型配置。 */
  chatConfig: ChatConfig
  /** 系统配置。 */
  systemConfig: SystemConfig
  /** 当前消息历史。 */
  messages: ModelMessage[]
  /** 已解析角色。 */
  roleResolution: AgentRoleResolution
  /** 工具上下文。 */
  toolContext: RunContextToolContext
  /** 可选身份覆盖，常用于子智能体。 */
  identity?: string
  /** 代码上下文信号。 */
  codingSignals: Nullable<CodingContextSignals>
  /** 用户选择的提示词特性。 */
  promptFeatures?: ChatPromptFeatureId[]
  preparedToolCategories?: PromptStatePreparedToolCategories
  goalMode?: boolean
  /** 本次请求使用的运行策略。 */
  thinkingDepth?: LooseOptional<SystemConfig['thinkingDepth']>
  runProfile?: LooseOptional<RunProfileId>
  promptBudget?: LooseOptional<{
    profile: RunProfileId
    maxChars: number
  }>
}

/**
 * 智能体运行上下文构建器。
 *
 * 负责把角色、技能、运行时状态、记忆、知识和代码上下文拼成最终系统提示词，
 * 同时生成轮次上下文调试载荷，供执行图/调试面板使用。
 */
class RunContext {
  /** 构建轮次上下文调试载荷。 */
  private readonly turnContextPayloadBuilder = new TurnPayload()
  /** 收集运行时提示词片段，例如工具提示、系统状态、开发环境上下文。 */
  private readonly runtimePromptStateBuilder: PromptStateBuilder

  constructor(
    /** 分段系统提示词构建器。 */
    private readonly contextBuilder: ContextBuilder,
    /** 工具上下文辅助，用于判断强代码信号等。 */
    private readonly contextHelper: RunContextCodingSignalHelper,
    /** 记忆上下文构建器。 */
    private readonly memoryHelper: AgentMemoryHelper,
    /** 知识上下文构建器。 */
    private readonly knowledgeHelper: RunContextKnowledgeHelper,
    workspaceAgentSignals: PromptStateWorkspaceSignalsCoordinator,
    /** 提示词特性策略（宿主注入；把 core 常量层映射适配成运行态形状）。 */
    promptFeaturePolicy: RuntimePromptFeaturePolicy,
    /** 已安装的文件式自定义子智能体列表（注入 dispatch 提示词段）。 */
    listCustomSubAgents?: () => Array<{ id: string; description: string; base: string }>
  ) {
    this.runtimePromptStateBuilder = new PromptStateBuilder(
      workspaceAgentSignals,
      promptFeaturePolicy,
      listCustomSubAgents
    )
  }

  /** 构建常规/子智能体系统提示词。 */
  public async buildSystemPrompt({
    chatConfig,
    systemConfig,
    messages,
    roleResolution,
    toolContext,
    identity,
    codingSignals,
    promptFeatures,
    preparedToolCategories,
    goalMode,
    thinkingDepth,
    runProfile,
    promptBudget,
  }: BuildSystemPromptArgs): Promise<{
    systemPrompt: string
    devEnvironmentContext: Nullable<string>
    stableCutoff: number
    promptSegments: PromptSegmentTrace[]
    skippedPromptSegments: SkippedPromptSegmentTrace[]
    recalledMemories: RecalledMemoryTrace[]
  }> {
    const activeCodingSignals =
      getSpaceDescriptor(toolContext.codingSession.getActiveWorkspaceSpace()).binding === 'root'
        ? codingSignals
        : null
    const promptToolContext: PromptStateToolContext = {
      ...toolContext,
      // 计划/建议读取走非空交互会话端口：无 execution 的宿主降级为空计划，不再 `execution!` 撞 null。
      execution: toolContext.interaction,
      canDispatchSubAgents:
        toolContext.agentSurfaceId !== 'workbench-ai' && !!toolContext.dispatchSubAgent,
    }
    // runtimeState 包含运行时事实、动态提示词片段和开发环境摘要。
    const runtimeState = await this.runtimePromptStateBuilder.build({
      toolContext: promptToolContext,
      roleResolution,
      messages,
      selectedPromptFeatures: promptFeatures,
      preparedToolCategories,
      goalMode,
      thinkingDepth: thinkingDepth ?? systemConfig.thinkingDepth,
      runProfile,
    })
    // 角色行为单一来源：只注入角色技能段（BuiltinRole 全文 + 命中 skill 指针），不再另发角色 systemPrompt。
    let builder = identity ? this.contextBuilder.withIdentity(identity) : this.contextBuilder
    builder = builder.registerPromptSegment(
      createSkillPromptSegment(roleResolution.id, roleResolution.skillMarkdown)
    )
    builder = builder.registerPromptSegment(
      createThinkingDepthPromptSegment(thinkingDepth ?? systemConfig.thinkingDepth)
    )
    for (const segment of runtimeState.segments) {
      builder = builder.registerPromptSegment(segment)
    }

    // 有编码信号时，按记忆/知识辅助器分段注入召回、策略与护栏。
    const codingContext = activeCodingSignals
      ? this.createCodingContext(messages, activeCodingSignals)
      : null
    const knowledgeContext = activeCodingSignals
      ? this.knowledgeHelper.buildKnowledgeRecallContext(activeCodingSignals.knowledgeHits)
      : null
    const codeRecallContext = activeCodingSignals
      ? this.knowledgeHelper.buildCodeRecallContext(activeCodingSignals.codeKnowledgeHits)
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

    // build 会应用用户的 segmentOverrides，并返回追踪信息。
    const built = builder.build(
      chatConfig,
      {
        facts: runtimeState.facts,
        overrides: systemConfig.prompt.segmentOverrides,
      },
      {
        promptBudget,
      }
    )

    return {
      systemPrompt: built.systemPrompt,
      stableCutoff: built.stableCutoff,
      promptSegments: built.segments,
      skippedPromptSegments: built.skippedSegments,
      recalledMemories: [],
      devEnvironmentContext: runtimeState.devEnvironmentContext,
    }
  }

  /** 构建统一主 Agent 系统提示词。 */
  public async buildPrimaryAgentSystemPrompt({
    chatConfig,
    systemConfig,
    messages,
    roleResolution,
    toolContext,
    codingSignals,
    promptFeatures,
    preparedToolCategories,
    goalMode,
    thinkingDepth,
    runProfile,
    promptBudget,
    contextPhase,
  }: {
    chatConfig: ChatConfig
    systemConfig: SystemConfig
    messages: ModelMessage[]
    roleResolution: AgentRoleResolution
    toolContext: RunContextToolContext
    codingSignals?: LooseOptional<CodingContextSignals>
    thinkingDepth?: LooseOptional<SystemConfig['thinkingDepth']>
    promptFeatures?: ChatPromptFeatureId[]
    preparedToolCategories?: PromptStatePreparedToolCategories
    goalMode?: boolean
    runProfile?: LooseOptional<RunProfileId>
    contextPhase: AgentContextPhase
    promptBudget?: LooseOptional<{
      profile: RunProfileId
      maxChars: number
    }>
  }): Promise<{
    systemPrompt: string
    devEnvironmentContext: Nullable<string>
    stableCutoff: number
    promptSegments: PromptSegmentTrace[]
    skippedPromptSegments: SkippedPromptSegmentTrace[]
    recalledMemories: RecalledMemoryTrace[]
  }> {
    const activeCodingSignals =
      contextPhase === 'operational' &&
      getSpaceDescriptor(toolContext.codingSession.getActiveWorkspaceSpace()).binding === 'root'
        ? codingSignals
        : null
    const promptToolContext: PromptStateToolContext = {
      ...toolContext,
      // 计划/建议读取走非空交互会话端口：无 execution 的宿主降级为空计划，不再 `execution!` 撞 null。
      execution: toolContext.interaction,
      canDispatchSubAgents:
        toolContext.agentSurfaceId !== 'workbench-ai' && !!toolContext.dispatchSubAgent,
    }
    const runtimeState = await this.runtimePromptStateBuilder.build({
      toolContext: promptToolContext,
      roleResolution,
      messages,
      selectedPromptFeatures: promptFeatures,
      preparedToolCategories,
      goalMode,
      thinkingDepth: thinkingDepth ?? systemConfig.thinkingDepth,
      runProfile,
      contextPhase,
    })
    // 主 Agent 没有角色 Skill；这里只注入本轮命中的能力 Skill 指针。
    let builder = this.contextBuilder.withIdentity(BuiltInPromptCatalog.identities.primaryAgent)
    if (contextPhase === 'operational') {
      builder = builder.registerPromptSegment(
        createSelectedSkillPromptSegment(roleResolution.skillMarkdown)
      )
      builder = builder.registerPromptSegment(
        createThinkingDepthPromptSegment(thinkingDepth ?? systemConfig.thinkingDepth)
      )
    }
    for (const segment of runtimeState.segments) {
      builder = builder.registerPromptSegment(segment)
    }

    const codingContext = activeCodingSignals
      ? this.createCodingContext(messages, activeCodingSignals)
      : null
    const knowledgeContext = activeCodingSignals
      ? this.knowledgeHelper.buildKnowledgeRecallContext(activeCodingSignals.knowledgeHits)
      : null
    const codeRecallContext = activeCodingSignals
      ? this.knowledgeHelper.buildCodeRecallContext(activeCodingSignals.codeKnowledgeHits)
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

    const built = builder.build(
      chatConfig,
      {
        facts: runtimeState.facts,
        overrides: systemConfig.prompt.segmentOverrides,
      },
      {
        promptBudget,
      }
    )

    return {
      systemPrompt: built.systemPrompt,
      stableCutoff: built.stableCutoff,
      promptSegments: built.segments,
      skippedPromptSegments: built.skippedSegments,
      recalledMemories: [],
      devEnvironmentContext: runtimeState.devEnvironmentContext,
    }
  }

  /** 构建本轮轮次上下文载荷。 */
  public buildTurnContextPayload(args: BuildTurnContextPayloadArgs) {
    return this.turnContextPayloadBuilder.build(args)
  }

  /** 如果任务明显涉及代码但还没检查工作区，生成预检提醒。 */
  public buildPreflightReminder(
    codingSignals: Nullable<CodingContextSignals>,
    codingSession: CodingSessionTracker,
    messages: ModelMessage[]
  ): Nullable<string> {
    const snapshot = codingSession.getSnapshot()
    if (snapshot.hasWorkspaceInspection || !codingSignals) return null

    if (!this.contextHelper.hasStrongCodingSignals(codingSignals)) return null

    return this.memoryHelper.buildCodingPreflightReminder(
      this.createCodingContext(messages, codingSignals)
    )
  }

  /** 生成初始编码策略提醒。 */
  public buildInitialStrategyReminder(
    codingSignals: Nullable<CodingContextSignals>,
    messages: ModelMessage[]
  ): Nullable<string> {
    if (!codingSignals || !this.contextHelper.hasStrongCodingSignals(codingSignals)) return null

    return this.memoryHelper.buildInitialCodingStrategyReminder(
      this.createCodingContext(messages, codingSignals)
    )
  }

  /** 若智能体卡住且尚未做工作区检查，生成恢复提醒。 */
  public buildStalledRecoveryReminder(
    codingSignals: Nullable<CodingContextSignals>,
    codingSession: CodingSessionTracker,
    messages: ModelMessage[]
  ): Nullable<string> {
    if (!codingSignals || codingSession.getSnapshot().hasWorkspaceInspection) return null

    return this.memoryHelper.buildStalledCodingRecoveryReminder(
      this.createCodingContext(messages, codingSignals)
    )
  }

  /** 验证失败后如果没有继续排查，生成恢复提醒。 */
  public buildFailedVerificationStalledReminder(
    codingSignals: Nullable<CodingContextSignals>,
    codingSession: CodingSessionTracker,
    messages: ModelMessage[]
  ): Nullable<string> {
    if (!codingSignals) return null

    const failure = codingSession.getSnapshot().activeVerificationFailure
    if (!failure) return null

    return this.memoryHelper.buildFailedVerificationRecoveryReminder({
      ...this.createCodingContext(messages, codingSignals),
      failedCommand: failure.command,
      failureStatus: failure.status,
      failureIssues: failure.issues,
    })
  }

  /** 把初始消息和编码信号合并成记忆辅助器需要的上下文结构。 */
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

export { RunContext }
export { RunContext as AgentRunContextHelper }
