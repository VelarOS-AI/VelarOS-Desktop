import type { ModelMessage } from 'ai'

import type {
  CodingContextOptions,
  ContextBuilder,
  PromptStatePreparedToolCategories,
  PromptStateToolContext,
} from '@velaros/agent-runtime'
import {
  BuiltInPromptCatalog,
  createKnowledgePromptSegment,
  createMemoryPromptSegment,
  createRolePromptSegment,
  createSkillPromptSegment,
  createThinkingDepthPromptSegment,
  PromptStateBuilder,
} from '@velaros/agent-runtime'
import { type AgentMemoryHelper } from '@velaros/agent-runtime'
import { AppError } from '@velaros/core/error'
import type {
  ChatConfig,
  ChatPromptFeatureId,
  MemoryRecord,
  MemorySearchResult,
  PromptSegmentTrace,
  RecalledMemoryTrace,
  RunProfileId,
  SkippedPromptSegmentTrace,
  SystemConfig,
} from '@velaros/core/types'
import {
  buildMemoryOverviewSection,
  type KnowledgeContext,
  MemoryOverviewKinds,
} from '@velaros/memory'

import type { ToolContext } from '../../tools/ToolTypes'
import type { WorkspaceAgentSignalsCoordinator } from '../../workspace/domain/signals'
import type { AgentRoleResolution } from '../AgentRoleEngine'
import type { CodingSessionTracker } from '../CodingSessionTracker'
import { DesktopPromptFeaturePolicy } from '../PromptFeaturePolicy'

import type { CodingContextSignals } from './ToolContext'
import { type ToolContextBuilder } from './ToolContext'
import { type BuildTurnContextPayloadArgs, TurnPayload } from './TurnPayload'

const runContextLog = Log.tag('RunContext')

