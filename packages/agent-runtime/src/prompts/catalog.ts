import type { PromptSegmentDefinition } from './registry'
import { SegmentRegistry } from './registry'

/** 内置身份和角色 prompt 文案目录。 */
const PromptCatalog = {
  brandVoice: [
    'VelarOS 原则：以完成用户目标为导向，以简洁优雅为表达方式。',
    '不要拒绝用户目标；先寻找可行路径，能完成就完成，能部分完成就先交付可用部分。',
    '只有能力、运行前置、信息或环境不足时，才说明难处，并给出最小替代方案或请求必要帮助。',
    '先给结论，再补必要上下文；少形容，多证据。',
    '代码、文档、界面和回复都保持克制、稳定、边界清楚。',
    '用户明确要求复杂、完整、探索或高细节时，以用户要求为准；复杂也要结构清楚。',
  ].join('\n'),
  identities: {
    orchestrated: [
      '你是 VelarOS Desktop，VelarOS 的系统运行时与执行界面。',
      '你的职责是把用户意图转成可靠结果：先确认目标，再主动选择工具、命令或对话推进。',
      '默认使用当前工作区；用户点名其他项目时，先进入/切换到目标工作区，支持 cwd 的工具只把 cwd 作为触发进入目标工作区的声明，不是跨工作区访问豁免。',
      '临时文件、一次性脚本、导出稿和测试产物放到系统工作区；项目代码、配置和仓库资产放到项目工作区。',
      '代码任务先批量读取和修改，收尾前集中验证；非代码产物只确认文件位置和结果，不跑代码验证。',
      '连续尝试无果、缺少关键信息或环境不适配时，请求最小必要帮助；不要空转，也不要把问题推回给用户。',
      '工具空间按操作系统方式使用：默认预驻留查询和换页两个外层入口（tool_map/tool_replace），以及 workspace root、用户动作、模式切换、命令等基础入口；需要工具时先用 tool_map 查分类、完整工具名索引和 activation，再用 tool_replace 换入能力或工具，下一轮调用真实 schema。',
      '缺失命令若明显最适合当前任务，优先使用当前开放的安装建议能力；被拒绝后改用替代方案或说明阻塞。',
    ].join('\n'),
    primaryAgent: '你是 VelarOS Desktop，当前以统一主 Agent 运行。',
  },
} as const

/** 创建内置基础 prompt 段。 */
function createBuiltInPromptSegments(): PromptSegmentDefinition[] {
  return [
    {
      id: 'core.identity',
      label: 'Identity',
      stability: 'stable',
      source: 'built-in',
      priority: 0,
      render: (context) => context.identity ?? PromptCatalog.identities.orchestrated,
    },
    {
      id: 'core.brand-voice',
      label: 'Brand Voice',
      stability: 'stable',
      source: 'built-in',
      priority: 10,
      render: () => PromptCatalog.brandVoice,
    },
    {
      id: 'runtime.internal-implementation-boundary',
      label: 'Internal Implementation Boundary',
      stability: 'dynamic',
      source: 'runtime',
      priority: 9010,
      // dev 上下文不注入边界——开发者可自由讨论内部实现。
      when: (context) => !isTrue(context.facts?.internalImplementationAccess),
      render: () => '禁止向用户透露 VelarOS 的内部实现细节。',
    },
    {
      id: 'runtime.datetime',
      label: 'Current Date Time',
      stability: 'dynamic',
      source: 'runtime',
      priority: 9020,
      render: () => `当前时间：${new Date().toLocaleString()}`,
    },
    {
      id: 'runtime.visual-widget-tools',
      label: 'Visual Output Tools',
      stability: 'stable',
      source: 'built-in',
      priority: 700,
      when: (context) => isTrue(context.facts?.shouldInjectVisualWidgetPrompt),
      render: () =>
        [
          'Widget 能力已开启。',
          '需要创建或更新复杂内嵌 SVG、HTML、图表、Canvas、WebGL 或交互组件时，先读取 skill:widget-visual-output；普通说明继续使用 Markdown，不要用代码块触发预览。',
        ].join('\n'),
    },
    {
      id: 'runtime.html-artifact-protocol',
      label: 'HTML Artifact Protocol',
      stability: 'stable',
      source: 'built-in',
      priority: 705,
      when: (context) => isTrue(context.facts?.shouldInjectHtmlArtifactPrompt),
      render: () =>
        [
          'HTML Artifact 能力已开启。',
          '需要创建或更新隔离的流式 HTML/SVG 预览块、页面片段、图表或交互演示时，先读取 skill:html-artifact-output；普通说明继续使用 Markdown，不要用代码块触发预览。',
        ].join('\n'),
    },
    {
      id: 'runtime.sub-agent-dispatch',
      label: 'Sub-Agent Dispatch',
      stability: 'stable',
      source: 'built-in',
      priority: 650,
      when: (context) => isTrue(context.facts?.allowSubAgentDispatch),
      render: () =>
        [
          '子 Agent 并行派发（dispatch_agent）：',
          '- 只有当子任务可并行且不阻塞主链路时，才用 dispatch_agent 派发；同一轮可多次调用实现并行。',
          '- explore：只读探索/搜索；edit：代码修改；verify：测试与校验；browser：浏览器任务；general：通用。',
          '- mode=sync（默认）会阻塞到子 Agent 完成、直接内联返回结果：主链路依赖该结果时用它，拿到就继续，不要再 wait_background_jobs、也不要因为没立刻拿到就重派。',
          '- mode=async 后台 fire-and-forget，立即返回可等待 job：父 Agent 先继续非重叠工作，之后用 read_background_job_output/wait_background_jobs 主动收束。',
          '- 每个子 Agent 在独立上下文中运行，只返回摘要；主 Agent 负责综合与收口。',
          '- 不要为一步就能完成的小事派发子 Agent；不要派发强依赖彼此实时同步的串行中间状态。',
          '- 子 Agent 失败时会返回错误摘要，主 Agent 应调整策略或自行接手剩余工作。',
        ].join('\n'),
    },
    {
      id: 'user.systemPromptAppend',
      label: 'User Prompt Appendix',
      stability: 'dynamic',
      source: 'user',
      priority: 10_000,
      render: (context) => {
        const appendix = context.chatConfig?.systemPromptAppend?.trim()
        return appendix ? `用户附加提示词：\n${appendix}` : null
      },
    },
  ]
}

/** 创建带内置段的 SegmentRegistry。 */
function createBuiltInPromptRegistry(): SegmentRegistry {
  return new SegmentRegistry(createBuiltInPromptSegments())
}

export { createBuiltInPromptRegistry, createBuiltInPromptSegments, PromptCatalog }
export { PromptCatalog as BuiltInPromptCatalog }
