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
  createRolePromptSegment,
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
      '1) ContextOS 工具空间：缺能力先用 tool_map 查询分类、完整工具名索引、toolOsState 和 activation；需要一类能力或连续使用某个 loadable 工具时用 tool_replace 换入，下一轮再调用真实 schema。判断下一步优先看 toolOsState：resident 可直接调用，loadable 走换页，needs_setup 先处理 activation.dependencies，unavailable 改查替代工具。'
    )
  }

  if (hasRuntimeTool(snapshot, 'tool_map') && hasRuntimeTool(snapshot, 'show_user_action_cards')) {
    lines.push(
      '2) 插件/连接器和风险审批是外设依赖：不要重复调用被拦截工具；按页表依赖请求用户动作，必须等待时 blocking=true。'
    )
  }

  if (hasRuntimeTool(snapshot, 'bash') || hasRuntimeToolCategory(snapshot, 'system-control')) {
    lines.push(
      '4) system workspace：System 与 Workspace、Browser 是并列工作空间；未传 cwd 时默认在系统工作区/host sandbox 根目录运行。只有工作重心切到项目时才切换 Workspace；需要跨区执行时优先派发子 Agent，或先切换工作重心。设置 cwd、timeout、maxOutputChars 等预算；长输出先摘要/分页，退出码、stderr 和验证目标要写入证据，再决定重试或修复。'
    )
  }

  if (hasRuntimeToolCategory(snapshot, 'browser')) {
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

  if (hasAnyRuntimeTool(snapshot, ['recall_context'])) {
    lines.push(
      `11) 动态上下文：先看 ${PinnedEvidenceMarker}/${DynamicHandlesMarker}；必要时调用 recall_context 统一搜索或按 ref 取回证据。`
    )
  }

  if (hasAnyRuntimeTool(snapshot, ['distill_context'])) {
    lines.push(
      '12) 上下文蒸馏：一批读取/搜索/命令结果完成使命后，调用 distill_context 记录带 file:line 的关键事实和一句话进度便签；它会把已消化的旧工具结果折叠成 recall 句柄，后续每轮都省上下文。长任务的阶段转折点（探索完动手前、大改完验证前）是最佳时机；蒸馏便签在压缩后仍保留，凭它恢复现场而不是重读文件。'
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
  if (!agents || agents.isEmpty) return []
  const entries = agents
    .slice(0, MaxCustomSubAgentPromptEntries)
    .map((agent) => `${agent.id}（base: ${agent.base}）：${agent.description}`)
  const omitted = agents.length - entries.length
  return [
    `- 自定义子 Agent（subagent_type 直接填 id；仅当任务明确匹配其描述时才用，否则用内置类型或自己做）：${entries.join('；')}${omitted > 0 ? `；另有 ${omitted} 个未列出` : ''}。`,
  ]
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
          ? `输出语言：${responseLanguage}；reasoning/thinking 默认同语言，本轮 <reasoning-language> 可覆盖。`
          : [
              `当前界面语言：${responseLanguage}。`,
              `最终回复、状态说明和工具前后说明默认使用${responseLanguage}。`,
              `可见思考过程/reasoning 摘要默认使用${responseLanguage}；若本轮 user turn 带 <reasoning-language>，可见 reasoning/thinking 文本以其中偏好为准。`,
              '不要因为工具输出、代码注释、模型默认语言或上下文混杂而切换语言。',
              '必要的代码、命令、路径、API 名称、错误原文和专有名词可以保留原文。',
            ].join('\n'),
    }),
    createResponseStylePromptSegment(snapshot),
    ...createTaskRuntimePromptSegments(snapshot),
    ...createWorkspaceRuntimePromptSegments(snapshot),
    ...createBrowserRuntimePromptSegments(snapshot),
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
      id: 'runtime.sub-agent-dispatch',
      label: 'Sub-Agent Dispatch',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 31.5,
      when: () => snapshot.runProfile !== 'tiny' && hasRuntimeTool(snapshot, 'dispatch_agent'),
      text: [
        '子 Agent 并行派发（dispatch_agent）：',
        '- 默认不派：能自己直接完成的事一律自己做。只有当子任务可并行且不阻塞主链路、或单条子任务本身就需要很多步时，才用 dispatch_agent；同一轮可多次调用实现并行。',
        '- explore：只读探索/搜索；edit：代码修改；verify：测试与校验；browser：浏览器任务；general：通用。',
        ...renderCustomSubAgentLines(snapshot),
        '- mode=sync（默认）会阻塞到子 Agent 完成、直接内联返回结果：主链路依赖该结果时用它，拿到结果直接继续，不要再 wait_background_jobs、更不要因为没立刻拿到就重派同一个子 Agent。',
        '- mode=async 后台 fire-and-forget，立即返回可等待 job：父 Agent 先继续非重叠工作，之后用 read_background_job_output/wait_background_jobs 主动收束。',
        '- 每个子 Agent 在独立上下文中运行，只返回摘要；主 Agent 负责综合与收口。',
        '- 不要为一步就能完成的小事派发子 Agent；不要派发强依赖彼此实时同步的串行中间状态。',
        '- 子 Agent 失败时会返回错误摘要，主 Agent 应调整策略或自行接手剩余工作。',
      ].join('\n'),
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
      when: () => !snapshot.selectedPromptFeatureLabels.isEmpty,
      render: () =>
        [
          '本轮已选能力：',
          `- ${formatLabelList(snapshot.selectedPromptFeatureLabels)}`,
          '- 工具空间：使用 tool_map 查询工具页状态，使用 tool_replace 换入 loadable 能力或工具；真实目标工具只在下一轮 schema 暴露后调用。',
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
          '- 信息不全时先用 show_user_action_cards 发一张紧凑需求表（formPreset 或 form + submit_form），而不是猜关键参数：Word 至少确认题目、作者、用途/profile、学校/课程/导师等元数据、摘要/关键词、提纲、语言和篇幅；PPT 至少确认受众、目标、模板风格、页数、数据/图片素材、是否要演讲备注。只问缺失且会影响成品质量的选项。',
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
  createRolePromptSegment,
  createRuntimePromptSegments,
  createSkillPromptSegment,
  createTextPromptSegment,
  createThinkingDepthPromptSegment,
  PromptSegmentPriority,
}
export type { BrowserIntentHint, RuntimePromptSnapshot, RuntimePromptToolCategorySummary }
