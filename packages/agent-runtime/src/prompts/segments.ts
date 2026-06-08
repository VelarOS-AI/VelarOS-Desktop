import type {
  ActiveContextArtifact,
  ActiveContextGovernanceReport,
  AgentDeveloperContext,
  AgentSurfaceId,
  AppLocale,
  BrowserControlMode,
  RunProfileId,
  SystemToolPromptHint,
  ThinkingDepth,
  ToolOsState,
  ToolSurfaceProfileId,
  WorkflowType,
} from '@velaros/core/types'

import { DynamicHandlesMarker, PinnedEvidenceMarker } from '../agent/history/contextOSMessage'

import type {
  PromptSegmentDefinition,
  PromptSegmentSource,
  PromptSegmentStability,
} from './registry'

interface BrowserWorkspaceAssetGroup {
  kind: string
  label: string
  count: number
  paths: string[]
}

interface BrowserWorkspaceAssetSummary {
  siteUrl: string
  workspaceRoot: string
  groups: BrowserWorkspaceAssetGroup[]
}

/** Prompt 段优先级表；数字越小越靠前。 */
const PromptSegmentPriority = {
  identity: 0,
  developmentP0: 10,
  role: 100,
  skill: 120,
  datetime: 500,
  runtime: 1_000,
  runtimeAdvice: 1_500,
  devEnvironment: 2_000,
  knowledge: 3_000,
  memory: 3_200,
  strategy: 3_400,
  guardrail: 3_600,
  user: 10_000,
} as const

/** 本轮运行态快照，RuntimePromptStateBuilder 会把主进程状态整理成这个形状。 */
interface RuntimePromptSnapshot {
  locale: AppLocale
  roleLabel: string
  workflowType: WorkflowType
  thinkingDepth: ThinkingDepth
  developerContext: Nullable<AgentDeveloperContext>
  agentSurfaceId: AgentSurfaceId
  browserModeActive: boolean
  browserControlMode?: BrowserControlMode
  browserUrl: Nullable<string>
  browserWorkspaceRoot: Nullable<string>
  browserIntentHint: Nullable<BrowserIntentHint>
  browserAssetSummary: Nullable<BrowserWorkspaceAssetSummary>
  sessionRoot: Nullable<string>
  activeWorkspaceRoot: Nullable<string>
  activeWorkspaceRootSource: Nullable<string>
  visibleRoots: string[]
  hiddenRootCount: number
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
  goalMode: boolean
  selectedPromptFeatureLabels: string[]
  autoPromptFeatureLabels: string[]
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
  autoMemoryEnabled: boolean
  projectExecutionWorkflow: Nullable<string>
  projectAiRulesPrompt: Nullable<string>
  devEnvironmentContext: Nullable<string>
  /** 外部文件系统监听器在本轮排空的触达路径提示。 */
  workspaceFilesystemTouchHint: Nullable<string>
  /** 当前工作区根对应的工作台聚焦编辑器快照。 */
  workspaceActiveEditorHint: Nullable<string>
}

/** 已由运行时工具注册表整理过的工具摘要；稳定 prompt 不再写死工具名。 */
interface RuntimePromptToolSummary {
  name: string
  description: string
}

interface RuntimePromptToolCategorySummary {
  id: string
  label: string
  description: string
  enabled: boolean
  toolOsDefaultState: ToolOsState
  tools: RuntimePromptToolSummary[]
  hiddenToolCount: number
}

/** 浏览器任务路由提示。 */
interface BrowserIntentHint {
  action: 'enter-site' | 'use-current-site' | 'ask-for-target' | 'request-browser-plugin'
  targetUrl: Nullable<string>
  reason: string
}

function formatLabelList(labels: string[]): string {
  return !labels.isEmpty ? labels.join('、') : '无'
}

function hasPromptFeatureLabel(snapshot: RuntimePromptSnapshot, label: string): boolean {
  return (
    snapshot.selectedPromptFeatureLabels.includes(label) ||
    snapshot.autoPromptFeatureLabels.includes(label)
  )
}

/**
 * 判断当前是否开放了需要执行上下文的能力（工作区、系统、浏览器）。
 */
function hasActionCapabilities(snapshot: RuntimePromptSnapshot): boolean {
  return snapshot.toolCategories.some(
    (c) => c.startsWith('workspace-') || c === 'system-control' || c === 'browser'
  )
}

function getRuntimeToolNames(snapshot: RuntimePromptSnapshot): Set<string> {
  return new Set(
    snapshot.toolCapabilityCategories.flatMap((category) => category.tools.map((tool) => tool.name))
  )
}

function hasRuntimeTool(snapshot: RuntimePromptSnapshot, toolName: string): boolean {
  return getRuntimeToolNames(snapshot).has(toolName)
}

function hasAnyRuntimeTool(snapshot: RuntimePromptSnapshot, toolNames: string[]): boolean {
  const available = getRuntimeToolNames(snapshot)

  return toolNames.some((toolName) => available.has(toolName))
}

function hasAnyRuntimeToolAvailable(snapshot: RuntimePromptSnapshot): boolean {
  return snapshot.toolCapabilityCategories.some(
    (category) => category.enabled && !category.tools.isEmpty
  )
}

function hasRuntimeToolCategory(snapshot: RuntimePromptSnapshot, categoryId: string): boolean {
  return (
    snapshot.toolCategories.includes(categoryId) ||
    snapshot.toolCapabilityCategories.some(
      (category) => category.id === categoryId && category.enabled
    )
  )
}

