import type { ModelMessage } from 'ai'
import { AppError } from '@shared/error'
import type {
  ChatConfig,
  ChatPromptFeatureId,
  ExecutionTaskPlanStep,
  ExecutionTaskPlanStepStatus,
  PromptSegmentTrace,
  SkippedPromptSegmentTrace,
  StreamTurnContextPayload,
  SystemDevEnvironmentSummary,
  SystemConfig,
  WorkspaceVerificationStatus,
} from '@shared/types'
import type { AgentRoleResolution } from '../AgentRoleEngine'
import type { CodingContextOptions } from './AgentMemoryHelper'
import type { CodingContextSignals } from './AgentContextHelper'
import type { ContextBuilder } from '../ContextBuilder'
import type { ToolContext } from '../../tools/ToolTypes'
import { isToolCategoryAvailable } from '../../tools/utils/ToolAccessPolicy'
import {
  BuiltInPromptCatalog,
  createKnowledgePromptSegment,
  createMemoryPromptSegment,
  createRolePromptSegment,
  createSkillPromptSegment,
  createRuntimePromptSegments,
  type RuntimePromptSnapshot,
} from '../prompts'
import { detectBrowserIntentHint } from './BrowserIntentPromptHelper'
import { detectPlanRequestFromMessages } from './PlanIntentPromptHelper'
import { detectWidgetRequestFromMessages, normalizePromptFeatures } from './PromptFeatureHintHelper'
import { summarizeBrowserWorkspaceAssets } from './BrowserWorkspaceAssetPromptHelper'
import { AgentContextHelper } from './AgentContextHelper'
import { AgentKnowledgeHelper } from './AgentKnowledgeHelper'
import { AgentMemoryHelper } from './AgentMemoryHelper'
import type { CodingSessionTracker } from '../CodingSessionTracker'

const DEV_ENVIRONMENT_CACHE_TTL_MS = 15_000

interface CachedDevEnvironmentContext {
  expiresAt: number
  context: string | null
}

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

interface BuildTurnContextPayloadArgs {
  turn: number
  roleResolution: AgentRoleResolution
  roleRuntimeModel: StreamTurnContextPayload['roleRuntimeModel']
  systemPrompt: string
  devEnvironmentContext: string | null
  stableCutoff: number
  promptSegments: PromptSegmentTrace[]
  skippedPromptSegments: SkippedPromptSegmentTrace[]
  history: ModelMessage[]
  toolContext: ToolContext
  allowedTools: string[] | undefined
}

interface RuntimeStateContextResult {
  facts: Record<string, unknown>
  segments: ReturnType<typeof createRuntimePromptSegments>
  devEnvironmentContext: string | null
}

class AgentRunContextHelper {
  private readonly log = Log.tag('AgentRunContextHelper')
  private readonly devEnvironmentContextCache = new Map<string, CachedDevEnvironmentContext>()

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
    const runtimeState = await this.buildRuntimeStateContext(
      toolContext,
      roleResolution,
      messages,
      promptFeatures,
      stepBudget
    )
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
    const runtimeState = await this.buildRuntimeStateContext(
      toolContext,
      roleResolution,
      messages,
      promptFeatures,
      stepBudget
    )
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

