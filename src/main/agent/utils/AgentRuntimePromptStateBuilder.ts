import type { ModelMessage } from 'ai'
import type {
  ChatPromptFeatureId,
  ExecutionTaskPlanStep,
  ExecutionTaskPlanStepStatus,
  SystemMemoryConfig,
  ToolCategoryOverview,
  ToolDescriptor,
  WorkspaceVerificationStatus,
} from '@shared/types'
import type { AgentRoleResolution } from '../AgentRoleEngine'
import type { ToolContext } from '../../tools/ToolTypes'
import {
  createRuntimePromptSegments,
  type RuntimePromptSnapshot,
  type RuntimePromptToolCategorySummary,
} from '../prompts'
import { detectBrowserIntentHint } from './BrowserIntentPromptHelper'
import { detectPlanRequestFromMessages } from './PlanIntentPromptHelper'
import { detectWidgetRequestFromMessages, normalizePromptFeatures } from './PromptFeatureHintHelper'
import { summarizeBrowserWorkspaceAssets } from './BrowserWorkspaceAssetPromptHelper'
import { AgentDevEnvironmentPromptHelper } from './AgentDevEnvironmentPromptHelper'
import { getPromptFeatureLabel } from '../../tools/utils/PromptFeatureToolAccess'

interface BuildRuntimePromptStateArgs {
  toolContext: ToolContext
  roleResolution: AgentRoleResolution
  messages: ModelMessage[]
  selectedPromptFeatures?: ChatPromptFeatureId[]
  stepBudget?: {
    turn: number
    maxSteps: number
  }
  memoryConfig?: SystemMemoryConfig
}

interface RuntimeStateContextResult {
  facts: Record<string, unknown>
  segments: ReturnType<typeof createRuntimePromptSegments>
  devEnvironmentContext: string | null
}

class AgentRuntimePromptStateBuilder {
  private readonly devEnvironmentPromptHelper = new AgentDevEnvironmentPromptHelper()
  private readonly maxToolsPerPromptCategory = 10

