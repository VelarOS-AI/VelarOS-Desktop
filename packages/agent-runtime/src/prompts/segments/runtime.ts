import { isEmpty, isPresent } from '@velaros/core'
import { hasAnyAppRuntimeFact, readAppRuntimeFacts } from '@velaros/core/constants/appRuntimeFacts'
import { getSpaceDescriptor } from '@velaros/core/spaces/spaceDescriptors'

import { DynamicHandlesMarker, PinnedEvidenceMarker } from '../../agent/history/contextOSMessage'
import type { PromptSegmentDefinition } from '../registry'

import { createBrowserRuntimePromptSegments } from './browser'
import {
  createKnowledgePromptSegment,
  createMemoryPromptSegment,
  createMemoryRuntimePromptSegments,
} from './memory'
import { createResponseStylePromptSegment } from './response-style'
import {
  type BrowserIntentHint,
  createSelectedSkillPromptSegment,
  createSkillPromptSegment,
  createTextPromptSegment,
  createThinkingDepthPromptSegment,
  formatLabelList,
  hasAnyRuntimeTool,
  hasAnyRuntimeToolAvailable,
  hasPromptFeatureLabel,
  hasRuntimeTool,
  hasRuntimeToolCategory,
  PromptSegmentPriority,
  type RuntimePromptSnapshot,
  type RuntimePromptToolCategorySummary,
} from './shared'
import { createTaskRuntimePromptSegments } from './task'
import { createWorkspaceRuntimePromptSegments, hasActiveProject } from './workspace'

function buildRuntimeToolCapabilityMap(snapshot: RuntimePromptSnapshot): string {
  const lines = [
    'Agent 工具执行链路：字段/枚举/约束以本轮工具 schema 和工具返回为准；只使用当前真实暴露的工具，不要猜工具名。',
    '通用工具协议：所有工具调用先按 schema/description 确认输入、能力前置、风险审批、预算和返回含义；复杂工具必须采用 discover/search/list -> stat/inspect/read(bounded) -> resolve/plan -> evidence/execute -> verify；简单无状态工具可直接调用，但仍要检查结果。',
    '预算与追溯：禁止让工具一次吞掉完整文件、全量结果或无界命令输出；优先使用 limit/range/max*/cursor。返回 truncated、has_more、next_cursor、低置信或证据冲突时，必须迭代补查；回答、编辑和结论要保留 source/path/page/chunk/revision/citation 等可追溯证据。',
    '复杂工具：跨文件、网页、文档、表格、幻灯片、命令执行、记忆、知识库、网页搜索、外部信息或写操作都算复杂；必须遵循本协议和工具 description 中的强制流程。',
  ]

  if (hasRuntimeTool(snapshot, 'tool_map')) {
    lines.push(
      'ContextOS 工具空间：缺能力先用 tool_map 查询分类、完整工具名索引、toolOsState 和 activation；需要一类能力或连续使用某个 loadable 工具时用 tool_replace 换入，下一轮再调用真实 schema。判断下一步优先看 toolOsState：resident 可直接调用，loadable 走换页，needs_setup 先处理 activation.dependencies，unavailable 改查替代工具。'
    )
  }

  if (
    // 空间可组装（宪章 §2）：无绑定的系统空间，读 descriptor.binding。
    getSpaceDescriptor(snapshot.activeWorkspaceSpace).binding === 'none' &&
    (hasRuntimeTool(snapshot, 'bash') || hasRuntimeToolCategory(snapshot, 'system-control'))
  ) {
    lines.push(
      '系统工具：未传 cwd 时在系统工作区或 host sandbox 根目录运行。设置 cwd、timeout、maxOutputChars 等预算；长输出先摘要或分页，退出码、stderr 和验证目标要写入证据，再决定重试或修复。'
    )
  }

  if (hasRuntimeToolCategory(snapshot, 'browser')) {
    lines.push(
      '浏览器工具：先进入或确认站点会话，再用页面状态、DOM 或截图做 bounded inspect；一次只执行必要动作，动作后重新观察；页面结论保留 URL、selector、text 或 screenshot 等来源，不凭旧截图继续操作。'
    )
  }

  if (hasRuntimeToolCategory(snapshot, 'office') || hasPromptFeatureLabel(snapshot, 'Office')) {
    lines.push(
      'Office 工具：文档、表格和幻灯片先 inspect 文件结构、页、表、幻灯片范围和关键 metadata；只读取或修改目标范围；编辑后必须 render、preview 或 validate，保留文件路径、页码、sheet 或 slide 等 citation。'
    )
  }

  if (
    hasRuntimeToolCategory(snapshot, 'memory') ||
    hasRuntimeToolCategory(snapshot, 'knowledge') ||
    hasRuntimeToolCategory(snapshot, 'web')
  ) {
    lines.push(
      'Memory / Knowledge / Web：先 search 或 list 高召回候选，再 bounded read 或 retrieve 高信号条目；合并和回答必须保留来源、时间、scope、URL 或 citation；不足时改写 query，不要猜。'
    )
  }

  if (hasAnyRuntimeTool(snapshot, ['recall_context'])) {
    lines.push(
      `动态上下文：先看 ${PinnedEvidenceMarker}/${DynamicHandlesMarker}；必要时调用 recall_context 统一搜索或按 ref 取回证据。`
    )
  }

  if (hasAnyRuntimeTool(snapshot, ['distill_context'])) {
    lines.push(
      '上下文蒸馏：一批读取、搜索或命令结果完成使命后，调用 distill_context 记录带 file:line 的关键事实和一句话进度便签；它会把已消化的旧工具结果折叠成 recall 句柄。长任务的阶段转折点是最佳时机；后续凭蒸馏便签恢复现场，不重读已经消化的文件。'
    )
  }

  return lines.join('\n')
}