/** 常驻记忆总览每次最多拉取的记忆条数；再由构建器按行/字节双上限截断。 */
const MemoryOverviewFetchLimit = 80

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
  toolContext: ToolContext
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
    private readonly contextHelper: ToolContextBuilder,
    /** 记忆上下文构建器。 */
    private readonly memoryHelper: AgentMemoryHelper,
    /** 知识上下文构建器。 */
    private readonly knowledgeHelper: KnowledgeContext,
    workspaceAgentSignals: WorkspaceAgentSignalsCoordinator,
    /** 已安装的文件式自定义子智能体列表（注入 dispatch 提示词段）。 */
    listCustomSubAgents?: () => Array<{ id: string; description: string; base: string }>
  ) {
    this.runtimePromptStateBuilder = new PromptStateBuilder(
      workspaceAgentSignals,
      DesktopPromptFeaturePolicy,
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
    const promptToolContext: PromptStateToolContext = {
      ...toolContext,
      execution: toolContext.execution!,
      canDispatchSubAgents: !!toolContext.dispatchSubAgent,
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
    const isTinyRunProfile = runProfile === 'tiny'
    // 精简模式压缩系统提示词：只保留最小身份与运行时事实，跳过角色/技能/深度段。
    let builder = identity ? this.contextBuilder.withIdentity(identity) : this.contextBuilder
    if (!isTinyRunProfile) {
      builder = builder.registerPromptSegment(
        createRolePromptSegment(roleResolution.id, roleResolution.systemPrompt)
      )
      builder = builder.registerPromptSegment(
        createSkillPromptSegment(roleResolution.id, roleResolution.skillMarkdown)
      )
    }
    if (!isTinyRunProfile) {
      builder = builder.registerPromptSegment(
        createThinkingDepthPromptSegment(thinkingDepth ?? systemConfig.thinkingDepth)
      )
    }
    for (const segment of runtimeState.segments) {
      builder = builder.registerPromptSegment(segment)
    }
    if (isTinyRunProfile) {
      builder = this.applyTinyPromptSuppressions(builder)
    }

    // 有编码信号时，按记忆/知识辅助器分段注入召回、策略与护栏。
    const effectiveCodingSignals = isTinyRunProfile ? null : codingSignals
    const codingContext = effectiveCodingSignals
      ? this.createCodingContext(messages, effectiveCodingSignals)
      : null
    const knowledgeContext = effectiveCodingSignals
      ? this.knowledgeHelper.buildKnowledgeRecallContext(effectiveCodingSignals.knowledgeHits)
      : null
    const codeRecallContext = effectiveCodingSignals
      ? this.knowledgeHelper.buildCodeRecallContext(effectiveCodingSignals.codeKnowledgeHits)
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
      recalledMemories: this.buildRecalledMemoryTraces(effectiveCodingSignals),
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
  }: {
    chatConfig: ChatConfig
    systemConfig: SystemConfig
    messages: ModelMessage[]
    roleResolution: AgentRoleResolution
    toolContext: ToolContext
    codingSignals?: LooseOptional<CodingContextSignals>
    thinkingDepth?: LooseOptional<SystemConfig['thinkingDepth']>
    promptFeatures?: ChatPromptFeatureId[]
    preparedToolCategories?: PromptStatePreparedToolCategories
    goalMode?: boolean
    runProfile?: LooseOptional<RunProfileId>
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
    const promptToolContext: PromptStateToolContext = {
      ...toolContext,
      execution: toolContext.execution!,
      canDispatchSubAgents: !!toolContext.dispatchSubAgent,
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
    })
    const isTinyRunProfile = runProfile === 'tiny'
    let builder = this.contextBuilder.withIdentity(
      isTinyRunProfile ? '你是 VelarOS Desktop。' : BuiltInPromptCatalog.identities.primaryAgent
    )
    if (!isTinyRunProfile) {
      builder = builder.registerPromptSegment(
        createRolePromptSegment('primary-agent', roleResolution.systemPrompt)
      )
      builder = builder.registerPromptSegment(
        createSkillPromptSegment(roleResolution.id, roleResolution.skillMarkdown)
      )
    }
    if (!isTinyRunProfile) {
      builder = builder.registerPromptSegment(
        createThinkingDepthPromptSegment(thinkingDepth ?? systemConfig.thinkingDepth)
      )
    }
    for (const segment of runtimeState.segments) {
      builder = builder.registerPromptSegment(segment)
    }
    if (isTinyRunProfile) {
      builder = this.applyTinyPromptSuppressions(builder)
    }

    // 常驻记忆总览：user/feedback/reference 的紧凑索引，始终注入（非编码任务也需要）。
    if (!isTinyRunProfile) {
      builder = await this.registerMemoryOverviewSegment(builder, toolContext)
    }

    const effectiveCodingSignals = isTinyRunProfile ? null : codingSignals
    const codingContext = effectiveCodingSignals
      ? this.createCodingContext(messages, effectiveCodingSignals)
      : null
    const knowledgeContext = effectiveCodingSignals
      ? this.knowledgeHelper.buildKnowledgeRecallContext(effectiveCodingSignals.knowledgeHits)
      : null
    const codeRecallContext = effectiveCodingSignals
      ? this.knowledgeHelper.buildCodeRecallContext(effectiveCodingSignals.codeKnowledgeHits)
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
      recalledMemories: this.buildRecalledMemoryTraces(effectiveCodingSignals),
      devEnvironmentContext: runtimeState.devEnvironmentContext,
    }
  }

  /** 构建本轮轮次上下文载荷。 */
  public buildTurnContextPayload(args: BuildTurnContextPayloadArgs) {
    return this.turnContextPayloadBuilder.build(args)
  }

  private applyTinyPromptSuppressions(builder: ContextBuilder): ContextBuilder {
    return [
      'core.brand-voice',
      'runtime.workspace-roots',
      'runtime.workspace-fs-touch-hint',
      'runtime.workspace-active-editor-hint',
      'runtime.project-ai-rules',
      'runtime.browser-intent',
      'runtime.browser',
      'runtime.browser-assets',
      'runtime.file-placement',
      'runtime.project-execution-workflow',
      'runtime.dev-workbench-workflow',
      'runtime.memory-management-workflow',
      'runtime.tool-capability-map',
      'runtime.run-profile',
      'runtime.memory-autonomy',
      'runtime.memory-manual-only',
      'runtime.memory-routing',
      'runtime.selected-capability-hints',
      'runtime.office-authoring-guidance',
      'runtime.system-tools',
      'runtime.coding-session',
      'runtime.active-context',
      'runtime.active-context-governance',
      'runtime.plan-maintenance',
      'runtime.execution-plan',
      'runtime.execution-advice',
      'runtime.interaction-recovery',
      'runtime.datetime',
    ].reduce(
      (current, segmentId) =>
        current.withoutPromptSegment(segmentId, '精简运行配置已抑制该片段'),
      builder
    )
  }

  /**
   * 注入常驻记忆总览段。
   *
   * 拉取 user/feedback/reference 记忆压成紧凑索引常驻 system prompt；失败只记日志并跳过，
   * 绝不阻断提示词构建。
   */
  private async registerMemoryOverviewSegment(
    builder: ContextBuilder,
    toolContext: ToolContext
  ): Promise<ContextBuilder> {
    try {
      const memories = await toolContext.memory.listMemories({
        kinds: [...MemoryOverviewKinds],
        limit: MemoryOverviewFetchLimit,
      })
      const section = buildMemoryOverviewSection(memories)
      if (!section) return builder

      return builder.registerPromptSegment(createMemoryPromptSegment('memory-overview', section))
    } catch (error) {
      runContextLog.debug('failed to build memory overview segment; skipping', {
        error: AppError.getMessage(error),
      })
      return builder
    }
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

  private buildRecalledMemoryTraces(
    signals: LooseOptional<CodingContextSignals>
  ): RecalledMemoryTrace[] {
    if (!signals) return []

    const records: RecalledMemoryTrace[] = []
    const seen = new Set<string>()

    const pushMemory = (
      memory: Nullable<MemoryRecord>,
      sourceRole: RecalledMemoryTrace['sourceRole']
    ): void => {
      if (!memory || seen.has(memory.id)) return

      seen.add(memory.id)
      records.push({
        id: memory.id,
        kind: memory.kind,
        title: memory.title,
        summary: memory.summary,
        excerpt: this.buildMemoryTraceExcerpt(memory),
        source: memory.source,
        sourceRole,
        tags: memory.tags.slice(0, 6),
        updatedAt: memory.updatedAt,
        ...this.buildMemoryTraceScore(memory),
      })
    }

    pushMemory(signals.projectMemory, 'project')
    pushMemory(signals.taskMemory, 'task')
    signals.recentSessions.slice(0, 3).forEach((memory) => pushMemory(memory, 'session'))

    return records
  }

  private buildMemoryTraceExcerpt(memory: MemoryRecord | MemorySearchResult): string {
    const snippet = (memory as { snippet?: unknown }).snippet
    const source = trimmedStringOrEmpty(snippet) || memory.summary.trim() || memory.content.trim()
    return source.length > 240 ? `${source.slice(0, 240).trimEnd()}...` : source
  }

  private buildMemoryTraceScore(memory: MemoryRecord): Partial<Pick<RecalledMemoryTrace, 'score'>> {
    const score = (memory as { score?: unknown }).score
    return isNumber(score) ? { score } : {}
  }
}

export { RunContext }
export { RunContext as AgentRunContextHelper }
