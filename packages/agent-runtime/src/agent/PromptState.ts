import type { ModelMessage } from 'ai'

import { isArray, isEmpty, isObject, isPlainObject,isString, isTrue, toNullable, truncate } from '@velaros/core'
import { isRunProfileId } from '@velaros/core/constants/runProfiles'
import {
  isProjectWorkspaceRootSource,
  WorkspaceRootSource,
  type WorkspaceSpaceKind,
} from '@velaros/core/constants/workspaceSpaces'
import { logRuntime } from '@velaros/core/logger'
import type {
  ActiveContextArtifact,
  ActiveContextGovernanceOptions,
  ActiveContextGovernanceReport,
  AgentContextPhase,
  AgentDeveloperContext,
  AgentRoleId,
  AgentSkillDescriptor,
  AgentSurfaceId,
  BrowserSiteContext,
  ChatPromptFeatureId,
  ExecutionTaskPlanStep,
  ExecutionTaskPlanStepStatus,
  RunProfileId,
  RunProfileSelectionId,
  SystemOverview,
  SystemToolPromptHint,
  ThinkingDepth,
  ToolAvailabilityScope,
  ToolCategoryOverview,
  ToolDescriptor,
  ToolSurfaceProfileId,
  WorkflowType,
  WorkspaceVerificationStatus,
} from '@velaros/core/types'
import { getGoalLifecycleStatus, isGoalArtifact } from '@velaros/core/utils/goalLifecycle'

import { isExecutionModeSelected } from '../execution-modes'
import {
  createRuntimePromptSegments,
  type RuntimePromptSnapshot,
  type RuntimePromptToolCategorySummary,
} from '../prompts'
import { defaultRuntimePromptFeaturePolicy, type RuntimePromptFeaturePolicy } from '../tools'

import { CompactionSummaryMarker } from './history/contextOSMessage'
import {
  detectBrowserIntentHint,
  ProjectAiRulesPrompt,
  summarizeBrowserWorkspaceAssets,
} from './prompt'

interface PromptStateToolOutputRecord {
  type?: unknown
  value?: unknown
}

interface PromptStateToolCallPart {
  type?: unknown
  args?: unknown
}

interface PromptStateRoleResolution {
  id: AgentRoleId
  label: string
  workflowType: WorkflowType
  allowedTools: string[]
  skillDescriptors?: AgentSkillDescriptor[]
}

interface PromptStateCodingSession {
  getSnapshot(): {
    latestVerificationStatus: Nullable<WorkspaceVerificationStatus>
    modifiedPaths: string[]
    reminderIssuedForCurrentEdits: boolean
  }
  hasToolCategoryAccess(categoryId: string): boolean
  hasPromptFeatureAccess: (feature: ChatPromptFeatureId) => boolean
  isMemoryAutonomyEnabled: () => boolean
  getEnabledPromptFeatures: () => ChatPromptFeatureId[]
  getEnabledToolCategories(): string[]
  getActiveWorkspaceSpace(): WorkspaceSpaceKind
  getToolSurfaceProfile: () => ToolSurfaceProfileId
  getRunProfile: () => Nullable<RunProfileSelectionId>
}

interface PromptStateSystemApi {
  getOverview(): SystemOverview
  canRefreshShellEnvironment(): boolean
  canStartBackgroundCommands(): boolean
}

interface PromptStateBrowserApi {
  getContext(): Nullable<BrowserSiteContext>
  listFiles(options: {
    path?: string
    recursive?: boolean
    maxDepth?: number
    limit?: number
  }): Promise<Array<{ path: string; type: 'file' | 'directory' }>>
}

interface PromptStateExecutionApi {
  getCurrentPlan(): ExecutionTaskPlanStep[]
  getCurrentExecutionAdvice(): Nullable<{ mode: string; title: string }>
}

interface PromptStateSkillsApi {
  listRoleSkills(): AgentSkillDescriptor[]
}

interface PromptStateActiveContextApi {
  listActiveContextArtifacts(options?: {
    status?: 'active' | 'completed' | 'archived' | 'all'
    kinds?: Array<'plan' | 'decision' | 'requirement'>
    workspaceRoot?: LooseOptional<string>
  }): Promise<ActiveContextArtifact[]>
  assessActiveContextGovernance(
    options?: ActiveContextGovernanceOptions
  ): Promise<ActiveContextGovernanceReport>
}

