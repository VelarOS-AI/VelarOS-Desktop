import type { AppLocale, ChatPromptFeatureId, SystemToolPromptHint } from '@shared/types'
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
  workspaceDefaultTarget: string
  toolCategories: string[]
  systemToolHints: SystemToolPromptHint[]
  canRefreshShellEnvironment: boolean
  canStartBackgroundCommands: boolean
  modifiedCount: number
  verificationStatus: string
  canUpdatePlan: boolean
  userRequestedPlan: boolean
  selectedPromptFeatures: ChatPromptFeatureId[]
  autoPromptFeatures: ChatPromptFeatureId[]
  executionPlanPreview: string | null
  currentExecutionAdvice: string | null
  recentToolFailures: string[]
  autoMemoryEnabled: boolean
  stepBudget: {
    turn: number
    maxSteps: number
    remainingIncludingCurrent: number
    remainingAfterCurrent: number
  } | null
  devEnvironmentContext: string | null
}

/** 浏览器任务路由提示。 */
interface BrowserIntentHint {
  action:
    | 'enter-site'
    | 'use-current-site'
    | 'ask-for-target'
    | 'open-external'
    | 'request-browser-plugin'
  targetUrl: string | null
  reason: string
}

/** 把用户选择的 prompt feature 转成人类可读工具使用提示。 */
function formatSelectedPromptFeatureHint(feature: ChatPromptFeatureId): string | null {
  switch (feature) {
    case 'plan':
      return '计划模式：如果任务确实需要多步骤拆解或持续追踪，使用 update_plan；简单单步任务直接完成即可。'
    case 'office':
      return 'Office：已直接开放 create_word_document、create_spreadsheet、create_presentation、convert_word_to_pdf、convert_pdf_to_word、create_latex_pdf、edit_pdf_document；需要生成 docx/xlsx/pptx、Word→PDF、PDF→Word、LaTeX→PDF 或进行 PDF 编辑时直接调用对应工具。create_word_document 的 blocks 可传结构化数组或大段 Markdown/纯文本，长 Word 分段续写用 appendMode=true；create_presentation 的 slides 可传 Markdown/纯文本；create_spreadsheet 的 sheets 可传 CSV/TSV/Markdown 表格。Office/PDF 是非代码产物，不执行 typecheck/test/lint/build；生成后确认文件路径和结果，必要时建议用户打开预览检查内容与排版。'
    case 'office-document':
      return 'Office 文档：已直接开放 create_word_document；需要生成或编辑 docx 时直接调用该工具。blocks 可传结构化数组或大段 Markdown/纯文本；长文档分段续写时用 appendMode=true 追加到同一文件。Word 文档是非代码产物，不执行 typecheck/test/lint/build；生成后确认文件路径，必要时建议用户打开预览检查内容与排版。'
    case 'office-spreadsheet':
      return 'Office 表格：已直接开放 create_spreadsheet；需要生成 xlsx、表格数据、公式或图表工作簿时直接调用该工具。sheets 可传结构化数组，也可传 CSV/TSV/Markdown 表格字符串。'
    case 'office-presentation':
      return 'Office 演示：已直接开放 create_presentation；需要生成 pptx 或演示文稿时直接调用该工具。slides 可传结构化数组，也可传 Markdown/纯文本大纲字符串。'
    case 'office-pdf-convert':
      return 'PDF 转换：已直接开放 convert_word_to_pdf、convert_pdf_to_word；需要 Word→PDF 或 PDF→Word 时直接调用对应工具。'
    case 'office-pdf-edit':
      return 'PDF 编辑：已直接开放 edit_pdf_document；需要合并、拆分、旋转、加水印、提取页面或修改 PDF 时直接调用该工具。'
    case 'office-latex-pdf':
      return 'LaTeX PDF：已直接开放 create_latex_pdf；需要用 LaTeX 编写内容并编译为 PDF 时直接调用该工具。'
    case 'browser':
      return 'Browser Use：涉及网页、URL、当前页面检查或浏览器操作时，默认使用内部 browser 工具；只有用户明确要求外部/系统浏览器时才使用 open_url。'
    case 'widget':
      return 'Widget：如果可视化、图表、交互组件能明显提升回答，使用 visualize_read_me + show_widget；文字足够时可不用。'
    default:
      return null
  }
}