function buildRuntimeToolCapabilityMap(snapshot: RuntimePromptSnapshot): string {
  const lines = [
    'Agent 工具执行链路：字段/枚举/约束以本轮工具 schema 和工具返回为准；只使用当前真实暴露的工具，不要猜工具名。',
    '通用工具协议：所有工具调用先按 schema/description 确认输入、能力前置、风险审批、预算和返回含义；复杂工具必须采用 discover/search/list -> stat/inspect/read(bounded) -> resolve/plan -> evidence/execute -> verify；简单无状态工具可直接调用，但仍要检查结果。',
    '预算与追溯：禁止让工具一次吞掉完整文件、全量结果或无界命令输出；优先使用 limit/range/max*/cursor。返回 truncated、has_more、next_cursor、低置信或证据冲突时，必须迭代补查；回答、编辑和结论要保留 source/path/page/chunk/revision/citation 等可追溯证据。',
    '复杂工具：跨文件、网页、文档、表格、幻灯片、命令执行、记忆、知识库、网页搜索、外部信息或写操作都算复杂；必须遵循本协议和工具 description 中的强制流程。',
  ]

  if (hasRuntimeTool(snapshot, 'tool_map')) {
    lines.push(
      '1) ContextOS 工具空间按操作系统方式使用：系统按 run profile 预驻留外层启动盘；缺少工具时优先 tool_request 提交压缩用户意图、期望能力和目标对象，由工具分配器维护目录并在下一轮发放真实 schema。需要一类能力或多个相关工具时可用 tool_batch(action:"discover"|"plan"|"import")，大范围按 ToolOS v2 的 domainIds/toolOsStates 批量定位；只查一个窄工具时用 tool_map/tool_find/tool_page 查索引、toolOsState 和 activation。查隐藏、loadable、needs_setup 或不确定工具时优先用 toolOsStates 过滤或省略状态过滤；判断下一步优先看 toolOsState：resident 可直接调用，loadable 走工具分配/换页，needs_setup 先处理 activation.dependencies，unavailable 改查替代工具。'
    )
  }

  if (hasRuntimeTool(snapshot, 'tool_find') && hasRuntimeTool(snapshot, 'show_user_action_cards')) {
    lines.push(
      '2) 插件/连接器和风险审批是外设依赖：不要重复调用被拦截工具；按页表依赖请求用户动作，必须等待时 blocking=true。'
    )
  }

  if (
    hasRuntimeTool(snapshot, 'run_command') ||
    hasRuntimeToolCategory(snapshot, 'system-control')
  ) {
    lines.push(
      '4) system command：先确认执行环境；未传 cwd 时默认在本次执行的 host sandbox 根目录运行，不代表项目根；项目内命令优先用 workspace run_command 或显式 cwd。设置 cwd、timeout、maxOutputChars 等预算；长输出先摘要/分页，退出码、stderr 和验证目标要写入证据，再决定重试或修复。'
    )
  }

  if (
    hasRuntimeToolCategory(snapshot, 'browser') ||
    hasPromptFeatureLabel(snapshot, 'Browser Use')
  ) {
    lines.push(
      '8) browser：先进入或确认站点会话，再用页面状态/DOM/截图做 bounded inspect；一次只执行必要动作，动作后重新观察；页面结论保留 URL、selector/text/screenshot 等来源，不凭旧截图继续操作。'
    )
  }

  if (hasRuntimeToolCategory(snapshot, 'office') || hasPromptFeatureLabel(snapshot, 'Office')) {
    lines.push(
      '9) office：文档/表格/幻灯片先 inspect 文件结构、页/表/幻灯片范围和关键 metadata；只读取或修改目标范围；编辑后必须 render/preview/validate，保留文件路径、页码、sheet/slide 等 citation。'
    )
  }

  if (
    hasRuntimeToolCategory(snapshot, 'memory') ||
    hasRuntimeToolCategory(snapshot, 'knowledge') ||
    hasRuntimeToolCategory(snapshot, 'web')
  ) {
    lines.push(
      '10) memory/knowledge/web：先 search/list 高召回候选，再 bounded read/retrieve 高信号条目；合并和回答必须保留来源、时间、scope、URL 或 citation；不足时改写 query，不要猜。'
    )
  }

  if (
    hasAnyRuntimeTool(snapshot, [
      'search_conversation_history',
      'read_evidence',
      'read_tool_payload',
      'search_terminal_output',
      'retrieve_chat_context',
    ])
  ) {
    lines.push(
      `11) 动态上下文：先看 ${PinnedEvidenceMarker}/${DynamicHandlesMarker}；必要时只调用本轮真实暴露的检索工具，按通用工具协议逐步取回证据。`
    )
  }

  return lines.join('\n')
}

function hasWorkspaceInspectCapability(snapshot: RuntimePromptSnapshot): boolean {
  return (
    hasRuntimeToolCategory(snapshot, 'workspace-inspect') ||
    hasAnyRuntimeTool(snapshot, [
      'velaros_workspace_status',
      'velaros_workspace_list_files',
      'velaros_workspace_search',
      'velaros_workspace_file_stat',
      'velaros_workspace_read',
      'velaros_workspace_resolve_target',
      'velaros_workspace_build_evidence',
    ])
  )
}

function hasWorkspaceEditCapability(snapshot: RuntimePromptSnapshot): boolean {
  return (
    hasRuntimeToolCategory(snapshot, 'workspace-edit') ||
    hasAnyRuntimeTool(snapshot, [
      'velaros_workspace_commit_edit',
      'velaros_workspace_prepare_edit',
      'velaros_workspace_amend_edit',
      'velaros_workspace_apply_edit',
      'velaros_workspace_diff',
    ])
  )
}

function hasWorkspaceExecuteCapability(snapshot: RuntimePromptSnapshot): boolean {
  return (
    hasRuntimeToolCategory(snapshot, 'workspace-execute') ||
    hasAnyRuntimeTool(snapshot, ['velaros_workspace_run_command', 'run_verification_plan'])
  )
}

function hasWorkspaceToolProtocol(snapshot: RuntimePromptSnapshot): boolean {
  return (
    hasWorkspaceInspectCapability(snapshot) ||
    hasWorkspaceEditCapability(snapshot) ||
    hasWorkspaceExecuteCapability(snapshot)
  )
}

