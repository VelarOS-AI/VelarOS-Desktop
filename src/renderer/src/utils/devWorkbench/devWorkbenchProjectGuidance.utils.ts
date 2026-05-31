export const DEV_WORKBENCH_ARCHITECTURE_CHECK_COMMAND = 'bun run scripts:run check:architecture'

const PROJECT_GUIDANCE_ROUTES = [
  {
    zhTitle: '入口和接管协议',
    enTitle: 'Entry and handoff protocol',
    paths: [
      'README.md',
      'docs/readme.md',
      'docs/rules.md',
      'docs/harness/readme.md',
      'docs/harness/ai-change-protocol.md',
    ],
  },
  {
    zhTitle: '架构地图和模块索引',
    enTitle: 'Architecture map and module index',
    paths: ['docs/architecture-map.md', 'docs/modules/readme.md', 'docs/modules/testing.md'],
  },
  {
    zhTitle: '当前前端工作面',
    enTitle: 'Current renderer work surface',
    paths: ['docs/renderer-rules.md', 'docs/modules/renderer.md', 'docs/modules/workbench.md'],
  },
  {
    zhTitle: '工具和系统能力',
    enTitle: 'Tools and system capabilities',
    paths: ['docs/modules/tools.md', 'docs/modules/domain-system.md'],
  },
  {
    zhTitle: '并行重构路线',
    enTitle: 'Parallel refactor route',
    paths: [
      'docs/refactor/refactor-thread-contract.md',
      'docs/refactor/backend-refactor-plan.md',
      'docs/refactor/frontend-refactor-plan.md',
    ],
  },
  {
    zhTitle: '文档同步',
    enTitle: 'Documentation sync',
    paths: ['docs/harness/documentation-sync.md'],
  },
]

function formatGuidanceRoutes(locale: string): string {
  return PROJECT_GUIDANCE_ROUTES.map((route) => {
    const title = locale === 'en-US' ? route.enTitle : route.zhTitle
    const paths = route.paths.map((path) => `  - ${path}`).join('\n')

    return `- ${title}\n${paths}`
  }).join('\n')
}

export function buildDevWorkbenchProjectGuidancePrompt(locale: string): string {
  const routeList = formatGuidanceRoutes(locale)

  return locale === 'en-US'
    ? [
        '[Project docs and rules]',
        'Start every dev-workbench loop by recovering context through this route. Inspect the relevant sections before changing code:',
        routeList,
        'Workspace: one dev session maps to one dev-workbench run and one session worktree branch when the current project needs it.',
        'Validation: collect screenshot, DOM, console, and runtime-error evidence through the current project validation entrypoints. External agents collaborate through the velaros agent / quality CLI and .velaros/ artifacts.',
        'Restart handoff: when main, preload, shared, startup config, or cold-start behavior changes, state the restart requirement in the task report.',
        'Self-maintenance: if behavior, architecture, prompts, verification policy, or long-lived constraints change, update the matching docs in the same loop.',
        `Verification: close the loop with \`${DEV_WORKBENCH_ARCHITECTURE_CHECK_COMMAND}\`; add narrower or broader checks only when the change calls for them.`,
      ].join('\n')
    : [
        '[项目文档与规范]',
        '每次开发工作台闭环先按这条路线恢复上下文，避免依赖过期记忆。改代码前阅读或复核相关章节：',
        routeList,
        '工作区：一个 dev session 对应一轮开发工作台运行账本；当前项目需要时复用会话 worktree 分支。',
        '运行验证：通过当前项目验证入口采集截图、DOM、console 和 runtime error 证据；外部 Agent 通过 velaros agent / quality CLI 与 .velaros/ 制品协作。',
        '重启交接：改动涉及 main、preload、shared、启动配置或冷启动行为时，在任务报告中明确说明重启需求。',
        '自维护：改动影响行为、架构、提示词、验证策略或长期约束时，同步对应文档。',
        `验证：收尾前运行 \`${DEV_WORKBENCH_ARCHITECTURE_CHECK_COMMAND}\`；改动需要时再补充更窄或更广的验证。`,
      ].join('\n')
}
