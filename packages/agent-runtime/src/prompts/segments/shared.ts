import { isEmpty } from '@velaros/core'
import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type {
  ActiveContextArtifact,
  ActiveContextGovernanceReport,
  AgentContextPhase,
  AgentDeveloperContext,
  AgentRoleId,
  AgentSkillDescriptor,
  AgentSurfaceId,
  AppLocale,
  ChatPromptFeatureId,
  RunProfileId,
  SystemToolPromptHint,
  ThinkingDepth,
  ToolOsState,
  ToolSurfaceProfileId,
  WorkflowType,
} from '@velaros/core/types'

import type {
  PromptSegmentDefinition,
  PromptSegmentRetention,
  PromptSegmentSource,
  PromptSegmentStability,
} from '../registry'

export interface BrowserWorkspaceAssetGroup {
  kind: string
  label: string
  count: number
  paths: string[]
}

export interface BrowserWorkspaceAssetSummary {
  siteUrl: string
  workspaceRoot: string
  groups: BrowserWorkspaceAssetGroup[]
}

/** 浏览器任务路由提示。 */
export interface BrowserIntentHint {
  action: 'enter-site' | 'use-current-site' | 'ask-for-target' | 'request-browser-plugin'
  targetUrl: Nullable<string>
  reason: string
}

/** 已由运行时工具注册表整理过的工具摘要；稳定 prompt 不再写死工具名。 */
export interface RuntimePromptToolSummary {
  name: string
  description: string
}

export interface RuntimePromptToolCategorySummary {
  id: string
  label: string
  description: string
  enabled: boolean
  toolOsDefaultState: ToolOsState
  tools: RuntimePromptToolSummary[]
  hiddenToolCount: number
}

export interface RuntimePromptWorkspaceCrewInstance {
  instanceId: string
  label: string
  spaceKind: string
  root: Nullable<string>
  laneSourceSessionId: string
}

/** 已安装的文件式自定义子智能体描述符（注入 sub-agent dispatch 提示词段）。 */
export interface RuntimePromptCustomSubAgent {
  id: string
  description: string
  base: string
}

/** 本轮运行态快照，RuntimePromptStateBuilder 会把主进程状态整理成这个形状。 */
export interface RuntimePromptSnapshot {
  locale: AppLocale
  roleId: AgentRoleId
  roleLabel: string
  workflowType: WorkflowType
  thinkingDepth: ThinkingDepth
  developerContext: Nullable<AgentDeveloperContext>
  agentSurfaceId: AgentSurfaceId
  contextPhase: AgentContextPhase
  /** 本次执行当前唯一的项目、系统或浏览器身份。 */
  activeWorkspaceSpace: WorkspaceSpaceKind
  browserModeActive: boolean
  browserUrl: Nullable<string>
  browserWorkspaceRoot: Nullable<string>
  browserIntentHint: Nullable<BrowserIntentHint>
  browserAssetSummary: Nullable<BrowserWorkspaceAssetSummary>
  activeWorkspaceRoot: Nullable<string>
  activeWorkspaceRootSource: Nullable<string>
  visibleRoots: string[]
  hiddenRootCount: number
  workspaceCrewInstances: RuntimePromptWorkspaceCrewInstance[]
  toolCategories: string[]
  toolSurfaceProfile: ToolSurfaceProfileId
  runProfile: RunProfileId
  toolCapabilityCategories: RuntimePromptToolCategorySummary[]
  requestableToolCapabilityCategories: RuntimePromptToolCategorySummary[]
  systemToolHints: SystemToolPromptHint[]
  canRefreshShellEnvironment: boolean
  canStartBackgroundCommands: boolean
  modifiedCount: number
  /** true 表示本批次改动已经被 reminder 通知过，属于「已有未收尾改动」而非「本轮刚写」。 */
  modifiedCountIsAcknowledged: boolean
  verificationStatus: string
  canUpdatePlan: boolean
  userRequestedPlan: boolean
  proposalMode: boolean
  goalMode: boolean
  selectedPromptFeatureLabels: string[]
  enabledPromptFeatures: ChatPromptFeatureId[]
  autoPromptFeatureLabels: string[]
  availableSkills: AgentSkillDescriptor[]
  /** 已安装的文件式自定义子智能体；空数组表示无。 */
  customSubAgents: RuntimePromptCustomSubAgent[]
  executionPlanPreview: Nullable<string>
  activeContextArtifacts: ActiveContextArtifact[]
  activeContextGovernanceReport: Nullable<ActiveContextGovernanceReport>
  sessionActiveDirectives: ActiveContextArtifact[]
  /**
   * browser 模式下，最近若干轮内「非 browser workspace」工具调用次数。
   * null 表示当前不在 browser 模式，无需展示；0 表示在 browser 模式但最近没有项目操作。
   */
  browserModeProjectActivityCount: Nullable<number>
  currentExecutionAdvice: Nullable<string>
  recentToolFailures: string[]
  /** 历史里已存在压缩摘要：收尾统计断言必须从落盘产物重算的提醒按此开关注入。 */
  hasCompactedContext: boolean
  autoMemoryEnabled: boolean
  projectExecutionWorkflow: Nullable<string>
  projectAiRulesPrompt: Nullable<string>
  devEnvironmentContext: Nullable<string>
  /** 当前工作区根的协作执行者和租约提示。 */
  workspaceCollaborationHint: Nullable<string>
}

/** Prompt 段优先级表；数字越小越靠前。 */
export const PromptSegmentPriority = {
  identity: 0,
  developmentP0: 10,
  role: 100,
  skill: 120,
  datetime: 500,
  runtime: 1_000,
  runtimeAdvice: 1_500,
  devEnvironment: 2_000,
  memoryOverview: 2_900,
  knowledge: 3_000,
  memory: 3_200,
  strategy: 3_400,
  guardrail: 3_600,
  user: 10_000,
} as const