function buildWorkspaceToolProtocol(snapshot: RuntimePromptSnapshot): string {
  const lines = ['Workspace 工具协议：']

  if (hasRuntimeTool(snapshot, 'run_command') && hasWorkspaceToolProtocol(snapshot)) {
    lines.push(
      '- 当前已有工作区工具时，项目文件读写、diff、编辑和项目内命令优先使用 workspace 工具；run_command 只用于系统级诊断、跨工作区探测或 workspace 工具明确不可用的兜底。'
    )
  }

  if (hasWorkspaceInspectCapability(snapshot)) {
    lines.push(
      '- workspace inspect：遵循 velaros_workspace_list_files/velaros_workspace_search -> velaros_workspace_file_stat/velaros_workspace_read(bounded) -> velaros_workspace_resolve_target -> velaros_workspace_build_evidence；路径、目录树、glob 和深度发现用 velaros_workspace_list_files，limit 必传，深度字段是 maxDepth 不是 depth；使用 query、glob 或 extensions 时必须同时传 maxDepth。velaros_workspace_read 只用于文件正文窗口读取，字段是 paths/range:{startLine,endLine}/maxChars/maxBytes，不支持 ranges 或顶层 startLine/endLine，也不要把 maxDepth 等目录发现字段传给 read。先定位候选，再有界读取，再解析目标，最后形成带 revision/citation 的 EvidencePack。禁止整文件盲读；读结果 stale:true 必须重读。'
    )
  }

  if (hasWorkspaceEditCapability(snapshot)) {
    lines.push(
      '- 工作区写改：复杂改动先完成 workspace inspect 的 bounded read/resolve_target/build_evidence，拿到 revision/citation 后再写。优先 commit_edit（预览并按暂存内容校验，通过才应用）；commit_edit 默认不跑 Prettier/ESLint，它们属于收尾 finalizer，显式 checks 才运行；返回 needs_model_review/error 时先看 diagnostics/error，局部问题用 amend_edit 给该 transaction 追加修补操作；需人工分步审阅时用 prepare_edit -> diff/validate -> apply_edit；BASE_REVISION_MISMATCH 则重读。'
    )
  }

  if (hasWorkspaceExecuteCapability(snapshot)) {
    lines.push(
      '- workspace execute：velaros_workspace_run_command 是工作区环境，run_verification_plan 是工作区验证计划；先确认 active root/cwd，设置 timeout、maxOutputChars 等预算；退出码、stderr 和验证目标要写入证据，再决定重试或修复。'
    )
  }

  return lines.join('\n')
}

/**
 * 判断当前是否在实际项目工作区中（非纯 session 临时目录）。
 * 编码流程、单轮吸吐策略等内容在用户打开项目时就应该可用，而不是等文件修改后才提示。
 * source === 'user' 是用户主动添加项目的明确信号；'session' 是自动创建的临时目录。
 */
function hasActiveProject(snapshot: RuntimePromptSnapshot): boolean {
  return snapshot.activeWorkspaceRootSource === 'user'
}

function buildDevWorkbenchWorkflow(): string {
  return [
    '开发工作台流程：',
    '- 先把本轮目标约束到当前 run、当前项目和当前隔离工作区，不把历史任务扩散成大重构。',
    '- 改代码前检查当前 diff、相关模块和项目文档路线；如果项目执行流程给出验证入口，优先采用它。',
    '- 需要 UI、冷启动或运行态证据时，使用当前项目的常规验证入口采集截图、DOM、console 和 runtime error。',
    '- 运行与验证状态记录在轻量运行/验证账本；外部 Agent 通过 velaros agent / quality CLI 与 .velaros/ 制品协作，应用内不再开放实时控制面。',
    '- 改动影响行为、架构、提示词、验证策略或长期约束时，同步对应文档。',
    '- 收尾说明命令验证、运行态证据或跳过原因，以及是否需要宿主重启。',
  ].join('\n')
}

function formatActiveContextKind(kind: ActiveContextArtifact['kind']): string {
  switch (kind) {
    case 'plan':
      return '方案/计划'
    case 'decision':
      return '决策'
    case 'requirement':
      return '约束/需求'
  }
}

function formatActiveContextArtifacts(artifacts: ActiveContextArtifact[]): string {
  const lines = [
    '当前活跃上下文（不会随历史压缩丢失，优先于自动压缩摘要）：',
    '- 若用户明确完成、取消或改变目标，必须及时更新或归档对应上下文，不要继续沿用旧方案。',
  ]

  artifacts.slice(0, 6).forEach((artifact, index) => {
    lines.push(
      `${index + 1}. ${formatActiveContextKind(artifact.kind)}：${artifact.title} (${artifact.scope})`
    )
    if (artifact.workspaceRoot) {
      lines.push(`   工作区：${artifact.workspaceRoot}`)
    }
    lines.push(
      ...artifact.content
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => `   ${line}`)
    )
  })

  if (artifacts.length > 6) {
    lines.push(`- 另有 ${artifacts.length - 6} 条活跃上下文未展示。`)
  }

  return lines.join('\n')
}

function getSessionActiveDirectives(snapshot: RuntimePromptSnapshot): ActiveContextArtifact[] {
  const directives = snapshot.sessionActiveDirectives
  if (!directives) return []

  return directives.filter(
    (directive) =>
      directive.kind === 'requirement' &&
      directive.scope === 'session' &&
      directive.status === 'active' &&
      isTrue(directive.metadata?.directive)
  )
}

function formatActiveContextGovernance(report: ActiveContextGovernanceReport): string {
  const actionable = report.suggestions.filter((suggestion) => suggestion.action !== 'keep')
  const lines = [
    '活跃上下文治理建议（不会自动归档；必须由用户或工具显式确认）：',
    `- ${report.summary}`,
  ]

  actionable.slice(0, 4).forEach((suggestion, index) => {
    lines.push(
      `${index + 1}. ${suggestion.action} · ${suggestion.title} (${suggestion.kind}, ${suggestion.severity})`,
      `   reason: ${suggestion.reason}`
    )
  })

  if (actionable.length > 4) {
    lines.push(`- 另有 ${actionable.length - 4} 条治理建议未展示。`)
  }

  return lines.join('\n')
}

function formatDirectiveTypeLabel(artifact: ActiveContextArtifact): string {
  const directiveType = artifact.metadata?.directiveType
  switch (directiveType) {
    case 'prohibition':
      return '禁令'
    case 'preference':
      return '偏好'
    case 'process':
      return '流程'
    case 'requirement':
      return '需求'
    default:
      return '其他'
  }
}

function formatSessionActiveDirectives(directives: ActiveContextArtifact[]): string {
  const lines = [
    'Session 活跃约束（用户已明确固定，当前会话每轮都必须遵守）：',
    '- 这些约束优先于普通记忆、召回、项目规则、自动建议和较旧历史摘要。',
    '- 只有用户明确取消，或你调用 archive_active_directive 归档后，才停止遵守对应约束。',
    '- 如果用户明确说“禁止/不要再/以后不要/本会话不允许”等长期约束，调用 upsert_active_directive 固定；如果用户说“取消/不需要这个禁令/以后可以”，调用 archive_active_directive 取消；普通抱怨或一次性偏好不要自动固定。',
  ]

  directives.slice(0, 8).forEach((directive, index) => {
    lines.push(`${index + 1}. [${formatDirectiveTypeLabel(directive)}] ${directive.title}`)
    lines.push(
      ...directive.content
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => `   ${line}`)
    )
  })

  if (directives.length > 8) {
    lines.push(
      `- 另有 ${directives.length - 8} 条 session 活跃约束未展示；必要时调用 list_active_directives 检查。`
    )
  }

  return lines.join('\n')
}

