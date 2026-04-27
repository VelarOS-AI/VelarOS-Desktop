import type { AppLocale } from '@shared/types'
import type {
  PromptSegmentDefinition,
  PromptSegmentSource,
  PromptSegmentStability,
} from './PromptRegistry'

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
  sessionRoot: string | null
  activeWorkspaceRoot: string | null
  activeWorkspaceRootSource: string | null
  visibleRoots: string[]
  hiddenRootCount: number
  workspaceDefaultTarget: string
  isSingleModeBrowserMixed: boolean
  toolCategories: string[]
  canRefreshShellEnvironment: boolean
  canStartBackgroundCommands: boolean
  modifiedCount: number
  verificationStatus: string
  canUpdatePlan: boolean
  executionPlanPreview: string | null
  currentExecutionAdvice: string | null
  stepBudget: {
    turn: number
    maxSteps: number
    remainingIncludingCurrent: number
    remainingAfterCurrent: number
  } | null
  devEnvironmentContext: string | null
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
        `- 已登记工作区：${snapshot.visibleRoots.length ? snapshot.visibleRoots.join(' | ') : '无'}`,
        snapshot.hiddenRootCount > 0 ? `- 其余工作区数量：${snapshot.hiddenRootCount}` : null,
        `- 工作区默认目标：${snapshot.workspaceDefaultTarget}`,
      ]
        .filter(Boolean)
        .join('\n'),
    }),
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
          snapshot.isSingleModeBrowserMixed
            ? '- 直连代理混合模式：普通 workspace 工具仍面向 session/项目工作区；browser 工具面向当前网站页面和网站私有工区。'
            : null,
        ]
          .filter(Boolean)
          .join('\n'),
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
    createTextPromptSegment({
      id: 'runtime.coding-session',
      label: 'Coding Runtime',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 40,
      text: `编码状态：已修改文件 ${snapshot.modifiedCount} 个，最近验证 ${snapshot.verificationStatus}`,
    }),
    {
      id: 'runtime.plan-maintenance',
      label: 'Plan Maintenance',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice,
      when: () => snapshot.canUpdatePlan,
      render: () =>
        '计划维护：只有需要先计划再执行的多步骤任务才使用 update_plan；在调用其它工具前先建立可见计划，推进过程中持续更新步骤状态。简单单步回复或单次工具调用不要创建计划。',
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
export type { RuntimePromptSnapshot }