export function formatLabelList(labels: string[]): string {
  return !isEmpty(labels) ? labels.join('、') : '无'
}

export function hasPromptFeatureLabel(snapshot: RuntimePromptSnapshot, label: string): boolean {
  return (
    snapshot.selectedPromptFeatureLabels.includes(label) ||
    snapshot.autoPromptFeatureLabels.includes(label)
  )
}

/** 判断当前是否开放了需要执行上下文的能力（工作区、系统、浏览器）。 */
export function hasActionCapabilities(snapshot: RuntimePromptSnapshot): boolean {
  return snapshot.toolCategories.some(
    (c) => c.startsWith('workspace-') || c === 'system-control' || c === 'browser'
  )
}

export function getRuntimeToolNames(snapshot: RuntimePromptSnapshot): Set<string> {
  return new Set(
    snapshot.toolCapabilityCategories.flatMap((category) => category.tools.map((tool) => tool.name))
  )
}

export function hasRuntimeTool(snapshot: RuntimePromptSnapshot, toolName: string): boolean {
  return getRuntimeToolNames(snapshot).has(toolName)
}

export function hasAnyRuntimeTool(snapshot: RuntimePromptSnapshot, toolNames: string[]): boolean {
  const available = getRuntimeToolNames(snapshot)

  return toolNames.some((toolName) => available.has(toolName))
}

export function hasAnyRuntimeToolAvailable(snapshot: RuntimePromptSnapshot): boolean {
  return snapshot.toolCapabilityCategories.some(
    (category) => category.enabled && !isEmpty(category.tools)
  )
}

export function hasRuntimeToolCategory(
  snapshot: RuntimePromptSnapshot,
  categoryId: string
): boolean {
  return (
    snapshot.toolCategories.includes(categoryId) ||
    snapshot.toolCapabilityCategories.some(
      (category) => category.id === categoryId && category.enabled
    )
  )
}

/** 创建一个固定文本 prompt 段。 */
export function createTextPromptSegment(args: {
  id: string
  label: string
  stability: PromptSegmentStability
  source: PromptSegmentSource
  priority: number
  retention?: PromptSegmentRetention
  text: Nullable<string>
  /** 激活谓词，返回 false 时跳过该段。 */
  when?: () => boolean
}): PromptSegmentDefinition {
  return {
    id: args.id,
    label: args.label,
    stability: args.stability,
    source: args.source,
    priority: args.priority,
    retention: args.retention,
    when: args.when,
    render: () => args.text,
  }
}

/** 创建技能 prompt 段。 */
export function createSkillPromptSegment(id: string, text: string): PromptSegmentDefinition {
  return createTextPromptSegment({
    id: `skill.${id}`,
    label: 'Role Skill',
    stability: 'stable',
    source: 'skill',
    priority: PromptSegmentPriority.skill,
    text,
  })
}

/** 创建主 Agent 本轮命中的 Skill 指针段；主 Agent 不再伪装成一种角色 Skill。 */
export function createSelectedSkillPromptSegment(text: string): PromptSegmentDefinition {
  return createTextPromptSegment({
    id: 'skill.active',
    label: 'Active Skills',
    stability: 'stable',
    source: 'skill',
    priority: PromptSegmentPriority.skill,
    text,
  })
}

function describeThinkingDepth(depth?: LooseOptional<ThinkingDepth>): string {
  switch (depth) {
    case 'fast':
      return '低'
    case 'deep':
      return '高'
    default:
      return '中'
  }
}

function buildThinkingDepthPrompt(depth?: LooseOptional<ThinkingDepth>): string {
  switch (depth) {
    case 'fast':
      return [
        `当前运行策略：${describeThinkingDepth(depth)}。`,
        '- 只补足完成当前请求必需的上下文，避免横向扩散。',
        '- 优先选择最直接可交付路径；不为低风险细节停住。',
        '- 回复保持简洁，聚焦结果和必要依据。',
      ].join('\n')
    case 'deep':
      return [
        `当前运行策略：${describeThinkingDepth(depth)}。`,
        '- 在落定方案前主动扩大上下文，检查上下游约束、隐藏依赖和潜在副作用。',
        '- 对初始判断保持怀疑，必要时比较多个可行方案并说明取舍。',
        '- 更偏向正确性、鲁棒性和长期可维护性，而不是最小编辑量。',
        '- 验证尽量覆盖主路径、边界条件和高风险回归点，剩余不确定性要明确指出。',
      ].join('\n')
    default:
      return [
        `当前运行策略：${describeThinkingDepth(depth)}。`,
        '- 先补足避免明显误判所需的上下文，但不要做无边界调研。',
        '- 在速度、正确性和改动范围之间做稳妥折中。',
        '- 只有当取舍会影响结果时才展开方案比较，其余情况下直接推进。',
        '- 验证覆盖核心路径和直接受影响模块，并说明仍未覆盖的部分。',
      ].join('\n')
  }
}

export function createThinkingDepthPromptSegment(
  depth?: LooseOptional<ThinkingDepth>
): PromptSegmentDefinition {
  return createTextPromptSegment({
    id: 'runtime.run-strategy',
    label: 'Run Strategy',
    stability: 'dynamic',
    source: 'runtime',
    priority: PromptSegmentPriority.runtimeAdvice - 30,
    text: [
      buildThinkingDepthPrompt(depth),
      '该约束用于控制执行方式和验证力度；不要暴露隐藏思考过程，最终回复按用户需要简洁呈现。',
    ].join('\n'),
  })
}