interface PromptStateToolContext {
  locale: RuntimePromptSnapshot['locale']
  sessionId: string
  developerContext?: LooseOptional<AgentDeveloperContext>
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  codingSession: PromptStateCodingSession
  system: PromptStateSystemApi
  browser: PromptStateBrowserApi
  skills?: PromptStateSkillsApi
  execution: PromptStateExecutionApi
  activeContext: PromptStateActiveContextApi
  isBrowserModeActive(): boolean
  getEnabledToolCategories(): string[]
  listToolCategories(scope: ToolAvailabilityScope): ToolCategoryOverview[]
  canDispatchSubAgents?: boolean
  workspaceCrew?: {
    listInstances: () => RuntimePromptSnapshot['workspaceCrewInstances']
  }
}

interface PromptStateWorkspaceSignalsCoordinator {
  consumeHintsForAgentTurn(
    codingSession: unknown,
    activeWorkspaceRoot: Nullable<string>,
    sessionId: string
  ): {
    workspaceCollaborationHint?: LooseOptional<string>
  }
}

interface BuildRuntimePromptStateArgs {
  toolContext: PromptStateToolContext
  roleResolution: PromptStateRoleResolution
  messages: ModelMessage[]
  selectedPromptFeatures?: ChatPromptFeatureId[]
  preparedToolCategories?: PromptStatePreparedToolCategories
  goalMode?: boolean
  thinkingDepth?: LooseOptional<ThinkingDepth>
  runProfile?: LooseOptional<RunProfileId>
  contextPhase?: AgentContextPhase
}

interface PromptStatePreparedToolCategories {
  enabled: ToolCategoryOverview[]
  all: ToolCategoryOverview[]
}

interface RuntimeStateContextResult {
  facts: Record<string, unknown>
  segments: ReturnType<typeof createRuntimePromptSegments>
  devEnvironmentContext: Nullable<string>
}

function isSessionActiveDirectiveArtifact(artifact: ActiveContextArtifact): boolean {
  return artifact.kind === 'requirement' && isTrue(artifact.metadata?.directive)
}

interface HtmlArtifactPromptTurnInput {
  selectedPromptFeatureSet: ReadonlySet<ChatPromptFeatureId>
  messages: ModelMessage[]
  workflowType: WorkflowType
}

const HTML_ARTIFACT_SUMMARY_SIGNAL =
  /(?:总结|汇总|复盘|报告|结论|收尾|最终说明|最终总结|summary|recap|report|retrospective)/iu
const HTML_ARTIFACT_VISUAL_SIGNAL =
  /(?:可视化|图表|绘图|架构图|流程图|关系图|时序图|预览|原型|看板|仪表盘|chart|diagram|flowchart|dashboard|prototype|preview|artifact|html|svg|canvas)/iu
const HTML_ARTIFACT_PAGE_SIGNAL =
  /(?:(?:生成|设计|创建|做|画|展示|预览).{0,16}(?:页面|界面|原型)|(?:页面|界面|原型).{0,16}(?:生成|设计|创建|做|画|展示|预览))/iu
const HTML_ARTIFACT_ANALYSIS_SIGNAL =
  /(?:分析|对比|评估|梳理|展示).*(?:数据|趋势|结果|报告|图|表|可视化|方案|架构|流程)|(?:数据|趋势|结果|报告|图|表|可视化|方案|架构|流程).*(?:分析|对比|评估|梳理|展示)/iu
const HTML_ARTIFACT_CODE_WORK_SIGNAL =
  /(?:修复|实现|改一下|查一下|跑一下|测试|重构|代码|后端|前端|组件|文件|函数|接口|fix|implement|debug|refactor|test)/iu
const HTML_ARTIFACT_META_WORK_SIGNAL =
  /(?:(?:html|artifact|iframe|dom\s*patch|stream|流式|协议|解析器|parser|runtime).{0,24}(?:协议|包|解析|实现|完善|优化|集成|触发|修复|测试|代码)|(?:协议|包|解析|实现|完善|优化|集成|触发|修复|测试|代码).{0,24}(?:html|artifact|iframe|dom\s*patch|stream|流式|协议|解析器|parser|runtime))/iu