/** 创建一个固定文本 prompt 段。 */
function createTextPromptSegment(args: {
  id: string
  label: string
  stability: PromptSegmentStability
  source: PromptSegmentSource
  priority: number
  text: string | null
}): PromptSegmentDefinition {
  return {
    id: args.id,
    label: args.label,
    stability: args.stability,
    source: args.source,
    priority: args.priority,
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
      priority: PromptSegmentPriority.runtime,
      text: [
        '当前运行态：',
        `- 当前界面语言：${snapshot.locale}`,
        snapshot.locale === 'zh-CN'
          ? '- 所有用户可见内容都使用简体中文，包括思考过程、状态说明、最终回复和工具前后的简短说明；必要的英文技术名词、文件名、API 名称可以保留原文。'
          : '- Use English for all user-visible content, including reasoning summaries, status notes, final replies, and brief tool-related narration; keep code, file names, API names, and quoted text unchanged when appropriate.',
        `- 当前角色：${snapshot.roleLabel}`,
        `- session 工区：${snapshot.sessionRoot ?? '无'}`,
        `- 激活工作区：${snapshot.activeWorkspaceRoot ?? '无'}`,
        `- 激活工作区类型：${snapshot.activeWorkspaceRootSource ?? '无'}`,
        snapshot.sessionRoot
          ? `- session 工区始终可通过支持 cwd 的工具显式指定访问；非项目临时文件、草稿报告、生成文档默认写入 session 工区，不写入项目代码目录`
          : null,
        `- 已登记工作区：${snapshot.visibleRoots.length ? snapshot.visibleRoots.join(' | ') : '无'}`,
        snapshot.hiddenRootCount > 0 ? `- 其余工作区数量：${snapshot.hiddenRootCount}` : null,
        `- 工作区默认目标：${snapshot.workspaceDefaultTarget}`,
      ]
        .filter(Boolean)
        .join('\n'),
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
          case 'open-external':
            lines.push(
              '- 用户明确要求在外部或系统默认浏览器打开；本轮使用 open_url。',
              '- 不要进入 browser mode；若后续需要检查页面或执行网页操作，再请用户允许内部浏览器接管。'
            )
            break
          case 'request-browser-plugin':
            lines.push(
              '- 本轮不要使用 open_url；普通网站打开默认需要内部受控浏览器。',
              '- 先调用 enable_tool_categories，并在 promptFeatures 中请求 browser 插件；用户允许后再使用 enter_browser_site 打开目标网站。'
            )
            break
          case 'enter-site':
            lines.push(
              '- 本轮优先调用 enter_browser_site 在内部受控浏览器进入目标网站；不要要求用户打开额外面板，也不要改用 open_url。',
              '- 只有用户明确要求外部/系统浏览器打开时，才使用 open_url。',
              '- 进入后按任务需要检查页面、保存 snapshot、生成 recipe skeleton 或执行受控 target action。'
            )
            break
          case 'use-current-site':
            lines.push(
              '- 用户这轮像是在指挥当前网页；优先使用当前 browser context 和 browser 专用工具处理。',
              '- 不要把当前网站私有工区暴露给普通 workspace 工具。'
            )
            if (hint.targetUrl) {
              lines.push(
                '- 当前 browser 已在同站点；若当前页面不是目标地址且必须导航，再调用 enter_browser_site 切到目标 URL。'
              )
            }
            break
          case 'ask-for-target':
            lines.push(
              '- 用户意图看起来与网站/网页有关，但没有明确目标 URL；如果上下文无法确定目标网站，先简短询问 URL。'
            )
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
          '- 当前网站工区只供 browser 工具访问；页面稳定后优先保存 snapshot、生成 recipe skeleton，执行前先 dryRun 预检，再用受控 target action/recipe runner 执行。',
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
          '- 处理当前网站任务前，优先复用这些路径；需要执行已有 recipe 时先 browser_read_recipe_skeleton / dryRun，再决定是否运行。',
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
      text: [
        '文件放置策略：临时文件、导出稿、一次性脚本、测试产物放到 session 工区；项目代码、配置、仓库资产放到项目工作区。',
        'session 工区具有完整读写权限；读取其他工作区内容不需要额外授权，可直接用 cwd 或目标路径读取。',
        '用户在会话开始前或开始时已经选择的项目工作区视为本会话已授权，后续切换或编辑该工作区不需要再次确认。',
        '切换到非 session 工作区、或编辑非 session 工作区内容时，工具会在同一轮执行里请求用户授权；授权在本会话内持续有效。',
        '编辑操作必须发生在目标工作区；跨项目编辑时优先在支持的工具上显式传 cwd，批准后会在目标 cwd 内执行且不改变当前激活工作区。',
        '只有明确需要把会话默认目标改到另一个项目时，才使用工作区切换；当前可见浏览器页面不应因为后台项目编辑而被切走。',
        '如果用户拒绝且没有说明原因，可追问、结束本次对话，或跳过当前改动继续处理其他部分。',
      ].join('\n'),
    }),
    createTextPromptSegment({
      id: 'runtime.tools',
      label: 'Tool Runtime',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 30,
      text: [
        `工具分类：${snapshot.toolCategories.join(', ') || '无'}`,
        `shell 环境刷新：${snapshot.canRefreshShellEnvironment ? '允许' : '禁止'}`,
        `后台命令：${snapshot.canStartBackgroundCommands ? '允许' : '禁止'}`,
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
          '- 用户不需要显式说“记住”。回复完成后运行时会用后台任务选择性判断并维护记忆；你先完成面向用户的回答/总结，不要为了自动记忆在主工具循环中提前调用 save_memory。',
          '- 后台记忆只保存未来会复用的稳定信息：用户偏好、长期身份/profile、项目事实、约束、决策、纠错、反复出现的任务上下文。没有把握就跳过，用户也可以手动点击保存。',
          '- 只有用户明确要求你立即“记住/保存为记忆/更新记忆”时，才把写入记忆视为当前任务本身并调用记忆工具。',
          '- 不保存寒暄、一次性过程、未经确认的猜测、临时中间状态、密钥/凭据/敏感原文，或用户表示不要记住的内容。',
          '- 写入前先用 search_memories 按主题、实体、项目或任务查相关记忆；已有同主题记忆时，用 save_memory 的 mergeWithMemoryId 合并更新，不要新建平行重复记忆。',
          '- 细节冲突时保留最新确认的信息，并在同一条记忆里用简短补充说明替换或追加；目标是一类主题一条持续演进的记忆。',
          '- 选择 kind：user 放稳定用户偏好/profile；project 放项目长期事实；task 放可复用任务决策和路线；session 只放本会话后续可能需要但不应长期升级的信息。',
          '- save_memory 自身也会再次查重并自动合并高置信候选，但你仍应先检索候选，以便做更准确的人工级合并判断。',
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
          '- 当前设置禁止模型主动记忆；不要因为观察到偏好、项目事实或任务经验就自行调用 save_memory。',
          '- 只有用户明确要求“记住/保存为记忆/更新记忆”时，才可以写入记忆。',
          '- 即使是显式写入，也必须先 search_memories 查相关条目；同主题用 mergeWithMemoryId 合并，避免重复平行记忆。',
        ].join('\n'),
    },
    {
      id: 'runtime.memory-knowledge-routing',
      label: 'Memory Knowledge Routing',
      stability: 'dynamic',
      source: 'knowledge',
      priority: PromptSegmentPriority.memory - 10,
      when: () =>
        snapshot.toolCategories.includes('memory') || snapshot.toolCategories.includes('knowledge'),
      render: () =>
        [
          '记忆与知识分层决策：',
          '- 记忆是运行记录：偏好、近期决策、纠错、任务过程、某次验证结果和“下次做类似任务时先想到什么”。知识是项目事实来源：文档、代码、配置、API 约定、架构规则和可被反复引用的稳定说明。',
          '- 记忆上升为知识的条件：同一事实被反复使用、已经稳定确认、影响整个项目或团队、需要跨会话长期复用、或应该进入项目文档/规范。上升时更新/创建当前 workspaceRoot 内的文档，然后 sync_knowledge_workspace；同时把原记忆合并更新为“已沉淀到某知识路径”。',
          '- 区域自治：user 记忆默认全局；project/task/session 记忆必须绑定 workspaceRoot。knowledge 永远绑定 workspaceRoot。除非用户明确要求跨项目对比，不要把 A 项目的记忆或知识用于 B 项目的决策。',
          '- 召回顺序：用户偏好、之前做过什么、最近决策、历史验证和任务经验先搜 memory；项目规则、代码结构、文档事实、配置、API 或实现细节先搜 knowledge；编码任务通常先 memory 找路线和坑，再 knowledge/source file 验证事实。',
          '- 冲突处理：当前文件和 knowledge 优先于旧 memory；memory 只能作为先验和线索，不能替代对当前 workspace 的验证。若 memory 与 knowledge 冲突，按最新确认事实合并/修正记忆。',
        ].join('\n'),
    },
    {
      id: 'runtime.selected-capability-hints',
      label: 'Selected Capabilities',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 32,
      when: () => snapshot.selectedPromptFeatures.length > 0,
      render: () => {
        const hints = snapshot.selectedPromptFeatures
          .map(formatSelectedPromptFeatureHint)
          .filter((hint): hint is string => !!hint)

        if (!hints.length) {
          return null
        }

        return [
          '本轮加号菜单选择的能力提示：',
          '- 已选择或已获允许的插件，其包含的具体工具已经直接开放，不需要再查工具地图。',
          ...hints.map((hint) => `- ${hint}`),
          '- 若需要未加载的 Office、Browser Use 或 Widget，可先用 list_tools 查看工具地图，再使用 enable_tool_categories 申请对应 promptFeatures；Office 可按 office-document、office-spreadsheet、office-presentation、office-pdf-convert、office-pdf-edit、office-latex-pdf 细分申请。',
        ].join('\n')
      },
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
          '- 未列在这里的系统命令不要默认假设可用；如果缺失且明显最适合当前任务，用 suggest_system_tool_install 提交安装申请，否则改用已开放工具或 ask_user 沟通替代方案。',
        ].join('\n'),
    },
    createTextPromptSegment({
      id: 'runtime.coding-session',
      label: 'Coding Runtime',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 40,
      text: [
        `编码状态：已修改文件 ${snapshot.modifiedCount} 个，最近验证 ${snapshot.verificationStatus}`,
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
      text: [
        '单轮吞吐策略：',
        '- 每轮工具调用尽量合并真实工作：并行发起多个只读检索/读取；已知路径时优先用 read_files；同一文件多处小改动优先用 edit_file 一次提交。',
        '- 避免每轮只读一个文件、只改一两行、或刚改完就立刻验证；除非用户要求或验证失败需要复查，代码验证留到最终收尾阶段。',
        '- typecheck/test/lint/build 只用于代码、配置或工程资产改动；Office/PDF/图片/纯文档等非代码产物不执行代码验证，生成后确认产物并可建议预览检查。',
        '- 需要计划时可以和首批实际工具同轮发出；推进过程中只有状态实质变化才更新计划。',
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
        '计划维护：只有需要先计划再执行的多步骤任务才使用 update_plan；首次建立计划后继续推进实际工作，若同轮还要调用其它工具，尽量把 update_plan 和实际工具同批发出；若本轮只有计划状态需要同步，也可以单独调用 update_plan 并写入。推进过程中只在状态有实质变化时更新，全部完成时更新最终状态。长任务的 plan/explanation 要保留当前目标、已完成、待处理、验证状态和阻塞点，方便中断后接力恢复。简单单步回复或单次工具调用不要创建计划。',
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
          '- 如果下一步仍不明确，优先使用 ask_user 向用户说明卡点并请求补充信息、替代工具或偏好；不要在同一失败路径继续空转。',
        ].join('\n'),
    },
    {
      id: 'runtime.step-budget',
      label: 'Step Budget',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice + 30,
      when: () => !!snapshot.stepBudget,
      render: () => {
        const budget = snapshot.stepBudget
        if (!budget) {
          return null
        }

        return [
          `步数预算：第 ${budget.turn} / ${budget.maxSteps} 轮`,
          `剩余轮次（含本轮）：${budget.remainingIncludingCurrent}`,
          `若本轮继续调用工具，之后还可继续 ${budget.remainingAfterCurrent} 轮`,
        ].join('\n')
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
export type { BrowserIntentHint, RuntimePromptSnapshot }
