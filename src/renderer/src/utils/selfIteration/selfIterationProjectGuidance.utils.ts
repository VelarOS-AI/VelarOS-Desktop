export const SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND = 'bun run scripts:run check:architecture'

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
    zhTitle: '自我迭代专题',
    enTitle: 'Self-iteration domain',
    paths: ['docs/self-iteration-workbench.md', 'docs/modules/domain-self-iteration.md'],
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

export function buildSelfIterationProjectGuidancePrompt(locale: string): string {
  const routeList = formatGuidanceRoutes(locale)

  if (locale === 'en-US') {
    return [
      '[Project docs and rules]',
      'Start every self-iteration loop by recovering context through this route. Inspect the relevant sections before changing code:',
      routeList,
      'Isolation: one dev session maps to one self-iteration run and one isolated worktree branch. Keep edits and verification in the target worktree until promotion; promotion commits the target branch and fast-forwards it back to the stable source root.',
      'Target verification: collect screenshot, DOM, console, and runtime-error evidence from the runtime target. External AI directives are shown in Supervisor Lane; do not use host-to-target chat verification.',
      'Restart handoff: when main, preload, shared, startup config, or cold-start behavior changes, state the restart requirement in the task report; the external supervisor or developer handles promotion and restart.',
      'Self-maintenance: if behavior, architecture, prompts, verification policy, or long-lived constraints change, update the matching docs in the same loop.',
      `Verification: close the loop with \`${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND}\`; add narrower or broader checks only when the change calls for them.`,
    ].join('\n')
  }

  return [
    '[项目文档与规范]',
    '每次自我迭代先按这条路线恢复上下文，避免依赖过期记忆。改代码前阅读或复核相关章节：',
    routeList,
    '隔离：一个 dev session 对应一轮自我迭代账本和一个隔离 worktree 分支；修改和验证留在分身 worktree，收尾 promotion 时先提交分支，再快进合回稳定源工作区。',
    '运行验证：通过运行目标采集截图、DOM、console 和 runtime error 证据；外部 AI 指令显示在 Supervisor Lane，不再使用主机到分身的聊天验证。',
    '重启交接：改动涉及 main、preload、shared、启动配置或冷启动行为时，在任务报告中明确说明重启需求；promotion 和重启由外部监督者或开发者处理。',
    '自维护：改动影响行为、架构、提示词、验证策略或长期约束时，同步对应文档。',
    `验证：收尾前运行 \`${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND}\`；改动需要时再补充更窄或更广的验证。`,
  ].join('\n')
}