function readPromptMessageText(message: ModelMessage): string {
  const content = message.content as unknown

  if (isString(content)) return content
  if (!isArray(content)) return ''

  return content
    .map((part) => {
      if (isString(part)) return part
      if (!isObject(part)) return ''

      const record = part as Record<string, unknown>
      return record.type === 'text' && isString(record.text) ? record.text : ''
    })
    .filter(Boolean)
    .join('\n')
}

function readLatestUserTurnText(messages: ModelMessage[]): Nullable<string> {
  const latestMessage = messages.at(-1)
  if (!latestMessage || latestMessage.role !== 'user') return null

  const text = readPromptMessageText(latestMessage).replace(/\s+/g, ' ').trim()
  return text || null
}

function isProjectWorkflow(workflowType: WorkflowType): boolean {
  return workflowType === 'coding-task' || workflowType === 'architecture-task'
}

function hasHighValueHtmlArtifactSignal(text: string, workflowType: WorkflowType): boolean {
  const hasSummarySignal = HTML_ARTIFACT_SUMMARY_SIGNAL.test(text)
  const hasVisualSignal = HTML_ARTIFACT_VISUAL_SIGNAL.test(text)
  const hasPageSignal = HTML_ARTIFACT_PAGE_SIGNAL.test(text)
  const hasAnalysisSignal = HTML_ARTIFACT_ANALYSIS_SIGNAL.test(text)
  const hasMetaWorkSignal = HTML_ARTIFACT_META_WORK_SIGNAL.test(text)

  if (
    isProjectWorkflow(workflowType) &&
    hasMetaWorkSignal &&
    !hasSummarySignal &&
    !hasPageSignal &&
    !hasAnalysisSignal
  )
    return false

  if (
    isProjectWorkflow(workflowType) &&
    HTML_ARTIFACT_CODE_WORK_SIGNAL.test(text) &&
    !hasSummarySignal &&
    !hasPageSignal &&
    !hasAnalysisSignal
  )
    return false

  return hasSummarySignal || hasVisualSignal || hasPageSignal || hasAnalysisSignal
}

function shouldInjectHtmlArtifactPromptForTurn({
  selectedPromptFeatureSet,
  messages,
  workflowType,
}: HtmlArtifactPromptTurnInput): boolean {
  if (!selectedPromptFeatureSet.has('html-artifact')) return false

  const latestUserText = readLatestUserTurnText(messages)
  if (!latestUserText) return false

  return hasHighValueHtmlArtifactSignal(latestUserText, workflowType)
}

class PromptStateBuilder {
  private readonly log = logRuntime.tag('PromptStateBuilder')
  private readonly projectAiRulesPrompt = new ProjectAiRulesPrompt()
  private readonly promptFeaturePolicy: RuntimePromptFeaturePolicy

  constructor(
    private readonly workspaceAgentSignals: PromptStateWorkspaceSignalsCoordinator,
    promptFeaturePolicy: RuntimePromptFeaturePolicy = defaultRuntimePromptFeaturePolicy,
    private readonly listCustomSubAgents: () => RuntimePromptSnapshot['customSubAgents'] = () => []
  ) {
    this.promptFeaturePolicy = promptFeaturePolicy
  }

  /** 自定义子智能体列表来自文件扫描，失败不应拖垮整轮提示词构建。 */
  private safeListCustomSubAgents(): RuntimePromptSnapshot['customSubAgents'] {
    try {
      return this.listCustomSubAgents()
    } catch (error) {
      this.log.warn('列举自定义子智能体失败，按无处理', { error })
      return []
    }
  }

