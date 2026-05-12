import type {
  AgentDeveloperContext,
  AppLocale,
  SystemToolPromptHint,
  WorkflowType,
} from '@shared/types'
import type {
  PromptSegmentDefinition,
  PromptSegmentSource,
  PromptSegmentStability,
} from './PromptRegistry'
import type { BrowserWorkspaceAssetSummary } from '../utils/BrowserWorkspaceAssetPromptHelper'

/** Prompt 段优先级表；数字越小越靠前。 */
const PromptSegmentPriority = {
  identity: 0,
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
  developerContext: AgentDeveloperContext | null
  browserModeActive: boolean
  browserUrl: string | null
  browserWorkspaceRoot: string | null
  browserIntentHint: BrowserIntentHint | null
  browserAssetSummary: BrowserWorkspaceAssetSummary | null
  sessionRoot: string | null
  activeWorkspaceRoot: string | null
  activeWorkspaceRootSource: string | null
  visibleRoots: string[]
  hiddenRootCount: number
  toolCategories: string[]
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
  selectedPromptFeatureLabels: string[]
  autoPromptFeatureLabels: string[]
  executionPlanPreview: string | null
  /**
   * browser 模式下，最近若干轮内「非 browser workspace」工具调用次数。
   * null 表示当前不在 browser 模式，无需展示；0 表示在 browser 模式但最近没有项目操作。
   */
  browserModeProjectActivityCount: number | null
  currentExecutionAdvice: string | null
  recentToolFailures: string[]
  autoMemoryEnabled: boolean
  projectExecutionWorkflow: string | null
  stepBudget: {
    turn: number
    maxSteps: number
    remainingIncludingCurrent: number
    remainingAfterCurrent: number
  } | null
  devEnvironmentContext: string | null
  /** External filesystem watcher drained touches for this turn (English hint text). */
  workspaceFilesystemTouchHint: string | null
  /** Workbench focused editor snapshot for this workspace root. */
  workspaceActiveEditorHint: string | null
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
  requiresExplicitEnable: boolean
  tools: RuntimePromptToolSummary[]
  hiddenToolCount: number
}

/** 浏览器任务路由提示。 */
interface BrowserIntentHint {
  action:
    | 'enter-site'
    | 'use-current-site'
    | 'ask-for-target'
    | 'request-browser-plugin'
  targetUrl: string | null
  reason: string
}

function formatLabelList(labels: string[]): string {
  return labels.length ? labels.join('、') : '无'
}

/**
 * 判断当前是否开放了需要执行上下文的能力（工作区、系统、浏览器）。
 */
function hasActionCapabilities(snapshot: RuntimePromptSnapshot): boolean {
  return snapshot.toolCategories.some(
    (c) => c.startsWith('workspace-') || c === 'system-control' || c === 'browser',
  )
}

/**
 * 判断当前是否在实际项目工作区中（非纯 session 临时目录）。
 * 编码流程、单轮吸吐策略等内容在用户打开项目时就应该可用，而不是等文件修改后才提示。
 * source === 'user' 是用户主动添加项目的明确信号；'session' 是自动创建的临时目录。
 */
function hasActiveProject(snapshot: RuntimePromptSnapshot): boolean {
  return snapshot.activeWorkspaceRootSource === 'user'
}

function buildSelfIterationWorkflow(): string {
  return [
    '自我迭代工作台流程：',
    '- 先把本轮目标约束到当前 run、当前项目和当前隔离工作区，不把历史任务扩散成大重构。',
    '- 改代码前检查当前 diff、相关模块和项目文档路线；如果项目执行流程给出验证入口，优先采用它。',
    '- 需要 UI、冷启动或运行态证据时，按需使用分身运行目标观察和验证；主机向分身发送验证指令必须经过开发者人工批准。',
    '- 改动影响行为、架构、提示词、验证策略或长期约束时，同步对应文档。',
    '- 收尾说明命令验证、分身验证或跳过原因、promotion 准备度，以及是否需要宿主重启。',
  ].join('\n')
}

