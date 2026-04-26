import type { ModelMessage } from 'ai'
import { AppError } from '@shared/error'
import type {
  ChatConfig,
  ExecutionTaskPlanStep,
  ExecutionTaskPlanStepStatus,
  StreamTurnContextPayload,
  SystemDevEnvironmentSummary,
  WorkspaceVerificationStatus,
} from '@shared/types'
import { BuiltInSingleModeSystemPrompt } from '@shared/constants/chat'
import type { AgentRoleResolution } from '../AgentRoleEngine'
import type { CodingContextOptions } from './AgentMemoryHelper'
import type { CodingContextSignals } from './AgentContextHelper'
import type { ContextBuilder } from '../ContextBuilder'
import type { ToolContext } from '../../tools/ToolTypes'
import { isWorkspaceCategory } from '../../tools/ToolCatalog'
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
  messages: ModelMessage[]
  roleResolution: AgentRoleResolution
  toolContext: ToolContext
  identity?: string
  codingSignals: CodingContextSignals | null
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
  history: ModelMessage[]
  toolContext: ToolContext
  allowedTools: string[] | undefined
}

interface RuntimeStateContextResult {
  text: string
  devEnvironmentContext: string | null
}

class AgentRunContextHelper {
  private readonly log = Log.tag('AgentRunContextHelper')
  private readonly devEnvironmentContextCache = new Map<string, CachedDevEnvironmentContext>()

  constructor(
    private readonly contextBuilder: ContextBuilder,
    private readonly contextHelper: AgentContextHelper,
    private readonly memoryHelper: AgentMemoryHelper,
    private readonly knowledgeHelper: AgentKnowledgeHelper,
  ) {}

  async buildSystemPrompt({
    chatConfig,
    messages,
    roleResolution,
    toolContext,
    identity,
    codingSignals,
    stepBudget,
  }: BuildSystemPromptArgs): Promise<{
    systemPrompt: string
    devEnvironmentContext: string | null
    stableCutoff: number
  }> {
    const runtimeState = await this.buildRuntimeStateContext(
      toolContext,
      roleResolution,
      stepBudget
    )
    let builder = identity ? this.contextBuilder.withIdentity(identity) : this.contextBuilder
    builder = builder.withSegment('role', 'stable', roleResolution.systemPrompt)
    builder = builder.withDynamicSegment('runtime-state', runtimeState.text)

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
      builder = builder.withDynamicSegment('coding-knowledge', knowledgeContext)
    }

    if (codeRecallContext) {
      builder = builder.withDynamicSegment('coding-code-rag', codeRecallContext)
    }

    if (recallContext) {
      builder = builder.withDynamicSegment('coding-memory', recallContext)
    }

    if (strategyContext) {
      builder = builder.withDynamicSegment('coding-strategy', strategyContext)
    }

    if (executionGuardrail) {
      builder = builder.withDynamicSegment('coding-guardrail', executionGuardrail)
    }