/** 自定义子智能体注入上限：防止大量安装反向撑爆提示词。 */
const MaxCustomSubAgentPromptEntries = 12

/**
 * 渲染已安装自定义子智能体的描述行。
 * description 是唯一判据——只在任务明确匹配时派发，避免"装了就想用"的滥用倾向。
 */
function renderCustomSubAgentLines(snapshot: RuntimePromptSnapshot): string[] {
  const agents = snapshot.customSubAgents
  if (!agents || isEmpty(agents)) return []
  const entries = agents
    .slice(0, MaxCustomSubAgentPromptEntries)
    .map((agent) => `${agent.id}（base: ${agent.base}）：${agent.description}`)
  const omitted = agents.length - entries.length
  return [
    `- 自定义子 Agent（subagent_type 直接填 id；仅当任务明确匹配其描述时才用，否则用内置类型或自己做）：${entries.join('；')}${omitted > 0 ? `；另有 ${omitted} 个未列出` : ''}。`,
  ]
}

/** 根据当前运行态快照生成动态 runtime prompt 段。 */
/**
 * App 自述事实段：告诉运行在 VelarOS 内的 agent"自己是谁、跑在哪、怎么被外部驱动"。
 * 事实由 main 在启动时写入 core 单例；未配置（如 CLI kernel）时整段跳过。stable 缓存友好。
 */
function createAppSelfKnowledgePromptSegment(
  snapshot: RuntimePromptSnapshot
): PromptSegmentDefinition {
  const facts = readAppRuntimeFacts()
  const zh = snapshot.locale === 'zh-CN'
  const lines: string[] = []
  const push = (label: string, value: Nullable<string>): void => {
    if (isPresent(value) && value.trim()) lines.push(`- ${label}：${value}`)
  }

  if (zh) {
    lines.push('你运行在 VelarOS 桌面应用内部。关于宿主环境的既定事实（无需自己探测）：')
    push('应用', facts.appVersion ? `VelarOS ${facts.appVersion}` : 'VelarOS')
    push('平台', facts.platform)
    push('用户数据根目录', facts.userDataRoot)
    push('本地 hooks 服务', facts.velarHookHttpUrl)
    push('hooks 端点文件', facts.velarHookEndpointFilePath)
    lines.push(
      '被问到应用自身端口/存储位置/版本这类问题时，直接引用以上事实，不要用 ps/bash/翻源码去反推。'
    )
  } else {
    lines.push(
      'You run inside the VelarOS desktop app. Established facts about the host (no probing needed):'
    )
    push('App', facts.appVersion ? `VelarOS ${facts.appVersion}` : 'VelarOS')
    push('Platform', facts.platform)
    push('User data root', facts.userDataRoot)
    push('Local hooks server', facts.velarHookHttpUrl)
    push('Hooks endpoint file', facts.velarHookEndpointFilePath)
    lines.push(
      'When asked about the app’s own port/storage/version, cite these facts directly instead of probing with ps/bash/source.'
    )
  }

  return createTextPromptSegment({
    id: 'runtime.app-self-knowledge',
    label: 'App Self Knowledge',
    stability: 'stable',
    source: 'runtime',
    priority: PromptSegmentPriority.runtime + 5,
    when: () => hasAnyAppRuntimeFact(),
    text: lines.join('\n'),
  })
}