  buildTurnContextPayload({
    turn,
    roleResolution,
    roleRuntimeModel,
    systemPrompt,
    devEnvironmentContext,
    stableCutoff,
    promptSegments,
    skippedPromptSegments,
    history,
    toolContext,
    allowedTools,
  }: BuildTurnContextPayloadArgs): StreamTurnContextPayload {
    const availableTools = toolContext.listTools().map((tool) => tool.name)
    const visibleTools = allowedTools
      ? availableTools.filter((toolName) => allowedTools.includes(toolName))
      : availableTools
    const visibleCategories = toolContext.getEnabledToolCategories().filter((categoryId) =>
      isToolCategoryAvailable(categoryId, {
        roleId: roleResolution.id,
        browserModeActive: toolContext.isBrowserModeActive(),
        hasWorkspaceRoot: toolContext.hasWorkspaceRoot(),
      })
    )

    return {
      kind: 'turn-context',
      turn,
      roleId: roleResolution.id,
      roleLabel: roleResolution.label,
      roleDescription: roleResolution.description,
      workflowType: roleResolution.workflowType,
      roleExpectedOutput: roleResolution.contract.expectedOutputKind,
      roleSkillMarkdown: roleResolution.skillMarkdown,
      roleRouteNote: roleResolution.routeNote,
      roleRuntimeModel,
      systemPrompt,
      devEnvironmentContext,
      stableCutoff,
      promptSegments,
      skippedPromptSegments,
      messages: history.map((message) => ({
        role: message.role,
        content: this.serializeDebugContent(message.content),
      })),
      allowedTools: visibleTools,
      enabledToolCategories: visibleCategories,
    }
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

  private async buildRuntimeStateContext(
    toolContext: ToolContext,
    roleResolution: AgentRoleResolution,
    messages: ModelMessage[],
    selectedPromptFeatures?: ChatPromptFeatureId[],
    stepBudget?: {
      turn: number
      maxSteps: number
    }
  ): Promise<RuntimeStateContextResult> {
    const overview = toolContext.system.getOverview()
    const browserContext = toolContext.browser.getContext()
    const roots = overview.workspaceRoots
    const sessionRoot = roots.find((entry) => entry.source === 'session')?.path ?? null
    const activeRootEntry = roots.find((entry) => entry.active) ?? null
    const hasUserWorkspace = roots.some((entry) => entry.source === 'user')
    const visibleRoots = roots.slice(0, 4).map((entry) => `[${entry.source}] ${entry.path}`)
    const snapshot = toolContext.codingSession.getSnapshot()
    const verificationStatus = this.formatVerificationStatus(snapshot.latestVerificationStatus)
    const modifiedCount = snapshot.modifiedPaths.length
    const currentExecutionPlan = toolContext.execution?.getCurrentPlan() ?? []
    const executionPlanPreview = this.formatExecutionPlanPreview(currentExecutionPlan)
    const currentExecutionAdvice = toolContext.execution?.getCurrentExecutionAdvice() ?? null
    const canUpdatePlan = roleResolution.allowedTools.includes('update_plan')
    const promptFeatures = normalizePromptFeatures(selectedPromptFeatures)
    const enabledPromptFeatures = [
      ...new Set([
        ...promptFeatures,
        ...(toolContext.codingSession.getEnabledPromptFeatures?.() ?? []),
      ]),
    ]
    const selectedPromptFeatureSet = new Set(enabledPromptFeatures)
    const detectedWidgetRequest = detectWidgetRequestFromMessages(messages)
    const userRequestedPlan =
      selectedPromptFeatureSet.has('plan') || detectPlanRequestFromMessages(messages)
    const browserModeActive = toolContext.isBrowserModeActive()
    const browserToolsLoaded =
      roleResolution.allowedTools.includes('enter_browser_site') &&
      toolContext.codingSession.hasToolCategoryAccess('browser') &&
      toolContext.codingSession.hasPromptFeatureAccess?.('browser') !== false
    const browserIntentHint = detectBrowserIntentHint(messages, {
      browserModeActive,
      browserToolsAvailable: browserToolsLoaded,
      browserToolsRequestable:
        roleResolution.allowedTools.includes('enter_browser_site') &&
        roleResolution.allowedTools.includes('enable_tool_categories'),
      externalUrlToolAvailable: roleResolution.allowedTools.includes('open_url'),
      currentBrowserUrl: browserContext?.url ?? null,
    })
    const browserAssetSummary =
      browserModeActive && browserContext
        ? await summarizeBrowserWorkspaceAssets(toolContext.browser, browserContext)
        : null
    const remainingIncludingCurrent = stepBudget
      ? Math.max(stepBudget.maxSteps - stepBudget.turn + 1, 0)
      : null
    const remainingAfterCurrent = stepBudget
      ? Math.max(stepBudget.maxSteps - stepBudget.turn, 0)
      : null
    const devEnvironmentContext =
      hasUserWorkspace || roleResolution.workflowType !== 'chat'
        ? await this.getDevEnvironmentContext(
            toolContext,
            roleResolution,
            activeRootEntry?.source === 'user' ? overview.activeWorkspaceRoot : null
          )
        : null
    const canRunShellCommands =
      roleResolution.allowedTools.includes('run_command') ||
      roleResolution.allowedTools.includes('run_system_command')
    const systemToolHints = canRunShellCommands
      ? await this.getSystemToolPromptHints(toolContext)
      : []
    const recentToolFailures = this.collectRecentToolFailures(messages)

    const runtimeSnapshot: RuntimePromptSnapshot = {
      locale: toolContext.locale,
      roleLabel: roleResolution.label,
      browserModeActive,
      browserUrl: browserContext?.url ?? null,
      browserWorkspaceRoot: browserContext?.workspaceRoot ?? null,
      browserIntentHint,
      browserAssetSummary,
      sessionRoot,
      activeWorkspaceRoot: overview.activeWorkspaceRoot,
      activeWorkspaceRootSource: activeRootEntry?.source ?? null,
      visibleRoots,
      hiddenRootCount: Math.max(roots.length - visibleRoots.length, 0),
      workspaceDefaultTarget:
        '项目读写默认使用当前激活工作区；非项目临时文件、草稿报告、生成文档写入 session 工区；跨项目读写优先在支持的工具上显式传 cwd，只有需要改变默认目标时才切换工作区',
      toolCategories: toolContext.getEnabledToolCategories(),
      systemToolHints,
      canRefreshShellEnvironment: toolContext.system.canRefreshShellEnvironment(),
      canStartBackgroundCommands: toolContext.system.canStartBackgroundCommands(),
      modifiedCount,
      verificationStatus,
      canUpdatePlan,
      userRequestedPlan,
      executionPlanPreview,
      currentExecutionAdvice: currentExecutionAdvice
        ? `${currentExecutionAdvice.mode} / ${currentExecutionAdvice.title}`
        : null,
      selectedPromptFeatures: enabledPromptFeatures,
      autoPromptFeatures: [
        userRequestedPlan ? 'plan' : null,
        browserIntentHint ? 'browser' : null,
        detectedWidgetRequest ? 'widget' : null,
      ].filter((feature): feature is ChatPromptFeatureId => feature !== null),
      recentToolFailures,
      stepBudget: stepBudget
        ? {
            turn: stepBudget.turn,
            maxSteps: stepBudget.maxSteps,
            remainingIncludingCurrent: remainingIncludingCurrent ?? 0,
            remainingAfterCurrent: remainingAfterCurrent ?? 0,
          }
        : null,
      devEnvironmentContext,
    }

    return {
      facts: {
        locale: toolContext.locale,
        roleId: roleResolution.id,
        workflowType: roleResolution.workflowType,
        browserModeActive: runtimeSnapshot.browserModeActive,
        hasBrowserContext: !!browserContext,
        hasBrowserIntent: !!browserIntentHint,
        hasBrowserAssets: !!browserAssetSummary,
        browserIntentTargetUrl: browserIntentHint?.targetUrl ?? null,
        hasUserWorkspace,
        hasActiveWorkspace: !!overview.activeWorkspaceRoot,
        activeWorkspaceRootSource: runtimeSnapshot.activeWorkspaceRootSource,
        canRefreshShellEnvironment: runtimeSnapshot.canRefreshShellEnvironment,
        canStartBackgroundCommands: runtimeSnapshot.canStartBackgroundCommands,
        hasModifiedFiles: modifiedCount > 0,
        latestVerificationStatus: snapshot.latestVerificationStatus,
        canUpdatePlan,
        userRequestedPlan,
        selectedPromptFeatures: enabledPromptFeatures,
        hasSelectedPromptFeatures: enabledPromptFeatures.length > 0,
        shouldInjectVisualWidgetPrompt:
          selectedPromptFeatureSet.has('widget') || detectedWidgetRequest,
        hasExecutionPlan: !!executionPlanPreview,
        hasExecutionAdvice: !!currentExecutionAdvice,
        hasRecentToolFailures: recentToolFailures.length >= 2,
        hasDevEnvironmentContext: !!devEnvironmentContext,
      },
      segments: createRuntimePromptSegments(runtimeSnapshot),
      devEnvironmentContext,
    }
  }

  private formatExecutionPlanPreview(plan: ExecutionTaskPlanStep[]): string | null {
    if (!plan.length) {
      return null
    }

    const preview = plan
      .slice(0, 6)
      .map(
        (step, index) =>
          `${index + 1}. ${step.title}(${this.formatExecutionPlanStatus(step.status)})`
      )
    if (plan.length > preview.length) {
      preview.push(`还有 ${plan.length - preview.length} 步`)
    }

    return preview.join(' | ')
  }

  private async getSystemToolPromptHints(toolContext: ToolContext) {
    try {
      return await toolContext.system.getSystemToolPromptHints()
    } catch (error) {
      this.log.debug('system tool prompt hints unavailable', {
        sessionId: toolContext.sessionId,
        error: AppError.getMessage(error),
      })
      return []
    }
  }

  private collectRecentToolFailures(messages: ModelMessage[]): string[] {
    const failures: string[] = []

    for (let index = messages.length - 1; index >= 0 && failures.length < 4; index -= 1) {
      const message = messages[index]
      if (message.role !== 'tool' || !Array.isArray(message.content)) {
        continue
      }

      for (const part of [...message.content].reverse()) {
        if (part.type !== 'tool-result') {
          continue
        }

        const output = part.output
        const value =
          output && typeof output === 'object' && 'value' in output
            ? String(output.value ?? '')
            : ''
        const isErrorOutput =
          output && typeof output === 'object' && Reflect.get(output, 'type') === 'error-text'
        const looksLikeFailure =
          isErrorOutput ||
          /^Error:/i.test(value) ||
          /command not found|not found|success":false/i.test(value)

        if (looksLikeFailure) {
          failures.push(`${part.toolName}: ${value.replace(/\s+/g, ' ').trim().truncate(140)}`)
        }
      }
    }

    return failures
  }

  private formatExecutionPlanStatus(status: ExecutionTaskPlanStepStatus): string {
    switch (status) {
      case 'pending':
        return '待处理'
      case 'delegated':
        return '已委派'
      case 'running':
        return '进行中'
      case 'completed':
        return '完成'
      case 'failed':
        return '失败'
      case 'skipped':
        return '跳过'
    }
  }

  private async getDevEnvironmentContext(
    toolContext: ToolContext,
    roleResolution: AgentRoleResolution,
    activeWorkspaceRoot: string | null
  ): Promise<string | null> {
    const cacheKey = `${toolContext.sessionId}::${roleResolution.id}::${activeWorkspaceRoot ?? 'none'}`
    const cached = this.devEnvironmentContextCache.get(cacheKey)

    if (cached && cached.expiresAt > Date.now()) {
      return cached.context
    }

    try {
      const summary = await toolContext.system.summarizeCurrentDevEnvironment({
        rootPaths: activeWorkspaceRoot ? [activeWorkspaceRoot] : undefined,
        maxDepth: activeWorkspaceRoot ? 3 : undefined,
        limit: 12,
        logLimit: 3,
        processLimit: 3,
        portLimit: 8,
      })
      const context = this.formatDevEnvironmentContext(summary)

      this.devEnvironmentContextCache.set(cacheKey, {
        expiresAt: Date.now() + DEV_ENVIRONMENT_CACHE_TTL_MS,
        context,
      })

      return context
    } catch (error) {
      this.log.debug('dev environment summary unavailable', {
        sessionId: toolContext.sessionId,
        roleId: roleResolution.id,
        activeWorkspaceRoot,
        error: AppError.getMessage(error),
      })

      this.devEnvironmentContextCache.set(cacheKey, {
        expiresAt: Date.now() + DEV_ENVIRONMENT_CACHE_TTL_MS,
        context: null,
      })

      return null
    }
  }

  private formatDevEnvironmentContext(summary: SystemDevEnvironmentSummary): string | null {
    const lines: string[] = ['当前开发环境判断：', `- 现场摘要：${summary.headline}`]
    const activeProject = summary.activeProject.project
    const projectContext = summary.projectContext

    if (activeProject) {
      lines.push(
        `- 活跃项目候选：${activeProject.name}（置信度 ${Math.round(summary.activeProject.confidence * 100)}%）`
      )
    }

    if (projectContext?.gitStatus) {
      const branch = projectContext.gitStatus.branch ?? '未知'
      const dirtyText = projectContext.gitStatus.isClean
        ? '工作区干净'
        : `有 ${projectContext.gitStatus.changedFiles} 个改动文件`
      lines.push(`- Git：${branch}，${dirtyText}`)
    }

    if (projectContext?.runningTasks.length) {
      lines.push(
        `- 后台任务：${projectContext.runningTasks
          .slice(0, 2)
          .map((task) => `${task.command.truncate(48)} (#${task.pid})`)
          .join(' | ')}`
      )
    }

    if (projectContext?.openPorts.length) {
      lines.push(
        `- 监听端口：${projectContext.openPorts
          .slice(0, 5)
          .map((port) => String(port.port))
          .join(', ')}`
      )
    }

    if (summary.relatedProcesses.length) {
      lines.push(
        `- 相关进程：${summary.relatedProcesses
          .slice(0, 2)
          .map((association) => `${association.process.name}#${association.process.pid}`)
          .join(' | ')}`
      )
    }

    if (summary.risks.length) {
      lines.push(`- 风险：${summary.risks.slice(0, 2).join('；')}`.truncate(220))
    }

    if (summary.recentLogs.length) {
      lines.push(
        `- 最近日志：${summary.recentLogs
          .slice(0, 2)
          .map((entry) => `${entry.summary} -> ${entry.excerpt.replace(/\s+/g, ' ').truncate(72)}`)
          .join(' | ')}`
      )
    }

    if (summary.suggestedNextStep) {
      lines.push(`- 使用建议：${summary.suggestedNextStep}`)
    }

    lines.push('- 使用原则：把这份判断当作先验线索；若用户消息或实时工具结果冲突，以后者为准。')

    const content = lines.join('\n').trim()
    return content || null
  }

  private formatVerificationStatus(status: WorkspaceVerificationStatus | null): string {
    switch (status) {
      case 'passed':
        return '通过'
      case 'failed':
        return '失败'
      case 'timed-out':
        return '超时'
      case 'unknown':
        return '未知'
      case null:
      case undefined:
        return '无'
      default:
        return String(status)
    }
  }

  private summarizeBinaryValue(value: unknown): unknown {
    if (typeof value === 'string') {
      return `[base64 ${Math.ceil((value.length * 3) / 4)} bytes]`
    }

    if (value instanceof URL) {
      return value.toString()
    }

    if (value instanceof ArrayBuffer) {
      return `[binary ${value.byteLength} bytes]`
    }

    if (ArrayBuffer.isView(value)) {
      return `[binary ${value.byteLength} bytes]`
    }

    return value
  }

  private serializeDebugContent(content: ModelMessage['content']): unknown {
    if (typeof content === 'string') {
      return content
    }

    if (!Array.isArray(content)) {
      return content
    }

    return content.map((part) => {
      if (typeof part !== 'object' || part === null) {
        return part
      }

      if (Reflect.get(part, 'type') === 'image' && Reflect.has(part, 'image')) {
        return {
          ...part,
          image: this.summarizeBinaryValue(Reflect.get(part, 'image')),
        }
      }

      if (Reflect.get(part, 'type') === 'file' && Reflect.has(part, 'data')) {
        return {
          ...part,
          data: this.summarizeBinaryValue(Reflect.get(part, 'data')),
        }
      }

      return JSON.parse(JSON.stringify(part))
    })
  }
}

export { AgentRunContextHelper }