/** 创建一个固定文本 prompt 段。 */
function createTextPromptSegment(args: {
  id: string
  label: string
  stability: PromptSegmentStability
  source: PromptSegmentSource
  priority: number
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
    when: args.when,
    render: () => args.text,
  }
}

/** 创建角色 prompt 段。 */
function createRolePromptSegment(id: string, text: string): PromptSegmentDefinition {
  return createTextPromptSegment({
    id: `role.${id}`,
    label: 'Role Prompt',
    stability: 'stable',
    source: 'role',
    priority: PromptSegmentPriority.role,
    text,
  })
}

/** 创建技能 prompt 段。 */
function createSkillPromptSegment(id: string, text: string): PromptSegmentDefinition {
  return createTextPromptSegment({
    id: `skill.${id}`,
    label: 'Role Skill',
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

function createThinkingDepthPromptSegment(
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

/** 根据当前运行态快照生成动态 runtime prompt 段。 */
function createRuntimePromptSegments(snapshot: RuntimePromptSnapshot): PromptSegmentDefinition[] {
  const responseLanguage = snapshot.locale === 'zh-CN' ? '简体中文' : 'English'

  return [
    createTextPromptSegment({
      id: 'runtime.development-tool-quality-p0',
      label: 'Development Tool Quality P0',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.developmentP0,
      when: () => snapshot.agentSurfaceId === 'dev-workbench',
      text:
        snapshot.runProfile === 'tiny'
          ? 'DEV 控制台：工具异常（连续失败、null/空、无 error/reason、schema/描述不清）先向用户说明并归因；系统 bug 才停，模型决策问题说明原因后继续。'
          : [
              'DEV 控制台 P0：工具异常先归因。',
              '- 触发：连续失败、null/空且无 error/reason、schema/参数类型不符、描述/示例不清、可用性/挂载不一致、错误不可定位。',
              '- 先告知用户“工具/系统能力需要优化”，列工具/链路、入参/复现、实际/期望，并判断根因属于系统/运行态 bug 还是模型自己的调用决策问题。',
              '- 若是系统/运行态 bug：说明建议修复位置和恢复条件，停止依赖该问题工具的原任务，等待修复或用户确认。',
              '- 若是模型决策问题：说明当时为什么这么调用或编排，然后用修正后的流程继续推进；禁止沉默绕过、猜测或手工复制结果。',
              '- 用户改目标为修工具时才修；优先修统一注册/分发/参数校验/错误包装，不逐个打补丁。',
              '- 非阻断：主动审计系统提示词质量；若发现任何影响理解、一致性、执行效率、成本或可靠性的问题（包括但不限于看不懂、冗余、冲突、废话、过度约束、缺少边界、优先级不清、容易误导），不影响任务推进；最终总结给“提示词优化建议”，说明问题位置/类型、影响、修改建议和预期收益。',
            ].join('\n'),
    }),
    createTextPromptSegment({
      id: 'runtime.session',
      label: 'Session Runtime',
      stability: 'dynamic',
      source: 'runtime',
      priority: 9000,
      text:
        snapshot.runProfile === 'tiny'
          ? `输出语言：${responseLanguage}。`
          : [
              `当前界面语言：${responseLanguage}。`,
              `所有可见输出必须使用${responseLanguage}，包括思考过程、reasoning 摘要、状态说明、工具前后说明和最终回复。`,
              '不要因为工具输出、代码注释、模型默认语言或上下文混杂而切换语言。',
              '必要的代码、命令、路径、API 名称、错误原文和专有名词可以保留原文。',
            ].join('\n'),
    }),
    createTextPromptSegment({
      id: 'runtime.session-active-directives',
      label: 'Session Active Directives',
      stability: 'dynamic',
      source: 'user',
      priority: PromptSegmentPriority.skill + 10,
      when: () => !getSessionActiveDirectives(snapshot).isEmpty,
      text: formatSessionActiveDirectives(getSessionActiveDirectives(snapshot)),
    }),
    createTextPromptSegment({
      id: 'runtime.session-active-directive-tools',
      label: 'Session Active Directive Tools',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice - 22,
      when: () =>
        hasAnyRuntimeTool(snapshot, [
          'list_active_directives',
          'upsert_active_directive',
          'archive_active_directive',
        ]),
      text: [
        'Session 活跃约束生命周期：',
        '- 用户明确说“禁止/不要再/以后不要/本会话不允许”等需要后续轮次固定遵守的规则时，调用 upsert_active_directive 写入当前 session。',
        '- 用户明确说“取消/不需要这个禁令/以后可以/刚才那条不要固定”等取消意图时，先用 list_active_directives 确认，再调用 archive_active_directive 归档。',
        '- 普通抱怨、一次性偏好或含糊表达不要自动固定；不确定时先问一句。',
      ].join('\n'),
    }),
    createTextPromptSegment({
      id: 'runtime.visible-execution-closure',
      label: 'Visible Execution And Closure',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice - 20,
      text:
        snapshot.runProfile === 'tiny'
          ? '可见执行与收尾：使用工具前后用一句话交代进展；任务完成、阻塞、出错或停止时必须给最终可见总结，不要只停在工具结果。'
          : [
              '可见执行与收尾：',
              '- 进入工具、检索、读写、浏览器或命令执行链时，工具批次前先用一句话说明当前目标和下一步；批次后根据结果更新判断，不要连续多轮只发工具调用而没有可见说明。',
              '- 拿到足够证据后必须停止扩查并先生成可见汇总；除非工具结果明确暴露新的阻断证据缺口，不要为了低收益补全继续扩大范围。',
              '- 如果上一轮刚收到工具结果且还没有对用户汇总，下一步优先汇总、归因或给出可交付结果，而不是直接继续下一批工具。',
              '- 任何任务完成、被阻塞、出错或停止依赖某个工具时，最后一条可见回复必须总结：结论/已完成、关键证据或改动、验证/未覆盖、下一步或阻塞点。',
              '- 最终总结匹配用户目标和任务复杂度：小任务可以一句话；复杂任务给问题清单、修复项和验证结果，避免机械长篇。',
            ].join('\n'),
    }),
    createTextPromptSegment({
      id: 'runtime.goal-mode',
      label: 'Goal Mode',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice - 18,
      when: () => snapshot.goalMode,
      text: [
        '目标模式：本次执行由用户要求持续推进直到目标完成。',
        '- 不要因为时间或步数预算提前收尾；只有目标已完成、用户中止、或出现明确阻塞且无法继续推进时才结束。',
        '- 结束前必须自查目标是否真正完成；涉及代码或文件改动时，优先运行能证明结果的验证。',
        '- 如果发现尚未完成，继续选择下一步工具、读取、修改或验证，而不是给“后续可以”式总结。',
      ].join('\n'),
    }),
    {
      id: 'runtime.workspace-roots',
      label: 'Workspace Roots',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 1,
      // 只有用户选择了实际项目（不是纯 session）时才展示工作区信息。
      when: () =>
        hasActionCapabilities(snapshot) &&
        !!snapshot.activeWorkspaceRoot &&
        snapshot.activeWorkspaceRoot !== snapshot.sessionRoot,
      render: () =>
        [
          `- 激活工作区：${snapshot.activeWorkspaceRoot} (${snapshot.activeWorkspaceRootSource ?? 'unknown'})`,
          snapshot.visibleRoots.length > 1
            ? `- 已登记工作区：${snapshot.visibleRoots.join(' | ')}`
            : null,
          snapshot.hiddenRootCount > 0 ? `- 其余工作区数量：${snapshot.hiddenRootCount}` : null,
        ]
          .filter(Boolean)
          .join('\n'),
    },
    createTextPromptSegment({
      id: 'runtime.workspace-tool-protocol',
      label: 'Workspace Tool Protocol',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 2,
      when: () => snapshot.runProfile !== 'tiny' && hasWorkspaceToolProtocol(snapshot),
      text: buildWorkspaceToolProtocol(snapshot),
    }),
    createTextPromptSegment({
      id: 'runtime.workspace-fs-touch-hint',
      label: 'Workspace Filesystem Touch Hint',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 6,
      when: () => !!snapshot.workspaceFilesystemTouchHint && hasActiveProject(snapshot),
      text: snapshot.workspaceFilesystemTouchHint,
    }),
    createTextPromptSegment({
      id: 'runtime.workspace-active-editor-hint',
      label: 'Workbench Editor Focus Hint',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 7,
      when: () => !!snapshot.workspaceActiveEditorHint && hasActiveProject(snapshot),
      text: snapshot.workspaceActiveEditorHint,
    }),
    createTextPromptSegment({
      id: 'runtime.project-ai-rules',
      label: 'Project AI Rules',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 8,
      when: () =>
        snapshot.agentSurfaceId !== 'memory-manager' &&
        !!snapshot.projectAiRulesPrompt &&
        hasActiveProject(snapshot),
      text: snapshot.projectAiRulesPrompt,
    }),
    {
      id: 'runtime.browser-intent',
      label: 'Browser Intent',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 5,
      when: () => !!snapshot.browserIntentHint,
      render: () => {
        const hint = snapshot.browserIntentHint
        if (!hint) return null

        const lines = ['浏览器路由提示：', `- 触发原因：${hint.reason}`]
        if (hint.targetUrl) {
          lines.push(`- 目标网站：${hint.targetUrl}`)
        }

        switch (hint.action) {
          case 'request-browser-plugin':
            lines.push(
              '- 需要检查网页时仍以内部浏览器为目标；当前只是浏览器插件尚未加载。',
              '- 直接用 tool_replace(pageIn:["plugin:browser"]) 或 tool_replace(pageIn:["capability:browser"]) 静默启用浏览器能力；不要创建用户动作卡。',
              '- 下一轮真实浏览器工具暴露后，第一步调用 enter_browser_site 进入目标网站，再继续 inspect、screenshot 或受控页面动作。'
            )
            break
          case 'enter-site':
            lines.push(
              '- 不要默认在外部系统浏览器打开 URL；优先使用内部浏览器站点会话。',
              '- 使用内部浏览器站点会话；进入后按需检查页面、保存页面状态，或执行受控页面动作。'
            )
            break
          case 'use-current-site':
            lines.push('- 用户像是在指挥当前网页；优先使用当前浏览器上下文和浏览器能力。')
            if (hint.targetUrl) {
              lines.push('- 当前浏览器已在同站点；确需导航时再切到目标 URL。')
            }
            break
          case 'ask-for-target':
            lines.push('- 网页意图存在但目标 URL 不明确；上下文无法判断时，简短询问 URL。')
            break
        }

        return lines.join('\n')
      },
    },
    {
      id: 'runtime.browser',
      label: 'Browser Runtime',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 10,
      when: () => snapshot.browserModeActive,
      render: () =>
        [
          '浏览器运行态：',
          `- 当前网站：${snapshot.browserUrl ?? '未知'}`,
          `- 当前网站工区：${snapshot.browserWorkspaceRoot ?? '未知'}`,
          '- 网站工区只供浏览器能力访问；页面稳定后保存状态和可复用流程；执行前先预演，再执行受控动作。',
          isPresent(snapshot.browserModeProjectActivityCount) &&
          snapshot.browserModeProjectActivityCount > 0
            ? `- 当前已在浏览器工作区外持续执行了 ${snapshot.browserModeProjectActivityCount} 次项目操作；如果不再需要浏览器能力，用 workspace_roots 直接切换回项目工作区。`
            : null,
        ]
          .filter(Boolean)
          .join('\n'),
    },
    {
      id: 'runtime.browser-control-mode',
      label: 'Browser Control Mode',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 11,
      when: () => snapshot.browserModeActive || hasPromptFeatureLabel(snapshot, 'Browser Use'),
      render: () =>
        (snapshot.browserControlMode ?? 'code-first') === 'screen-first'
          ? [
              '浏览器行为模式：屏幕驱动优先。',
              '- 优先基于页面截图、可见状态、鼠标轨迹和键盘/坐标动作判断下一步。',
              '- 浏览器步骤完成后，系统会等待页面加载、网络空闲和 DOM/layout 连续稳定；只有截图 diff 显示页面实际变化时，才把自动截图随工具结果带给下一步模型。',
              '- 自动截图会保留本地高清未标注 PNG 给用户预览；给模型发送的是单独压缩的模型图，可能带“用户当前可视区域/屏幕外区域”标注，不会污染本地原图。',
              '- 自动截图默认覆盖完整页面可渲染范围；工具结果包含 capture、modelImage.coordinateMap、diff、viewport/scroll/zoom/cursor、稳定性和近期浏览器事件。若需根据模型图点击，先用 coordinateMap 把模型图像素换算为 page CSS 坐标，再减去 visibleViewport.x/y 得到 browser_click_coordinates 所需的 viewport 坐标。',
              '- 请直接理解截图内容，不要依赖自动元素识别。',
              '- 如果自动截图高置信检测到登录、验证码或会话过期页面，系统会先弹出阻塞操作卡让用户在浏览器内完成登录；用户确认后会重新等待页面稳定并截图，再继续给模型下一步。',
              '- 下载、新窗口、权限请求和 JS 弹窗会进入 browser_get_page_diagnostics 事件流；看到 pending 事件时先用 browser_list_pending_events，再用 browser_handle_dialog / browser_handle_download / browser_handle_permission 处理，然后继续页面操作。',
              '- 直接保存页面图片/视频：browser_list_media_sources（或 browser_evaluate_script preset=media_sources）找 http(s) URL，再 browser_fetch_resource 写入 downloads/；仅页面主动触发的下载才走 browser_handle_download。',
              '- WYSIWYG 提取：browser_export_page 统一路由（content/screenshot/region/pdf/media/resources/table/snapshot）；正文用 browser_extract_page_content；区域截图 browser_capture_region；资源清单 browser_list_page_resources。',
              '- 限制：blob:/DRM/m3u8/canvas/跨域 iframe 不可直接提取；懒加载内容先 browser_scroll_page。',
              '- selector 未命中时优先 browser_query_elements 刷新 target；click 可自动尝试坐标恢复，仍失败则截图标注后 browser_click_coordinates。',
              '- 只有需要归档、对比或用户明确要截图文件时，才额外调用 browser_capture_screenshot。',
            ].join('\n')
          : [
              '浏览器行为模式：代码驱动优先。',
              '- 优先使用 DOM 检查、选择器、元素 target、页面状态和结构化浏览器动作，减少视觉 token 成本。',
              '- 此模式不会在每次浏览器操作后自动截图；只有明确需要视觉判断、用户要求截图或结构化方式失败时，才调用截图/屏幕工具。',
              '- 当 DOM/selector/target 不可靠、页面遮挡、canvas/自定义控件、拖拽/hover 等结构化方式处理不了时，再切到截图、鼠标、键盘和视觉操作。',
              '- 阻塞事件（dialog/download/permission）pending 时用 browser_list_pending_events + browser_handle_*；selector 未命中时先 browser_query_elements，click 可走坐标恢复链。',
              '- 保存页面媒体：browser_list_media_sources → browser_fetch_resource（downloads/）；被动下载事件仍用 browser_handle_download。',
              '- WYSIWYG 提取：browser_export_page 或 browser_extract_page_content / browser_capture_region / browser_list_page_resources；blob/DRM/m3u8/跨域 iframe 除外。',
            ].join('\n'),
    },
    {
      id: 'runtime.browser-assets',
      label: 'Browser Workspace Assets',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 15,
      when: () => !!snapshot.browserAssetSummary,
      render: () => {
        const summary = snapshot.browserAssetSummary
        if (!summary) return null

        const lines = [
          '当前网站已有可复用产物：',
          `- 网站：${summary.siteUrl}`,
          `- 网站工区：${summary.workspaceRoot}`,
          '- 优先复用这些路径；执行已有流程前先读取并预演。',
        ]
        summary.groups.forEach((group) => {
          lines.push(`- ${group.label}：${group.paths.join(' | ')}`)
        })

        return lines.join('\n')
      },
    },
    createTextPromptSegment({
      id: 'runtime.file-placement',
      label: 'File Placement Policy',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 20,
      when: () => hasActionCapabilities(snapshot),
      text: [
        '文件放置：临时文件、导出稿、一次性脚本和测试产物放 session 工区；项目代码、配置和仓库资产放项目工作区。',
        'session 工区可直接读写；读取工作区外文件用 read_any_file，普通 workspace 工具必须先进入对应项目工作区。',
        'workspace 工具绑定当前 active 项目 root；不能在 A 工作区上下文里调用 B 工作区的 workspace 工具，也不能让一次 workspace 编辑事务横跨多个项目 root。',
        '需要读取、执行或修改另一个项目时，先用 workspace_roots 请求进入/切换目标工作区；支持 cwd 的工具也会先触发目标工作区授权/切换，再在该 root 内运行。',
        '跨项目改动按项目分开处理：切到目标 root 后重新读取目标文件，再 prepare/apply；回到另一个项目时再次切换并重新读取。',
        '用户拒绝授权时，追问、跳过该改动或说明无法继续。',
      ].join('\n'),
    }),
    {
      id: 'runtime.project-execution-workflow',
      label: 'Project Execution Workflow',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 26,
      when: () => !!snapshot.projectExecutionWorkflow,
      render: () => snapshot.projectExecutionWorkflow,
    },
    {
      id: 'runtime.dev-workbench-workflow',
      label: 'Dev Workbench Workflow',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 27,
      when: () => snapshot.developerContext === 'dev-workbench',
      render: () => buildDevWorkbenchWorkflow(),
    },
    createTextPromptSegment({
      id: 'runtime.memory-management-workflow',
      label: 'Memory Management Workflow',
      stability: 'dynamic',
      source: 'memory',
      priority: PromptSegmentPriority.runtime + 28,
      when: () => snapshot.agentSurfaceId === 'memory-manager',
      text: [
        '你正在 Memory 管理台的侧边 AI 中工作，目标是帮助用户治理长期记忆，而不是泛泛聊天。',
        '当前场景只支持 memory 工具：检索、读取、保存、合并和归档记忆。不要尝试启用工作区、浏览器、系统控制、知识重建或其它聊天页能力。',
        '归档是模型侧的删除语义，但它是软删除：归档后默认不可见，不参与搜索、召回、画像和自动上下文；真正删除只能由用户在记忆管理页面手动执行。',
        '遇到改文件、跑命令、操作浏览器、重建索引、系统设置等非记忆治理需求，直接说明当前记忆管理场景不支持。',
        '处理候选记忆时先解释风险和影响：低置信候选需要用户确认后才能进入正式召回；不要擅自把不确定内容写成 user/project/task 长期事实。',
        '给出操作建议时使用当前页面能执行的动作名称，例如“确认沉淀”“编辑”“归档”“删除”。',
        '写入记忆必须保留 scope：项目/任务/session 记忆应携带 workspaceRoot，任务记忆还应携带 taskKey。',
      ].join('\n'),
    }),
    createTextPromptSegment({
      id: 'runtime.tool-capability-map',
      label: 'Agent Tool Execution Chain',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 31,
      when: () => snapshot.runProfile !== 'tiny' && hasAnyRuntimeToolAvailable(snapshot),
      text: buildRuntimeToolCapabilityMap(snapshot),
    }),
    createTextPromptSegment({
      id: 'runtime.run-profile',
      label: 'Run Profile',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 32,
      when: () => snapshot.runProfile !== 'tiny',
      text: [
        `运行模式：当前生效 ${snapshot.runProfile}。auto 由模型上下文窗口解析；balanced 保持默认稳定体验；compact/tiny 压缩工具和提示词；expanded 面向大上下文强模型。`,
        `工具参数复杂度由运行模式内置决定，当前为 ${snapshot.toolSurfaceProfile}。不要把它当作独立开关；需要更强或更省的运行策略时只切换运行模式。`,
        '当前模式不够时，先简短说明需要更多上下文/工具，再调用 switch_run_profile 申请切换。',
      ].join('\n'),
    }),
    {
      id: 'runtime.memory-autonomy',
      label: 'Memory Autonomy',
      stability: 'dynamic',
      source: 'memory',
      priority: PromptSegmentPriority.memory - 20,
      when: () => snapshot.toolCategories.includes('memory') && snapshot.autoMemoryEnabled,
      render: () =>
        [
          '记忆自治策略：',
          '- 当前允许模型自主记忆；只有你判断值得长期复用时，才主动调用 memory 工具。',
          '- 运行结束后可能还有独立的低频自动记忆通道做补充判断；不要为了记忆追加解释、重复答复或等待下一轮。',
          '- 默认跳过。只保存稳定、明确、未来会复用的信息：偏好、profile、项目事实、约束、决策、纠错和反复出现的任务上下文。',
          '- 不要为记忆打断当前目标；除非用户明确要求“记住/保存/更新记忆”，否则先完成用户任务，再在确有价值时写入。',
          '- 不保存寒暄、一次性过程、未确认猜测、临时状态、密钥/凭据/敏感原文，或用户表示不要记住的内容。',
          '- 写入前先用 search_memories 检索已有记忆；同主题用 save_memory 合并旧记录，不要新建平行重复记忆。',
          '- kind：user 放偏好/profile；project 放项目事实；task 放可复用决策和路线；session 放本会话后续可能需要的信息。',
        ].join('\n'),
    },
    {
      id: 'runtime.memory-manual-only',
      label: 'Memory Manual Only',
      stability: 'dynamic',
      source: 'memory',
      priority: PromptSegmentPriority.memory - 20,
      when: () => snapshot.toolCategories.includes('memory') && !snapshot.autoMemoryEnabled,
      render: () =>
        [
          '记忆写入策略：',
          '- 当前禁止主动记忆；不要因观察到偏好、项目事实或任务经验就写入记忆。',
          '- 只有用户明确要求“记住/保存/更新记忆”时才写入。',
          '- 写入前必须检索已有记忆；同主题合并旧记录。',
        ].join('\n'),
    },
    {
      id: 'runtime.memory-knowledge-routing',
      label: 'Memory Knowledge Routing',
      stability: 'dynamic',
      source: 'knowledge',
      priority: PromptSegmentPriority.memory - 10,
      // 与 memory-autonomy 保持一致：验证通过时才注入，不对每轮空转都发。
      when: () =>
        (snapshot.toolCategories.includes('memory') ||
          snapshot.toolCategories.includes('knowledge')) &&
        snapshot.verificationStatus === '通过',
      render: () =>
        [
          '记忆与知识分层决策：',
          '- 记忆是运行记录：偏好、决策、纠错、任务过程和历史验证。知识是项目事实：文档、代码、配置、API、架构规则。',
          '- 记忆上升为知识：事实被反复使用、已稳定确认、影响项目/团队或应进入文档。上升时更新对应工作区文档，同步知识库，并把原记忆标注为已沉淀（仍使用 session/user/project/task 作用域记忆，不要用已废弃的 memory kind）。',
          '- 区域：用户记忆可全局；项目、任务、会话记忆和知识必须绑定对应工作区。不要把 A 项目的记忆用于 B 项目，除非用户要求跨项目对比。',
          '- 召回：偏好、历史决策和任务经验先搜记忆；项目规则、代码结构和 API 先搜知识。编码任务通常先找路线和坑，再用当前文件验证事实。',
          '- 冲突：当前文件和知识优先于旧记忆；记忆是线索，不替代当前工作区验证。',
        ].join('\n'),
    },
    {
      id: 'runtime.selected-capability-hints',
      label: 'Selected Capabilities',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 32,
      when: () => !snapshot.selectedPromptFeatureLabels.isEmpty,
      render: () =>
        [
          '本轮已选能力：',
          `- ${formatLabelList(snapshot.selectedPromptFeatureLabels)}`,
          '- 工具空间：系统按 run profile 预驻留外层启动盘；缺少能力时先用 tool_request 提交压缩意图、期望能力和目标对象，由工具分配器在下一轮发放真实 schema；需要一类能力或多个相关工具时用 tool_batch 按 domainIds/toolOsStates 批量发现/计划/导入，只查一个窄工具时再用 tool_map/tool_find/tool_page 查索引和状态。',
        ].join('\n'),
    },
    {
      id: 'runtime.office-authoring-guidance',
      label: 'Office Authoring',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 33,
      when: () =>
        hasPromptFeatureLabel(snapshot, 'Office') ||
        hasPromptFeatureLabel(snapshot, 'Word') ||
        hasPromptFeatureLabel(snapshot, 'PowerPoint'),
      render: () => {
        const wantsAllOffice = hasPromptFeatureLabel(snapshot, 'Office')
        const wantsWord = wantsAllOffice || hasPromptFeatureLabel(snapshot, 'Word')
        const wantsPowerPoint = wantsAllOffice || hasPromptFeatureLabel(snapshot, 'PowerPoint')

        return [
          'Office 产物策略：',
          wantsWord
            ? '- Word/论文：生成论文、课程论文、报告、开题/综述时优先调用 create_word_document，并使用 profile=academic-paper 或 thesis；传入 title、author、metadata、abstract、keywords、includeTableOfContents=true。正文必须用 heading/paragraph/table/bullets 结构，不要把整篇论文塞成单个纯段落。'
            : null,
          wantsPowerPoint
            ? '- PowerPoint：生成正式 PPT 时优先调用 create_presentation 的 template=modern/consulting/academic；控制每页一个主结论，正文 3-6 点以内。需要数据图时使用 chart 元素，而不是把图表写成静态段落；需要精排时用 text/table/shape/image/chart 结构化元素。'
            : null,
          '- 信息不全时先用 show_user_action_cards 发一张紧凑需求表（formXml + submit_form），而不是猜关键参数：Word 至少确认题目、作者、用途/profile、学校/课程/导师等元数据、摘要/关键词、提纲、语言和篇幅；PPT 至少确认受众、目标、模板风格、页数、数据/图片素材、是否要演讲备注。只问缺失且会影响成品质量的选项。',
          '- 处理旧版 Word 时优先走内部 .doc → .docx 归一化；生成或转换后可调用 preview_office_document 解析 docx/pptx/xlsx，并输出 HTML 预览给浏览器查看。预览用于检查结构、标题、表格、幻灯片和关键内容，不要把它当成像素级 Office 渲染器。',
          '- Office 文件属于最终产物：写入工作区后确认路径、格式和关键内容即可，除非用户要求，不为非代码产物跑代码测试。',
        ]
          .filter(Boolean)
          .join('\n')
      },
    },
    {
      id: 'runtime.system-tools',
      label: 'System Tools',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 35,
      when: () => !snapshot.systemToolHints.isEmpty,
      render: () =>
        [
          '已确认可用的系统命令提示：',
          ...snapshot.systemToolHints.map((hint) => `- ${hint.availableCommand}：${hint.prompt}`),
          '- 未列出的系统命令不要默认假设可用；缺失且最适合当前任务时，使用当前开放的安装建议能力；否则改用已开放工具或请求用户帮助。',
        ].join('\n'),
    },
    createTextPromptSegment({
      id: 'runtime.coding-session',
      label: 'Coding Runtime',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 40,
      // 有项目时始终展示编码状态（让模型知道起点），有改动时同样保留。
      when: () => hasActiveProject(snapshot) || snapshot.modifiedCount > 0,
      text: [
        snapshot.modifiedCount > 0
          ? snapshot.thinkingDepth !== 'fast' && snapshot.modifiedCountIsAcknowledged
            ? `编码状态：已有未检查改动 ${snapshot.modifiedCount} 个，最近验证 ${snapshot.verificationStatus}`
            : `编码状态：已修改文件 ${snapshot.modifiedCount} 个，最近验证 ${snapshot.verificationStatus}`
          : `编码状态：已修改文件 0 个，最近验证 ${snapshot.verificationStatus}`,
        snapshot.thinkingDepth !== 'fast' && snapshot.verificationStatus === '通过'
          ? '最近验证已通过；除非新增编辑或用户明确要求更广覆盖，不要重复运行相同验证，优先检查 diff 并收尾。'
          : null,
      ]
        .filter(Boolean)
        .join('\n'),
    }),
    {
      id: 'runtime.active-context',
      label: 'Active Context',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice - 10,
      when: () => !snapshot.activeContextArtifacts.isEmpty,
      render: () => formatActiveContextArtifacts(snapshot.activeContextArtifacts),
    },
    {
      id: 'runtime.active-context-governance',
      label: 'Active Context Governance',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice - 5,
      when: () =>
        !!snapshot.activeContextGovernanceReport?.suggestions.some(
          (suggestion) => suggestion.action !== 'keep'
        ),
      render: () =>
        snapshot.activeContextGovernanceReport
          ? formatActiveContextGovernance(snapshot.activeContextGovernanceReport)
          : null,
    },
    {
      id: 'runtime.plan-maintenance',
      label: 'Plan Maintenance',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice,
      when: () => snapshot.canUpdatePlan && snapshot.userRequestedPlan,
      render: () =>
        '计划维护：复杂任务才使用计划能力；建立计划后继续推进实际工作，能同批就和实际工具同批发出。只有状态实质变化才更新，完成时给最终状态。长任务说明保留目标、已完成、待处理、验证状态和阻塞点；简单任务不建计划。',
    },
    {
      id: 'runtime.execution-plan',
      label: 'Execution Plan',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice + 10,
      when: () => !!snapshot.executionPlanPreview,
      render: () => `当前计划：${snapshot.executionPlanPreview}`,
    },
    {
      id: 'runtime.execution-advice',
      label: 'Execution Advice',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice + 20,
      when: () => !!snapshot.currentExecutionAdvice,
      render: () => `当前执行建议：${snapshot.currentExecutionAdvice}`,
    },
    {
      id: 'runtime.interaction-recovery',
      label: 'Interaction Recovery',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice + 25,
      when: () => snapshot.recentToolFailures.length >= 2,
      render: () =>
        [
          '交互恢复提醒：最近连续出现工具失败或无效尝试。',
          `- 近期失败：${snapshot.recentToolFailures.slice(0, 3).join(' | ')}`,
          '- 如果下一步仍不明确，优先向用户说明卡点并请求补充信息、替代工具或偏好；不要在同一失败路径继续空转。',
        ].join('\n'),
    },
    {
      id: 'runtime.dev-environment',
      label: 'Dev Environment',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.devEnvironment,
      when: () => !!snapshot.devEnvironmentContext,
      render: () => snapshot.devEnvironmentContext,
    },
  ]
}

function createKnowledgePromptSegment(
  id: 'coding-knowledge' | 'coding-code-rag',
  text: string
): PromptSegmentDefinition {
  return createTextPromptSegment({
    id: `knowledge.${id}`,
    label: id === 'coding-knowledge' ? 'Knowledge Recall' : 'Code RAG',
    stability: 'dynamic',
    source: 'knowledge',
    priority:
      id === 'coding-knowledge'
        ? PromptSegmentPriority.knowledge
        : PromptSegmentPriority.knowledge + 10,
    text,
  })
}

function createMemoryPromptSegment(
  id: 'coding-memory' | 'coding-strategy' | 'coding-guardrail',
  text: string
): PromptSegmentDefinition {
  const priorities = {
    'coding-memory': PromptSegmentPriority.memory,
    'coding-strategy': PromptSegmentPriority.strategy,
    'coding-guardrail': PromptSegmentPriority.guardrail,
  } as const

  return createTextPromptSegment({
    id: `memory.${id}`,
    label: id,
    stability: 'dynamic',
    source: 'memory',
    priority: priorities[id],
    text,
  })
}

export {
  createKnowledgePromptSegment,
  createMemoryPromptSegment,
  createRolePromptSegment,
  createRuntimePromptSegments,
  createSkillPromptSegment,
  createTextPromptSegment,
  createThinkingDepthPromptSegment,
  PromptSegmentPriority,
}
export type { BrowserIntentHint, RuntimePromptSnapshot, RuntimePromptToolCategorySummary }