function createRuntimePromptSegments(snapshot: RuntimePromptSnapshot): PromptSegmentDefinition[] {
  const responseLanguage = snapshot.locale === 'zh-CN' ? '简体中文' : 'English'
  const sessionSegment = createTextPromptSegment({
    id: 'runtime.session',
    label: 'Session Runtime',
    stability: 'dynamic',
    source: 'runtime',
    priority: 9000,
    text:
      snapshot.contextPhase === 'bootstrap'
        ? `当前界面语言：${responseLanguage}。回复和可见状态默认使用${responseLanguage}；代码、命令、路径和专有名词可保留原文。`
        : [
            `当前界面语言：${responseLanguage}。`,
            `最终回复、状态说明和工具前后说明默认使用${responseLanguage}。`,
            `可见思考过程/reasoning 摘要默认使用${responseLanguage}；若本轮 user turn 带 <reasoning-language>，可见 reasoning/thinking 文本以其中偏好为准。`,
            '不要因为工具输出、代码注释、模型默认语言或上下文混杂而切换语言。',
            '必要的代码、命令、路径、API 名称、错误原文和专有名词可以保留原文。',
          ].join('\n'),
  })

  if (snapshot.contextPhase === 'bootstrap') {
    const taskSegments = createTaskRuntimePromptSegments(snapshot)
    const workspaceSegments = createWorkspaceRuntimePromptSegments(snapshot)
    const browserSegments = createBrowserRuntimePromptSegments(snapshot)
    const bootstrapSegmentIds = new Set([
      'runtime.session-active-directives',
      'runtime.available-workspace-plugins',
      'runtime.active-workspace-contract',
      'runtime.workbench-workspace-navigation',
      'runtime.browser-intent',
      'runtime.browser',
    ])

    return [
      sessionSegment,
      createAppSelfKnowledgePromptSegment(snapshot),
      ...taskSegments.filter((segment) => bootstrapSegmentIds.has(segment.id)),
      ...workspaceSegments.filter((segment) => bootstrapSegmentIds.has(segment.id)),
      ...browserSegments.filter((segment) => bootstrapSegmentIds.has(segment.id)),
      createTextPromptSegment({
        id: 'runtime.bootstrap-context',
        label: 'Fast Start Context',
        stability: 'dynamic',
        source: 'runtime',
        priority: PromptSegmentPriority.runtimeAdvice - 30,
        text: [
          '当前是新任务的快速启动阶段。',
          '- 这一阶段只用于理解用户目标、当前环境和后续执行方向；当前精简工具面不代表完整能力永久不可用。',
          '- 简单问答直接回答。需要实际执行时，先调用一个最相关的只读检查、计划、澄清、插件申请或 tool_map；工具结果后的下一次模型请求会自动进入完整执行上下文。',
          '- 不要因为某个执行工具未在本轮出现就声称系统不支持；需要时先建立最小事实锚点，不要在首个请求中做写入、命令执行或大范围探索。',
        ].join('\n'),
      }),
    ]
  }

  return [
    sessionSegment,
    createResponseStylePromptSegment(snapshot),
    createAppSelfKnowledgePromptSegment(snapshot),
    ...createTaskRuntimePromptSegments(snapshot),
    ...createWorkspaceRuntimePromptSegments(snapshot),
    ...createBrowserRuntimePromptSegments(snapshot),
    createTextPromptSegment({
      id: 'runtime.tool-capability-map',
      label: 'Agent Tool Execution Chain',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 31,
      when: () => hasAnyRuntimeToolAvailable(snapshot),
      text: buildRuntimeToolCapabilityMap(snapshot),
    }),
    createTextPromptSegment({
      id: 'runtime.sub-agent-dispatch',
      label: 'Sub-Agent Dispatch',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 31.5,
      when: () => hasRuntimeTool(snapshot, 'dispatch_agent'),
      text: [
        '子 Agent 并行派发（dispatch_agent）：',
        '- 默认不派：能自己直接完成的事一律自己做。只有当子任务可并行且不阻塞主链路、或单条子任务本身就需要很多步时，才用 dispatch_agent；同一轮可多次调用实现并行。',
        '- 跨项目：只能在 Project 身份中派发；用 target:{kind:"project",workspace_id:"project-N"} 把子 Agent 派到 Workspace proxies 列出的其他项目。System/Browser 身份及目标暂不允许派发。',
        '- explore：只读探索/搜索；edit：代码修改；verify：测试与校验；general：通用。',
        ...renderCustomSubAgentLines(snapshot),
        '- mode=sync（默认）会阻塞到子 Agent 完成、直接内联返回结果：主链路依赖该结果时用它，拿到结果直接继续，不要再 wait_background_jobs、更不要因为没立刻拿到就重派同一个子 Agent。',
        '- mode=async 后台 fire-and-forget，立即返回可等待 job：父 Agent 先继续非重叠工作，之后用 read_background_job_output/wait_background_jobs 主动收束。',
        '- 每个子 Agent 在独立上下文中运行，只返回摘要；主 Agent 负责综合与收口。',
        '- 不要为一步就能完成的小事派发子 Agent；不要派发强依赖彼此实时同步的串行中间状态。',
        '- 子 Agent 失败时会返回错误摘要，主 Agent 应调整策略或自行接手剩余工作。',
      ].join('\n'),
    }),
    createTextPromptSegment({
      id: 'runtime.agent-workflow',
      label: 'Multi-Agent Workflow',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 31.6,
      when: () => hasRuntimeTool(snapshot, 'run_agent_workflow'),
      text: [
        '确定性多 Agent 编排（run_agent_workflow）：',
        '- 只有复杂任务确实需要固定 parallel/pipeline/repeat/filter/dedupe/majority_vote 控制流时才用；简单任务直接完成或派一个子 Agent。',
        '- 每个 Agent 节点必须声明 output_schema；宿主验证 JSON 并在代码侧收敛，主 Agent 不要自行冒充投票结果。',
        '- Workflow 最多 8 个一级子 Agent、并发最多 4，仍共享 execution 级 32 派发帽；子 Agent 不能再调用 Workflow 或派发孙 Agent。',
        '- Workflow IR 是数据，不是脚本：不能访问 fs/network/process/require/import，动态 item 由宿主作为 JSON 附件传递。',
      ].join('\n'),
    }),
    createTextPromptSegment({
      id: 'runtime.run-profile',
      label: 'Run Profile',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 32,
      text: [
        `运行模式：当前生效 ${snapshot.runProfile}。auto 由模型上下文窗口解析；compact 压缩工具暴露；balanced 保持默认稳定体验；expanded 面向大上下文强模型。`,
        `工具参数复杂度由运行模式内置决定，当前为 ${snapshot.toolSurfaceProfile}；它不是独立开关。`,
      ].join('\n'),
    }),
    ...createMemoryRuntimePromptSegments(snapshot),
    {
      id: 'runtime.selected-capability-hints',
      label: 'Selected Capabilities',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 32,
      when: () => !isEmpty(snapshot.selectedPromptFeatureLabels),
      render: () =>
        ['本轮已选能力：', `- ${formatLabelList(snapshot.selectedPromptFeatureLabels)}`].join('\n'),
    },
    {
      id: 'runtime.system-tools',
      label: 'System Tools',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 35,
      when: () => !isEmpty(snapshot.systemToolHints),
      render: () =>
        [
          '已确认可用的系统命令提示：',
          ...snapshot.systemToolHints.map((hint) => `- ${hint.availableCommand}：${hint.prompt}`),
          '- 未列出的系统命令不要默认假设可用；缺失时按安装建议流程处理或改用已开放工具。',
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

export {
  createKnowledgePromptSegment,
  createMemoryPromptSegment,
  createRuntimePromptSegments,
  createSelectedSkillPromptSegment,
  createSkillPromptSegment,
  createTextPromptSegment,
  createThinkingDepthPromptSegment,
  PromptSegmentPriority,
}
export type { BrowserIntentHint, RuntimePromptSnapshot, RuntimePromptToolCategorySummary }