    return {
      ...builder.build(chatConfig),
      devEnvironmentContext: runtimeState.devEnvironmentContext,
    }
  }

  async buildSingleModeSystemPrompt({
    chatConfig,
    roleResolution,
    toolContext,
    stepBudget,
  }: {
    chatConfig: ChatConfig
    roleResolution: AgentRoleResolution
    toolContext: ToolContext
    stepBudget?: {
      turn: number
      maxSteps: number
    }
  }): Promise<{
    systemPrompt: string
    devEnvironmentContext: string | null
    stableCutoff: number
  }> {
    const runtimeState = await this.buildRuntimeStateContext(
      toolContext,
      roleResolution,
      stepBudget
    )
    let builder = this.contextBuilder.withIdentity(BuiltInSingleModeSystemPrompt)
    builder = builder.withSegment('single-mode-role', 'stable', roleResolution.systemPrompt)
    builder = builder.withDynamicSegment('single-mode-runtime', runtimeState.text)

    return {
      ...builder.build(chatConfig),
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
    history,
    toolContext,
    allowedTools,
  }: BuildTurnContextPayloadArgs): StreamTurnContextPayload {
    const availableTools = toolContext.listTools().map((tool) => tool.name)
    const visibleTools = allowedTools
      ? availableTools.filter((toolName) => allowedTools.includes(toolName))
      : availableTools
    const visibleCategories = roleResolution.enabledToolCategories.filter(
      (categoryId) => !isWorkspaceCategory(categoryId) || toolContext.hasWorkspaceRoot()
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
    const remainingIncludingCurrent = stepBudget
      ? Math.max(stepBudget.maxSteps - stepBudget.turn + 1, 0)
      : null
    const remainingAfterCurrent = stepBudget
      ? Math.max(stepBudget.maxSteps - stepBudget.turn, 0)
      : null
    const lines = [
      '当前运行态：',
      `- 当前界面语言：${toolContext.locale}`,
      `- 当前角色：${roleResolution.label}`,
      `- 浏览器模式：${toolContext.isBrowserModeActive() ? '开启' : '关闭'}`,
      toolContext.isBrowserModeActive() ? `- 当前网站：${browserContext?.url ?? '未知'}` : null,
      toolContext.isBrowserModeActive()
        ? `- 当前网站工区：${browserContext?.workspaceRoot ?? '未知'}`
        : null,
      `- session 工区：${sessionRoot ?? '无'}`,
      `- 激活工作区：${overview.activeWorkspaceRoot ?? '无'}`,
      `- 激活工作区类型：${activeRootEntry?.source ?? '无'}`,
      `- 已登记工作区：${visibleRoots.length ? visibleRoots.join(' | ') : '无'}`,
      `- 工作区默认目标：当前激活工作区；如需其他目录，可先切换工作区或在支持的工具上显式传 cwd`,
      roleResolution.id === 'single-model-agent' && toolContext.isBrowserModeActive()
        ? '- 直连代理混合模式：普通 workspace 工具仍面向 session/项目工作区；browser 工具面向当前网站页面和网站私有工区。'
        : null,
      `- 文件放置策略：临时文件、导出稿、一次性脚本、测试产物放到 session 工区；项目代码、配置、仓库资产放到项目工作区。需要临时产物但当前激活的是项目时，先切回 session 工区再写入。`,
      `- 工具分类：${roleResolution.enabledToolCategories.join(', ') || '无'}`,
      `- shell 环境刷新：${toolContext.system.canRefreshShellEnvironment() ? '允许' : '禁止'}`,
      `- 后台命令：${toolContext.system.canStartBackgroundCommands() ? '允许' : '禁止'}`,
      `- 编码状态：已修改文件 ${modifiedCount} 个，最近验证 ${verificationStatus}`,
      canUpdatePlan
        ? '- 计划维护：多步骤任务先用 update_plan 建立计划；推进过程中持续更新步骤状态，必要时用 get_plan 查看当前计划。'
        : null,
      executionPlanPreview ? `- 当前计划：${executionPlanPreview}` : null,
      currentExecutionAdvice
        ? `- 当前执行建议：${currentExecutionAdvice.mode} / ${currentExecutionAdvice.title}`
        : null,
      stepBudget ? `- 步数预算：第 ${stepBudget.turn} / ${stepBudget.maxSteps} 轮` : null,
      stepBudget ? `- 剩余轮次（含本轮）：${remainingIncludingCurrent}` : null,
      stepBudget ? `- 若本轮继续调用工具，之后还可继续 ${remainingAfterCurrent} 轮` : null,
    ]

    const devEnvironmentContext =
      hasUserWorkspace || roleResolution.workflowType !== 'chat'
        ? await this.getDevEnvironmentContext(
            toolContext,
            roleResolution,
            activeRootEntry?.source === 'user' ? overview.activeWorkspaceRoot : null
          )
        : null

    if (roots.length > visibleRoots.length) {
      lines.push(`- 其余工作区数量：${roots.length - visibleRoots.length}`)
    }

    if (devEnvironmentContext) {
      lines.push(devEnvironmentContext)
    }

    return {
      text: lines.filter(Boolean).join('\n'),
      devEnvironmentContext,
    }
  }

  private formatExecutionPlanPreview(plan: ExecutionTaskPlanStep[]): string | null {
    if (!plan.length) {
      return null
    }

    const preview = plan.slice(0, 6).map((step, index) =>
      `${index + 1}. ${step.title}(${this.formatExecutionPlanStatus(step.status)})`
    )
    if (plan.length > preview.length) {
      preview.push(`还有 ${plan.length - preview.length} 步`)
    }

    return preview.join(' | ')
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

  private formatVerificationStatus(
    status: WorkspaceVerificationStatus | null
  ): string {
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