  async build({
    toolContext,
    roleResolution,
    messages,
    selectedPromptFeatures,
    stepBudget,
    memoryConfig,
  }: BuildRuntimePromptStateArgs): Promise<RuntimeStateContextResult> {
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
    const devEnvironmentPromptState =
      hasUserWorkspace || roleResolution.workflowType !== 'chat'
        ? await this.devEnvironmentPromptHelper.getDevEnvironmentPromptState(
            toolContext,
            roleResolution,
            activeRootEntry?.source === 'user' ? overview.activeWorkspaceRoot : null
          )
        : {
            devEnvironmentContext: null,
            projectExecutionWorkflow: null,
          }
    const devEnvironmentContext = devEnvironmentPromptState.devEnvironmentContext
    const canRunShellCommands =
      roleResolution.allowedTools.includes('run_command') ||
      roleResolution.allowedTools.includes('run_system_command')
    const systemToolHints = canRunShellCommands
      ? await this.devEnvironmentPromptHelper.getSystemToolPromptHints(toolContext)
      : []
    const recentToolFailures = this.collectRecentToolFailures(messages)
    const enabledToolCategoryOverviews = toolContext.listToolCategories('enabled')
    const allToolCategoryOverviews = toolContext.listToolCategories('all')
    const enabledToolNames = new Set(
      enabledToolCategoryOverviews.flatMap((category) => category.tools.map((tool) => tool.name))
    )
    const requestableToolCategoryOverviews = allToolCategoryOverviews
      .map((entry) => ({
        ...entry,
        tools: entry.tools.filter((tool) => !enabledToolNames.has(tool.name)),
      }))
      .filter((entry) => entry.category.requiresExplicitEnable && entry.tools.length > 0)
    const autoPromptFeatures = [
      userRequestedPlan ? 'plan' : null,
      browserIntentHint ? 'browser' : null,
      detectedWidgetRequest ? 'widget' : null,
    ].filter((feature): feature is ChatPromptFeatureId => feature !== null)
    const hasInternalImplementationAccess =
      toolContext.developerContext === 'self-iteration-workbench'

    const runtimeSnapshot: RuntimePromptSnapshot = {
      locale: toolContext.locale,
      roleLabel: roleResolution.label,
      workflowType: roleResolution.workflowType,
      developerContext: toolContext.developerContext ?? null,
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
        '项目读写默认使用当前激活工作区；非项目临时文件、草稿报告、生成文档写入 session 工区；跨项目读写优先传绝对路径 cwd，不需要为每次操作切换激活工作区；只有主要操作目标整体转移到另一个项目时再切换',
      toolCategories: toolContext.getEnabledToolCategories(),
      toolCapabilityCategories: this.summarizeToolCategories(enabledToolCategoryOverviews),
      requestableToolCapabilityCategories: this.summarizeToolCategories(
        requestableToolCategoryOverviews
      ),
      systemToolHints,
      canRefreshShellEnvironment: toolContext.system.canRefreshShellEnvironment(),
      canStartBackgroundCommands: toolContext.system.canStartBackgroundCommands(),
      modifiedCount,
      modifiedCountIsAcknowledged: snapshot.reminderIssuedForCurrentEdits,
      verificationStatus,
      canUpdatePlan,
      userRequestedPlan,
      executionPlanPreview,
      currentExecutionAdvice: currentExecutionAdvice
        ? `${currentExecutionAdvice.mode} / ${currentExecutionAdvice.title}`
        : null,
      selectedPromptFeatureLabels: enabledPromptFeatures.map(getPromptFeatureLabel),
      autoPromptFeatureLabels: autoPromptFeatures.map(getPromptFeatureLabel),
      recentToolFailures,
      autoMemoryEnabled: memoryConfig?.autoMemoryEnabled ?? true,
      projectExecutionWorkflow: devEnvironmentPromptState.projectExecutionWorkflow,
      stepBudget: stepBudget
        ? {
            turn: stepBudget.turn,
            maxSteps: stepBudget.maxSteps,
            remainingIncludingCurrent: remainingIncludingCurrent ?? 0,
            remainingAfterCurrent: remainingAfterCurrent ?? 0,
          }
        : null,
      devEnvironmentContext,
      browserModeProjectActivityCount: browserModeActive
        ? this.countRecentNonBrowserWorkspaceActivity(messages, browserContext?.workspaceRoot ?? null)
        : null,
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
        internalImplementationAccess: hasInternalImplementationAccess,
        developerContext: toolContext.developerContext ?? null,
      },
      segments: createRuntimePromptSegments(runtimeSnapshot),
      devEnvironmentContext,
    }
  }

  private summarizeToolCategories(
    categories: ToolCategoryOverview[]
  ): RuntimePromptToolCategorySummary[] {
    return categories.map((entry) => ({
      id: entry.category.id,
      label: entry.category.label,
      description: entry.category.description,
      enabled: entry.enabled,
      requiresExplicitEnable: entry.category.requiresExplicitEnable,
      tools: entry.tools
        .slice(0, this.maxToolsPerPromptCategory)
        .map((tool) => this.summarizeTool(tool)),
      hiddenToolCount: Math.max(entry.tools.length - this.maxToolsPerPromptCategory, 0),
    }))
  }

  private summarizeTool(tool: ToolDescriptor): { name: string; description: string } {
    return {
      name: tool.name,
      description: this.compactToolDescription(tool.description),
    }
  }

  private compactToolDescription(description: string): string {
    return description.replace(/\s+/g, ' ').trim().truncate(120)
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

  /**
   * 统计最近若干轮 assistant 消息中，工具调用 cwd 不在 browserWorkspaceRoot 内的次数。
   * 用于在 browser 模式下提示模型：最近是否已在项目工作区持续操作，可考虑退出 browser 模式。
   */
  private countRecentNonBrowserWorkspaceActivity(
    messages: ModelMessage[],
    browserWorkspaceRoot: string | null
  ): number {
    if (!browserWorkspaceRoot) {
      return 0
    }

    let count = 0
    const recentAssistantMessages = messages.filter((m) => m.role === 'assistant').slice(-6)

    for (const message of recentAssistantMessages) {
      if (!Array.isArray(message.content)) {
        continue
      }
      for (const part of message.content) {
        if ((part as { type?: string }).type !== 'tool-call') {
          continue
        }
        const toolArgs = (part as { args?: unknown }).args
        const argsRecord =
          toolArgs && typeof toolArgs === 'object' && !Array.isArray(toolArgs)
            ? (toolArgs as Record<string, unknown>)
            : null
        if (!argsRecord) {
          continue
        }
        const cwd = typeof argsRecord.cwd === 'string' ? argsRecord.cwd.trim() : null
        if (!cwd) {
          continue
        }
        // cwd 不在 browserWorkspaceRoot 下则计为项目活动
        const normalizedBrowserRoot = browserWorkspaceRoot.replace(/[\\/]+$/, '')
        if (
          cwd !== normalizedBrowserRoot &&
          !cwd.startsWith(normalizedBrowserRoot + '/') &&
          !cwd.startsWith(normalizedBrowserRoot + '\\')
        ) {
          count += 1
        }
      }
    }

    return count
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
}

export { AgentRuntimePromptStateBuilder }
export type { BuildRuntimePromptStateArgs, RuntimeStateContextResult }
