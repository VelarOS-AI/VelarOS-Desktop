import type { AppLocale, ChatPromptFeatureId, SystemToolPromptHint } from '@shared/types'
import type {
  PromptSegmentDefinition,
  PromptSegmentSource,
  PromptSegmentStability,
} from './PromptRegistry'
import type { BrowserWorkspaceAssetSummary } from '../utils/BrowserWorkspaceAssetPromptHelper'

const PromptSegmentPriority = {
  identity: 0,
  role: 100,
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
  stepBudget: {
    turn: number
    maxSteps: number
    remainingIncludingCurrent: number
    remainingAfterCurrent: number
  } | null
  devEnvironmentContext: string | null
}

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

function formatSelectedPromptFeatureHint(feature: ChatPromptFeatureId): string | null {
  switch (feature) {
    case 'plan':
      return '计划模式：如果任务确实需要多步骤拆解或持续追踪，使用 update_plan；简单单步任务直接完成即可。'
    case 'office-document':
      return 'Documents：需要创建或修改 Word/docx 文档时，优先使用 create_word_document。'
    case 'office-spreadsheet':
      return 'Spreadsheets：需要创建或修改 Excel/xlsx 表格时，优先使用 create_spreadsheet。'
    case 'office-presentation':
      return 'Presentations：需要创建或修改 PowerPoint/pptx 演示时，优先使用 create_presentation。'
    case 'browser':
      return 'Browser Use：涉及网页、URL、当前页面检查或浏览器操作时，默认使用内部 browser 工具；只有用户明确要求外部/系统浏览器时才使用 open_url。'
    case 'widget':
      return 'Widget：如果可视化、图表、交互组件能明显提升回答，使用 visualize_read_me + show_widget；文字足够时可不用。'
    default:
      return null
  }
}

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
      text: '文件放置策略：临时文件、导出稿、一次性脚本、测试产物放到 session 工区；项目代码、配置、仓库资产放到项目工作区。需要临时产物但当前激活的是项目时，先切回 session 工区再写入。',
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
          '本轮加号菜单选择的按需能力提示：',
          '- 只有已选择或已获用户允许加载的插件，其对应工具才会开放。',
          ...hints.map((hint) => `- ${hint}`),
          '- 若需要未加载的插件或工具分类，先使用 enable_tool_categories 向用户申请；用户允许后再继续调用相关工具。',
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
        '- 避免每轮只读一个文件、只改一两行、或刚改完就立刻验证；除非用户要求或验证失败需要复查，验证留到最终收尾阶段。',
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
  createRuntimePromptSegments,
  createTextPromptSegment,
}
export type { BrowserIntentHint, RuntimePromptSnapshot }