  public async build({
    toolContext,
    roleResolution,
    messages,
    selectedPromptFeatures,
    preparedToolCategories,
    goalMode,
    thinkingDepth,
    runProfile,
    contextPhase = 'operational',
  }: BuildRuntimePromptStateArgs): Promise<RuntimeStateContextResult> {
    const bootstrapContext = contextPhase === 'bootstrap'
    const overview = toolContext.system.getOverview()
    const browserModeActive = toolContext.isBrowserModeActive()
    // 浏览器上下文只属于 Browser 身份；页面可以在后台保持，但 Project/System
    // 轮次不能把旧 URL、站点资产或交互提示泄漏进当前 prompt。
    const browserContext = browserModeActive ? toolContext.browser.getContext() : null
    const roots = overview.workspaceRoots
    const activeWorkspaceRootForSignals = overview.activeWorkspaceRoot
    // 文件触达/编辑器焦点已迁到环境回合上下文（turn-context 双投递点）；
    // 这里仍每轮调用一次，维持触达 → 编码会话修订追踪（编辑守卫）的排空管线。
    const hints = this.workspaceAgentSignals.consumeHintsForAgentTurn(
      toolContext.codingSession,
      activeWorkspaceRootForSignals,
      toolContext.sessionId
    )
    const workspaceCollaborationHint = bootstrapContext
      ? null
      : toNullable(hints.workspaceCollaborationHint)
    const activeRootEntry = toNullable(roots.find((entry) => entry.active))
    const activeWorkspaceRootSource =
      activeRootEntry?.source ?? (overview.activeWorkspaceRoot ? WorkspaceRootSource.Project : null)
    const hasProjectWorkspace = roots.some((entry) => isProjectWorkspaceRootSource(entry.source))
    const visibleRoots = (
      bootstrapContext ? roots.filter((entry) => entry.active).slice(0, 1) : roots.slice(0, 4)
    ).map((entry) => `[${entry.source}] ${entry.path}`)
    const workspaceCrewInstances = bootstrapContext
      ? []
      : (toolContext.workspaceCrew?.listInstances() ?? [])
    const snapshot = toolContext.codingSession.getSnapshot()
    const verificationStatus = this.formatVerificationStatus(snapshot.latestVerificationStatus)
    const modifiedCount = snapshot.modifiedPaths.length
    const currentExecutionPlan = toolContext.execution.getCurrentPlan()
    const executionPlanPreview = this.formatExecutionPlanPreview(currentExecutionPlan)
    const currentExecutionAdvice = toNullable(toolContext.execution.getCurrentExecutionAdvice())
    const promptFeatures = this.promptFeaturePolicy.normalize(selectedPromptFeatures ?? [])
    const enabledPromptFeatures = [
      ...new Set([...promptFeatures, ...toolContext.codingSession.getEnabledPromptFeatures()]),
    ]
    const selectedPromptFeatureSet = new Set(enabledPromptFeatures)
    const shouldInjectHtmlArtifactPrompt =
      !bootstrapContext &&
      shouldInjectHtmlArtifactPromptForTurn({
        selectedPromptFeatureSet,
        messages,
        workflowType: roleResolution.workflowType,
      })
    const userRequestedPlan = isExecutionModeSelected('plan', enabledPromptFeatures)
    const proposalMode = isExecutionModeSelected('proposal', enabledPromptFeatures)
    const browserToolsLoaded =
      roleResolution.allowedTools.includes('enter_browser_site') &&
      toolContext.codingSession.hasToolCategoryAccess('browser')
    const browserIntentHint = detectBrowserIntentHint(messages, {
      browserModeActive,
      browserToolsAvailable: browserToolsLoaded,
      browserToolsRequestable:
        roleResolution.allowedTools.includes('enter_browser_site') &&
        roleResolution.allowedTools.includes('tool_replace'),
      currentBrowserUrl: toNullable(browserContext?.url),
    })
    const browserAssetSummary =
      !bootstrapContext && browserModeActive && browserContext
        ? await summarizeBrowserWorkspaceAssets(toolContext.browser, browserContext)
        : null
    // 用户浏览器手动活动摘要不再进 dynamic system 层（每轮变化会打破历史前缀缓存），
    // 改由 solo loop 在每轮开头消费并作为 user note 追加进历史（见 SoloLoop）。
    // devEnvironmentContext 和 projectExecutionWorkflow 改为按需拉取。
    // 模型如果需要环境上下文，主动调用 summarize_current_dev_environment / get_project_info。
    // 自动注入会在每轮带入大量未必相关的环境状态，增加信号引导模型进行不必要验证的概率。
    const devEnvironmentPromptState = {
      devEnvironmentContext: null,
      projectExecutionWorkflow: null,
    }
    const devEnvironmentContext = devEnvironmentPromptState.devEnvironmentContext
    // 系统命令提示改为按需获取：模型需要时通过系统 bash 尝试或
    // 调用 summarize_current_dev_environment 自行探测，不在每轮自动探测注入。
    const systemToolHints: SystemToolPromptHint[] = []
    const recentToolFailures = this.collectRecentToolFailures(messages)
    const hasCompactedContext = this.hasCompactedContextInHistory(messages)
    const allowedToolNames = new Set(roleResolution.allowedTools)
    const toolCategoryOverviews = this.resolveToolCategoryOverviews(
      toolContext,
      preparedToolCategories
    )
    const enabledToolCategoryOverviews = this.filterToolCategoryOverviewsByAllowedTools(
      toolCategoryOverviews.enabled,
      allowedToolNames
    )
    const allToolCategoryOverviews = toolCategoryOverviews.all
    const enabledToolNames = this.collectToolNames(enabledToolCategoryOverviews)
    const canUpdatePlan = enabledToolNames.has('update_plan')
    const autoPromptFeatures: ChatPromptFeatureId[] = []
    const projectAiRulesContext =
      !bootstrapContext &&
      activeWorkspaceRootSource &&
      isProjectWorkspaceRootSource(activeWorkspaceRootSource)
        ? await this.projectAiRulesPrompt.getProjectAiRulesContext(overview.activeWorkspaceRoot)
        : null
    const projectAiRulesPrompt =
      this.projectAiRulesPrompt.formatProjectAiRulesContext(projectAiRulesContext)
    const activeContextArtifacts = bootstrapContext
      ? []
      : await this.listActiveContextArtifacts(toolContext, overview.activeWorkspaceRoot)
    const hasActiveGoal = activeContextArtifacts.some(
      (artifact) => isGoalArtifact(artifact) && getGoalLifecycleStatus(artifact) === 'active'
    )
    const sessionActiveDirectives = activeContextArtifacts.filter(isSessionActiveDirectiveArtifact)
    const visibleActiveContextArtifacts = activeContextArtifacts.filter(
      (artifact) =>
        !isSessionActiveDirectiveArtifact(artifact) &&
        (proposalMode || !isTrue(artifact.metadata?.proposal))
    )
    const activeContextGovernanceReport = bootstrapContext
      ? null
      : await this.assessActiveContextGovernance(toolContext, overview.activeWorkspaceRoot)
    const normalizedThinkingDepth = thinkingDepth ?? 'balanced'
    const autoMemoryEnabled = toolContext.codingSession.isMemoryAutonomyEnabled()
    // Workbench 可在一次执行内切空间，resolution 里的 descriptor 只是初始空间快照；
    // 每轮优先从 ToolContext 读取当前身份可见技能，避免 Project/Browser/System 串台。
    const availableSkills = bootstrapContext
      ? []
      : (toolContext.skills?.listRoleSkills() ?? roleResolution.skillDescriptors ?? [])

    const runtimeSnapshot: RuntimePromptSnapshot = {
      locale: toolContext.locale,
      roleId: roleResolution.id,
      roleLabel: roleResolution.label,
      workflowType: roleResolution.workflowType,
      thinkingDepth: normalizedThinkingDepth,
      developerContext: toNullable(toolContext.developerContext),
      agentSurfaceId: toolContext.agentSurfaceId ?? 'chat',
      contextPhase,
      activeWorkspaceSpace: toolContext.codingSession.getActiveWorkspaceSpace(),
      browserModeActive,
      browserUrl: toNullable(browserContext?.url),
      browserWorkspaceRoot: toNullable(browserContext?.workspaceRoot),
      browserIntentHint,
      browserAssetSummary,
      activeWorkspaceRoot: overview.activeWorkspaceRoot,
      activeWorkspaceRootSource,
      visibleRoots,
      hiddenRootCount: Math.max(roots.length - visibleRoots.length, 0),
      workspaceCrewInstances,
      toolCategories: enabledToolCategoryOverviews.map((entry) => entry.category.id),
      toolSurfaceProfile: toolContext.codingSession.getToolSurfaceProfile(),
      runProfile:
        runProfile ?? this.resolveSnapshotRunProfile(toolContext.codingSession.getRunProfile()),
      toolCapabilityCategories: this.summarizeToolCategories(enabledToolCategoryOverviews),
      requestableToolCapabilityCategories: this.summarizeRequestableToolCategories(
        allToolCategoryOverviews,
        enabledToolNames
      ),
      systemToolHints,
      canRefreshShellEnvironment: toolContext.system.canRefreshShellEnvironment(),
      canStartBackgroundCommands: toolContext.system.canStartBackgroundCommands(),
      modifiedCount,
      modifiedCountIsAcknowledged: snapshot.reminderIssuedForCurrentEdits,
      verificationStatus,
      canUpdatePlan,
      userRequestedPlan,
      proposalMode,
      goalMode: isTrue(goalMode) || hasActiveGoal,
      executionPlanPreview,
      activeContextArtifacts: visibleActiveContextArtifacts,
      activeContextGovernanceReport,
      sessionActiveDirectives,
      currentExecutionAdvice: currentExecutionAdvice
        ? `${currentExecutionAdvice.mode} / ${currentExecutionAdvice.title}`
        : null,
      selectedPromptFeatureLabels: enabledPromptFeatures.map((feature) =>
        this.promptFeaturePolicy.getLabel(feature)
      ),
      enabledPromptFeatures: [...enabledPromptFeatures],
      autoPromptFeatureLabels: autoPromptFeatures.map((feature) =>
        this.promptFeaturePolicy.getLabel(feature)
      ),
      availableSkills,
      customSubAgents: bootstrapContext ? [] : this.safeListCustomSubAgents(),
      recentToolFailures,
      hasCompactedContext,
      autoMemoryEnabled,
      projectExecutionWorkflow: devEnvironmentPromptState.projectExecutionWorkflow,
      projectAiRulesPrompt,
      devEnvironmentContext,
      browserModeProjectActivityCount:
        !bootstrapContext && browserModeActive
          ? this.countRecentNonBrowserWorkspaceActivity(
              messages,
              toNullable(browserContext?.workspaceRoot)
            )
          : null,
      workspaceCollaborationHint,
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
        browserIntentTargetUrl: toNullable(browserIntentHint?.targetUrl),
        toolSurfaceProfile: runtimeSnapshot.toolSurfaceProfile,
        hasProjectWorkspace,
        hasActiveWorkspace: !!overview.activeWorkspaceRoot,
        activeWorkspaceRootSource: runtimeSnapshot.activeWorkspaceRootSource,
        canRefreshShellEnvironment: runtimeSnapshot.canRefreshShellEnvironment,
        canStartBackgroundCommands: runtimeSnapshot.canStartBackgroundCommands,
        hasModifiedFiles: modifiedCount > 0,
        latestVerificationStatus: snapshot.latestVerificationStatus,
        canUpdatePlan,
        userRequestedPlan,
        selectedPromptFeatures: enabledPromptFeatures,
        hasSelectedPromptFeatures: !isEmpty(enabledPromptFeatures),
        hasAvailableSkillPages: availableSkills.some(
          (skill) => !skill.id.startsWith('builtin-role:')
        ),
        shouldInjectHtmlArtifactPrompt,
        shouldInjectVisualWidgetPrompt: !bootstrapContext && selectedPromptFeatureSet.has('widget'),
        allowSubAgentDispatch: isTrue(toolContext.canDispatchSubAgents),
        hasExecutionPlan: !!executionPlanPreview,
        hasActiveContextArtifacts: !isEmpty(visibleActiveContextArtifacts),
        hasSessionActiveDirectives: !isEmpty(sessionActiveDirectives),
        hasActiveContextGovernanceSuggestions:
          (activeContextGovernanceReport?.suggestions.length ?? 0) > 0,
        hasExecutionAdvice: !!currentExecutionAdvice,
        hasRecentToolFailures: recentToolFailures.length >= 2,
        hasDevEnvironmentContext: !!devEnvironmentContext,
        hasProjectAiRules: !!projectAiRulesPrompt,
        internalImplementationAccess: false,
        developerContext: toNullable(toolContext.developerContext),
        hasWorkbenchWorkspaceSignals: !!workspaceCollaborationHint,
      },
      segments: createRuntimePromptSegments(runtimeSnapshot),
      devEnvironmentContext,
    }
  }

  private resolveSnapshotRunProfile(selection: LooseOptional<RunProfileSelectionId>): RunProfileId {
    return isRunProfileId(selection) ? selection : 'balanced'
  }

  private summarizeToolCategories(
    categories: ToolCategoryOverview[]
  ): RuntimePromptToolCategorySummary[] {
    return categories.map((entry) => ({
      id: entry.category.id,
      label: entry.category.label,
      description: entry.category.description,
      enabled: entry.enabled,
      toolOsDefaultState: entry.category.toolOs.defaultState,
      tools: entry.tools.map((tool) => this.summarizeTool(tool)),
      hiddenToolCount: 0,
    }))
  }

  private collectToolNames(categories: ToolCategoryOverview[]): Set<string> {
    const toolNames = new Set<string>()

    for (const category of categories) {
      for (const tool of category.tools) {
        toolNames.add(tool.name)
      }
    }

    return toolNames
  }

  private summarizeRequestableToolCategories(
    categories: ToolCategoryOverview[],
    enabledToolNames: ReadonlySet<string>
  ): RuntimePromptToolCategorySummary[] {
    const summaries: RuntimePromptToolCategorySummary[] = []

    for (const entry of categories) {
      if (entry.category.toolOs.defaultState === 'resident') {
        continue
      }

      let hiddenToolCount = 0
      for (const tool of entry.tools) {
        if (!enabledToolNames.has(tool.name)) {
          hiddenToolCount += 1
        }
      }
      if (hiddenToolCount <= 0) {
        continue
      }

      summaries.push({
        id: entry.category.id,
        label: entry.category.label,
        description: entry.category.description,
        enabled: entry.enabled,
        toolOsDefaultState: entry.category.toolOs.defaultState,
        tools: [],
        hiddenToolCount,
      })
    }

    return summaries
  }

  private resolveToolCategoryOverviews(
    toolContext: PromptStateToolContext,
    preparedToolCategories?: PromptStatePreparedToolCategories
  ): PromptStatePreparedToolCategories {
    if (preparedToolCategories) return preparedToolCategories

    return {
      enabled: toolContext.listToolCategories('enabled'),
      all: toolContext.listToolCategories('all'),
    }
  }

  private summarizeTool(tool: ToolDescriptor): { name: string; description: string } {
    return {
      name: tool.name,
      description: this.compactToolDescription(tool.description),
    }
  }

  private compactToolDescription(description: string): string {
    return description.replace(/\s+/g, ' ').trim()
  }

  private filterToolCategoryOverviewsByAllowedTools(
    categories: ToolCategoryOverview[],
    allowedToolNames: ReadonlySet<string>
  ): ToolCategoryOverview[] {
    const filteredCategories: ToolCategoryOverview[] = []

    for (const entry of categories) {
      let filteredTools: Nullable<ToolDescriptor[]> = null

      for (let index = 0; index < entry.tools.length; index += 1) {
        const tool = entry.tools[index]
        if (allowedToolNames.has(tool.name)) {
          filteredTools?.push(tool)
          continue
        }

        if (!filteredTools) {
          filteredTools = entry.tools.slice(0, index)
        }
      }

      if (filteredTools) {
        if (!isEmpty(filteredTools)) {
          filteredCategories.push({
            ...entry,
            tools: filteredTools,
          })
        }
        continue
      }

      if (!isEmpty(entry.tools)) {
        filteredCategories.push(entry)
      }
    }

    return filteredCategories
  }

  private formatExecutionPlanPreview(plan: ExecutionTaskPlanStep[]): Nullable<string> {
    if (isEmpty(plan)) return null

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

  private async listActiveContextArtifacts(
    toolContext: PromptStateToolContext,
    workspaceRoot: Nullable<string>
  ): Promise<ActiveContextArtifact[]> {
    try {
      return await toolContext.activeContext.listActiveContextArtifacts({
        status: 'active',
        workspaceRoot,
      })
    } catch (error) {
      this.log.debug('提示词状态的活动上下文条目不可用', { error })
      return []
    }
  }

  private async assessActiveContextGovernance(
    toolContext: PromptStateToolContext,
    workspaceRoot: Nullable<string>
  ): Promise<Nullable<ActiveContextGovernanceReport>> {
    try {
      return await toolContext.activeContext.assessActiveContextGovernance({
        workspaceRoot,
      })
    } catch (error) {
      this.log.debug('提示词状态的活动上下文治理不可用', { error })
      return null
    }
  }

  /** 历史里是否已存在压缩摘要（含 marker 的合成助手消息）。 */
  private hasCompactedContextInHistory(messages: ModelMessage[]): boolean {
    return messages.some((message) => {
      if (message.role !== 'assistant') return false
      if (isString(message.content)) return message.content.startsWith(CompactionSummaryMarker)
      if (!isArray(message.content)) return false

      return message.content.some(
        (part) =>
          isObject(part) &&
          (part as { type?: unknown }).type === 'text' &&
          isString((part as { text?: unknown }).text) &&
          (part as { text: string }).text.startsWith(CompactionSummaryMarker)
      )
    })
  }

  private collectRecentToolFailures(messages: ModelMessage[]): string[] {
    const failures: string[] = []
    // 「最近」必须真的最近:只看尾部窗口。曾无窗口全历史扫描,两条陈年记录就让提醒永久驻留。
    const windowStart = Math.max(0, messages.length - 24)

    for (let index = messages.length - 1; index >= windowStart && failures.length < 4; index -= 1) {
      const message = messages[index]
      if (message.role !== 'tool' || !isArray(message.content)) {
        continue
      }

      for (const part of [...message.content].reverse()) {
        if (part.type !== 'tool-result') {
          continue
        }

        const output = part.output
        const outputRecord =
          output && isObject(output) ? (output as PromptStateToolOutputRecord) : null
        const value = outputRecord ? String(outputRecord.value ?? '') : ''
        const isErrorOutput = outputRecord?.type === 'error-text'
        // 截断的成功结果不是失败(真机取证:truncated:true 的 grep 命中、上下文系统自产的
        // excerptTruncated:true 折叠信封都曾被记成失败,凑满 2 条就注入「工具失败提醒」,
        // 把裁剪层造成的迭代补查反过来指控成模型空转)。裸 "not found" 同理——会匹配到
        // 正常结果正文里的任意短语。只认真正的失败信号。
        const looksLikeFailure =
          isErrorOutput ||
          /^Error:/i.test(value) ||
          /command not found|"success"\s*:\s*false/i.test(value)

        if (looksLikeFailure) {
          failures.push(`${part.toolName}: ${truncate(value.replace(/\s+/g, ' ').trim(), 140)}`)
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
    browserWorkspaceRoot: Nullable<string>
  ): number {
    if (!browserWorkspaceRoot) return 0

    let count = 0
    const recentAssistantMessages = messages.filter((m) => m.role === 'assistant').slice(-6)

    for (const message of recentAssistantMessages) {
      if (!isArray(message.content)) {
        continue
      }
      for (const part of message.content) {
        const toolPart = isObject(part) ? (part as PromptStateToolCallPart) : null
        if (toolPart?.type !== 'tool-call') {
          continue
        }
        const toolArgs = toolPart.args
        const argsRecord = isPlainObject(toolArgs) ? toolArgs : null
        if (!argsRecord) {
          continue
        }
        const cwd = isString(argsRecord.cwd) ? argsRecord.cwd.trim() : null
        if (!cwd) {
          continue
        }
        // cwd 不在 browserWorkspaceRoot 下则计为项目活动
        const normalizedBrowserRoot = browserWorkspaceRoot.replace(/[\\/]+$/, '')
        if (
          cwd !== normalizedBrowserRoot &&
          !cwd.startsWith(`${normalizedBrowserRoot}/`) &&
          !cwd.startsWith(`${normalizedBrowserRoot}\\`)
        ) {
          count += 1
        }
      }
    }

    return count
  }

  private formatVerificationStatus(status: Nullable<WorkspaceVerificationStatus>): string {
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

export { PromptStateBuilder, shouldInjectHtmlArtifactPromptForTurn }
export type {
  BuildRuntimePromptStateArgs,
  PromptStateBrowserApi,
  PromptStateCodingSession,
  PromptStateExecutionApi,
  PromptStatePreparedToolCategories,
  PromptStateRoleResolution,
  PromptStateSystemApi,
  PromptStateToolContext,
  PromptStateWorkspaceSignalsCoordinator,
  RuntimeStateContextResult,
}
export { PromptStateBuilder as AgentRuntimePromptStateBuilder }