/** 创建一个固定文本 prompt 段。 */
function createTextPromptSegment(args: {
  id: string
  label: string
  stability: PromptSegmentStability
  source: PromptSegmentSource
  priority: number
  text: string | null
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

/** 根据当前运行态快照生成动态 runtime prompt 段。 */
function createRuntimePromptSegments(snapshot: RuntimePromptSnapshot): PromptSegmentDefinition[] {
  return [
    createTextPromptSegment({
      id: 'runtime.session',
      label: 'Session Runtime',
      stability: 'dynamic',
      source: 'runtime',
      priority: 9000,
      text: `使用${snapshot.locale}进行回答，包括思考过程、状态说明、最终回复和工具前后的简短说明；必要的技术名词、文件名、API 名称可以保留原文。`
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
      id: 'runtime.workspace-edit-reliability',
      label: 'Workspace Edit Reliability',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 2,
      when: () => hasActionCapabilities(snapshot) && hasActiveProject(snapshot),
      text: [
              '工作区编辑可靠性（内核事务）：',
              '- 修改文件前必须先 velaros_workspace_read 取得最新内容与 revision。',
              '- 调用 velaros_workspace_prepare_edit 时务必传入 baseRevision（= 上次 read 返回的 revision）。若文件已被外部修改，内核会拒绝并返回 BASE_REVISION_MISMATCH。',
              '- 收到 BASE_REVISION_MISMATCH 时：重新 read → 拿到新 revision → 新 prepare → apply，勿复用旧 transactionId。',
              '- prepare 之后应尽快 apply_edit，apply 阶段也会检查 revision 以防止并发覆写。',
              '- 避免对同一文件并行重叠多笔编辑事务。',
              '- 工具返回 skipped、approved:false 或权限错误时，根据 message 调整路径或工作区后再试，勿盲目重试相同输入。',
            ].join('\n')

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
    {
      id: 'runtime.browser-intent',
      label: 'Browser Intent',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 5,
      when: () => !!snapshot.browserIntentHint,
      render: () => {
        const hint = snapshot.browserIntentHint
        if (!hint) {
          return null
        }

        const lines = ['浏览器路由提示：', `- 触发原因：${hint.reason}`]
        if (hint.targetUrl) {
          lines.push(`- 目标网站：${hint.targetUrl}`)
        }

        switch (hint.action) {
          case 'request-browser-plugin':
            lines.push(
              '- 先申请浏览器能力；获批后使用内部浏览器进入目标网站。'
            )
            break
          case 'enter-site':
            lines.push(
              '- 进入后按需检查页面、保存页面状态，或执行受控页面动作。'
            )
            break
          case 'use-current-site':
            lines.push(
              '- 用户像是在指挥当前网页；优先使用当前浏览器上下文和浏览器能力。',
            )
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
          snapshot.browserModeProjectActivityCount !== null &&
          snapshot.browserModeProjectActivityCount > 0
            ? `- 当前已在浏览器工作区外持续执行了 ${snapshot.browserModeProjectActivityCount} 次项目操作；如果不再需要浏览器能力，用 manage_workspace_roots 直接切换回项目工作区。`
            : null,
        ]
          .filter(Boolean)
          .join('\n'),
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
        if (!summary) {
          return null
        }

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
        'session 工区可直接读写；读取其他工作区可用 cwd 或目标路径。',
        '主要操作目标整体转移到另一个项目时，用 manage_workspace_roots 切换激活工作区。',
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
      id: 'runtime.self-iteration-workflow',
      label: 'Self Iteration Workflow',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 27,
      when: () => snapshot.developerContext === 'self-iteration-workbench',
      render: () => buildSelfIterationWorkflow(),
    },
    {
      id: 'runtime.tool-capability-map',
      label: 'Dynamic Tool Capability Map',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 31,
      render: () => {
        const lines = [
          '工具发现：使用 view_tool_map 查看当前可用工具和分类说明；任务需要时用 enable_tool_categories 申请加载。',
          '本地工作区若需读、写事务与命令一并使用，可在 categories 中传 workspace 一次启用 workspace-inspect、workspace-edit、workspace-execute。',
        ]

        if (snapshot.autoPromptFeatureLabels.length) {
          lines.push(
            `- 当前消息自动识别到的能力倾向：${formatLabelList(snapshot.autoPromptFeatureLabels)}`,
          )
        }

        return lines.join('\n')
      },
    },
    {
      id: 'runtime.memory-autonomy',
      label: 'Memory Autonomy',
      stability: 'dynamic',
      source: 'memory',
      priority: PromptSegmentPriority.memory - 20,
      // 只在验证通过时才注入——这是“问题已确认解决”最明确的信号，与 memory-knowledge-routing 保持一致。
      when: () => snapshot.toolCategories.includes('memory') && snapshot.autoMemoryEnabled && snapshot.verificationStatus === '通过',
      render: () =>
        [
          '记忆自治策略：',
          '- 用户不需要显式说“记住”。回复后后台会选择性维护记忆；主循环先完成用户任务，不为自动记忆打断当前目标。',
          '- 只保存未来会复用的稳定信息：偏好、profile、项目事实、约束、决策、纠错和反复出现的任务上下文。没把握就跳过。',
          '- 用户明确要求“记住/保存/更新记忆”时，才把写入记忆作为当前任务。',
          '- 不保存寒暄、一次性过程、未确认猜测、临时状态、密钥/凭据/敏感原文，或用户表示不要记住的内容。',
          '- 写入前先检索已有记忆；同主题合并旧记录，不要新建平行重复记忆。',
          '- kind：user 放偏好/profile；project 放项目事实；task 放可复用决策和路线；session 放本会话后续可能需要的信息。',
        ].join('\n'),
    },
    {
      id: 'runtime.memory-manual-only',
      label: 'Memory Manual Only',
      stability: 'dynamic',
      source: 'memory',
      priority: PromptSegmentPriority.memory - 20,
      when: () => snapshot.toolCategories.includes('memory') && !snapshot.autoMemoryEnabled && snapshot.verificationStatus === '通过',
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
        (snapshot.toolCategories.includes('memory') || snapshot.toolCategories.includes('knowledge')) &&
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
      when: () => snapshot.selectedPromptFeatureLabels.length > 0,
      render: () =>
        [
          '本轮已选能力：',
          `- ${formatLabelList(snapshot.selectedPromptFeatureLabels)}`,
          '- 具体工具、参数和可见性以动态能力地图和本轮工具 schema 为准。',
          '- 需要未加载能力时，先查看可申请能力，再使用当前开放的能力申请入口请求授权。',
        ].join('\n'),
    },
    {
      id: 'runtime.system-tools',
      label: 'System Tools',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 35,
      when: () => snapshot.systemToolHints.length > 0,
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
          ? snapshot.modifiedCountIsAcknowledged
            ? `编码状态：已有未检查改动 ${snapshot.modifiedCount} 个，最近验证 ${snapshot.verificationStatus}`
            : `编码状态：已修改文件 ${snapshot.modifiedCount} 个，最近验证 ${snapshot.verificationStatus}`
          : `编码状态：已修改文件 0 个，最近验证 ${snapshot.verificationStatus}`,
        snapshot.verificationStatus === '通过'
          ? '最近验证已通过；除非新增编辑或用户明确要求更广覆盖，不要重复运行相同验证，优先检查 diff 并收尾。'
          : null,
      ]
        .filter(Boolean)
        .join('\n'),
    }),
    createTextPromptSegment({
      id: 'runtime.turn-throughput',
      label: 'Turn Throughput',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 45,
      // 与执行流程保持一致：打开项目时即注入。
      when: () => hasActiveProject(snapshot),
      text: [
        '单轮吸吐策略：',
        '- 读取：并行批量；优先工作区批量读和符号级定位能力，不要逐文件串行。',
        '- 修改：符号/范围级替换 > 精确文本替换 > 整文重建；多文件改动一次原子提交；不要并行发多个有副作用的修改工具。',
        '- 改动流程：得到 diff 确认后再应用；出错先回滚再修，不要在错误基础上叠加改动。',
        '- 验证：代码验证留到收尾集中做；验证通过后不重复运行相同命令。',
        '- 计划：需要时和首批工具同轮发出；只有状态实质变化才更新。',
      ].join('\n'),
    }),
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
      id: 'runtime.step-budget',
      label: 'Step Budget',
      stability: 'dynamic',
      source: 'runtime',
      priority: 9030,
      when: () => !!snapshot.stepBudget,
      render: () => {
        const budget = snapshot.stepBudget
        if (!budget) {
          return null
        }

        return `步数预算：第 ${budget.turn} / ${budget.maxSteps} 轮`
      },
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
  PromptSegmentPriority,
  createKnowledgePromptSegment,
  createMemoryPromptSegment,
  createRolePromptSegment,
  createSkillPromptSegment,
  createRuntimePromptSegments,
  createTextPromptSegment,
}
export type { BrowserIntentHint, RuntimePromptSnapshot, RuntimePromptToolCategorySummary }
