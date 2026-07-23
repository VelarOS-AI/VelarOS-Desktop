import { isEmpty,isTrue } from '@velaros/core'
import {
  isPromptFeatureAvailableInWorkspace,
  PromptFeatureManifests,
} from '@velaros/core/constants/promptFeatures'
import type {
  ActiveContextArtifact,
  ActiveContextGovernanceReport,
  AgentSkillDescriptor,
} from '@velaros/core/types'

import type { PromptSegmentDefinition } from '../registry'

import {
  createTextPromptSegment,
  hasAnyRuntimeTool,
  PromptSegmentPriority,
  type RuntimePromptSnapshot,
} from './shared'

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

function compactSkillPromptText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function getReadableRoleSkills(snapshot: RuntimePromptSnapshot): AgentSkillDescriptor[] {
  return snapshot.availableSkills.filter((skill) => !skill.id.startsWith('builtin-role:'))
}

function getAvailableWorkspacePlugins(snapshot: RuntimePromptSnapshot) {
  return PromptFeatureManifests.filter(
    (feature) =>
      feature.pluginFeature &&
      !feature.parentId &&
      isPromptFeatureAvailableInWorkspace(feature.id, snapshot.activeWorkspaceSpace)
  )
}

export function formatAvailableWorkspacePlugins(snapshot: RuntimePromptSnapshot): string {
  const plugins = getAvailableWorkspacePlugins(snapshot)
  const enabled = new Set(snapshot.enabledPromptFeatures)
  const lines = [
    '当前工作区可申请的插件能力：',
    '- 这些条目表示能力存在并可申请，不代表已经启用；实际可用性以本轮工具和能力状态为准。',
    hasAnyRuntimeTool(snapshot, ['show_user_action_cards'])
      ? '- 用户任务需要尚未启用的插件时，用 show_user_action_cards 发起开启申请；用户批准后再读取对应 Skill 并使用新暴露的工具。'
      : '- 用户任务需要尚未启用的插件时，说明所需能力并请求用户在界面中开启；不要假装已经可用。',
  ]

  for (const plugin of plugins) {
    lines.push(
      `- ${plugin.id} · ${plugin.label} [${enabled.has(plugin.id) ? '已启用' : '可申请'}]：${plugin.description ?? plugin.label}`
    )
  }

  return lines.join('\n')
}

function formatReadableRoleSkills(skills: AgentSkillDescriptor[]): string {
  const lines = [
    '当前工作区可按需读取的 Skills：',
    [
      '- 这些技能正文不会常驻注入；当前任务确实需要对应规范时，',
      '用 tool_read({ ids: ["skill:<id>"], detail: "full" }) 读取。',
    ].join(''),
    '- 不要猜技能正文或不存在的 id；没有读取前只把这里当作索引。',
    '- Skill 是工作方法，不代表插件或工具已经可用；能力状态以本轮真实工具面为准。',
    '- 内置 Skill 可直接读取；用户安装、导入或第三方 Skill 首次读取可能需要确认，用户拒绝后不要重试读取。',
  ]

  skills.slice(0, 12).forEach((skill) => {
    const description = skill.description ? compactSkillPromptText(skill.description) : skill.label
    const argumentHint = skill.argumentHint
      ? `｜输入：${compactSkillPromptText(skill.argumentHint)}`
      : ''
    lines.push(`- skill:${skill.id}：${skill.label}。${description}${argumentHint}`)
  })

  if (skills.length > 12) {
    // 尾部技能只给 id 清单（不带描述）——不这样做的话超过 12 条的技能对模型永久不可见
    // 且无处查询（tool_map 没有技能列表 op），装得越多越容易"失明"。
    const remainingIds = skills
      .slice(12)
      .map((skill) => `skill:${skill.id}`)
      .join('、')
    lines.push(`- 另有 ${skills.length - 12} 个技能未展开描述，仍可按 id 读取：${remainingIds}`)
  }

  return lines.join('\n')
}

export function getSessionActiveDirectives(
  snapshot: RuntimePromptSnapshot
): ActiveContextArtifact[] {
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
    '上下文保护区 / Session 活跃指令（用户已明确固定，当前会话每轮都必须遵守）：',
    '- 本段由持久化状态逐轮重建，不依赖聊天历史或压缩摘要，并且禁止被 prompt 预算裁剪。',
    '- 这些约束优先于普通记忆、召回、项目规则、自动建议和较旧历史摘要。',
    '- 只有用户明确取消或修改对应指令时，才停止遵守或更新；目标完成不能自动取消这里的指令。',
  ]

  directives.forEach((directive, index) => {
    lines.push(`${index + 1}. [${formatDirectiveTypeLabel(directive)}] ${directive.title}`)
    lines.push(
      ...directive.content
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => `   ${line}`)
    )
  })

  return lines.join('\n')
}

function hasGoalLifecycleTools(snapshot: RuntimePromptSnapshot): boolean {
  return hasAnyRuntimeTool(snapshot, ['get_goal', 'create_goal', 'update_goal'])
}

function hasActiveDirectiveLifecycleTools(snapshot: RuntimePromptSnapshot): boolean {
  return hasAnyRuntimeTool(snapshot, [
    'list_active_directives',
    'upsert_active_directive',
    'archive_active_directive',
  ])
}

function formatTaskConstraintLifecycle(snapshot: RuntimePromptSnapshot): string {
  const lines = ['约束与上下文保护生命周期：']

  if (hasActiveDirectiveLifecycleTools(snapshot)) {
    lines.push(
      '- 上下文保护区用于生命周期超过当前目标的重要用户指令：用户明确要求“记住/始终/后续都/本会话都”，或给出持续性的禁止、权限、范围、输出、验证、隐私和流程边界时，立即用 upsert_active_directive 固定；不要只在回复里口头承诺。',
      '- 用户修正已保护指令时复用其 id 更新；用户明确取消、不再需要或允许相反行为时，先 list_active_directives，再用 archive_active_directive 归档对应项。',
      '- 普通问候、抱怨、推测、一次性偏好、仅对当前一步有效的要求或模型自行推断出的偏好，不进入保护区；不确定它是否要跨后续轮次生效时先问一句。'
    )
  }

  if (hasGoalLifecycleTools(snapshot)) {
    lines.push(
      '- goal.constraints 只维护随当前目标一起结束的任务级边界；goal steps 是目标生命周期状态，不替代 update_plan 的可见 execution plan。不要用完成 goal 的方式取消上下文保护区指令。'
    )
  }

  return lines.join('\n')
}

export function createTaskRuntimePromptSegments(
  snapshot: RuntimePromptSnapshot
): PromptSegmentDefinition[] {
  return [
    createTextPromptSegment({
      id: 'runtime.session-active-directives',
      label: 'Session Active Directives',
      stability: 'dynamic',
      source: 'user',
      priority: PromptSegmentPriority.skill + 10,
      retention: 'protected',
      when: () => !isEmpty(getSessionActiveDirectives(snapshot)),
      text: formatSessionActiveDirectives(getSessionActiveDirectives(snapshot)),
    }),
    createTextPromptSegment({
      id: 'runtime.available-workspace-plugins',
      label: 'Available Workspace Plugins',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.skill + 11,
      when: () => !isEmpty(getAvailableWorkspacePlugins(snapshot)),
      text: formatAvailableWorkspacePlugins(snapshot),
    }),
    createTextPromptSegment({
      id: 'runtime.available-skill-pages',
      label: 'Current Workspace Skills',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.skill + 12,
      when: () =>
        hasAnyRuntimeTool(snapshot, ['tool_read']) && !isEmpty(getReadableRoleSkills(snapshot)),
      text: formatReadableRoleSkills(getReadableRoleSkills(snapshot)),
    }),
    createTextPromptSegment({
      id: 'runtime.session-active-directive-tools',
      label: 'Task Constraints Lifecycle',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice - 22,
      retention: 'protected',
      when: () => hasGoalLifecycleTools(snapshot) || hasActiveDirectiveLifecycleTools(snapshot),
      text: formatTaskConstraintLifecycle(snapshot),
    }),
    createTextPromptSegment({
      id: 'runtime.visible-execution-closure',
      label: 'Visible Execution And Closure',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice - 20,
      text: [
        '可见执行与收尾：',
        '- 进入工具、检索、读写、浏览器或命令执行链时，工具批次前先用一句话说明当前目标和下一步；批次后根据结果更新判断，不要连续多轮只发工具调用而没有可见说明。',
        '- 拿到足够证据后必须停止扩查并先生成可见汇总；除非工具结果明确暴露新的阻断证据缺口，不要为了低收益补全继续扩大范围。',
        '- 如果上一轮刚收到工具结果且还没有对用户汇总，下一步优先汇总、归因或给出可交付结果，而不是直接继续下一批工具。',
        '- 任何任务完成、被阻塞、出错或停止依赖某个工具时，最后一条可见回复必须总结：结论/已完成、关键证据或改动、验证/未覆盖、下一步或阻塞点。',
        '- 最终总结匹配用户目标和任务复杂度：小任务可以一句话；复杂任务给问题清单、修复项和验证结果，避免机械长篇。',
      ].join('\n'),
    }),
    createTextPromptSegment({
      id: 'runtime.autonomous-work-modes',
      label: 'Autonomous Work Modes',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice - 19,
      when: () => snapshot.canUpdatePlan || hasGoalLifecycleTools(snapshot),
      text: [
        '自主工作模式选择：',
        ...(snapshot.canUpdatePlan
          ? [
              '- 复杂任务：当任务明显需要多个相互依赖的步骤、跨模块修改、调研后实施或分阶段验证时，主动调用 update_plan 建立可见计划；简单单步任务直接完成，不要套计划。首次自主建计划后按计划模式流程等待用户确认再实施。',
            ]
          : []),
        ...(hasGoalLifecycleTools(snapshot)
          ? [
              '- 长时间工作：当任务预计需要长时间持续推进、跨很多轮执行、等待后台工作或长期监控时，开始实质工作前主动用 create_goal 建立目标，并持续维护到 complete/blocked；普通短任务不要创建目标。',
            ]
          : []),
        '- 用户明确要求不要使用计划或目标模式时，以用户要求为准，不得自主启用。计划用于组织复杂步骤，目标用于约束长时间生命周期；两者条件同时满足时可以同时使用，但各自状态必须分别维护。',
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
        '目标模式已启用：本次执行必须持续推进直到目标完成，并使用目标生命周期工具对齐状态。',
        '- 首轮先用 get_goal 检查是否已有活动目标；没有活动目标时用 create_goal 创建本次目标。只有用户明确给 token 预算时才传 token_budget。',
        '- 完成某个目标步骤时优先调用 update_goal({complete_step:"步骤 id/标题/序号"})，让系统标记该步完成并推进下一个 pending；只有需要整体改写目标步骤时才传完整 steps。',
        '- 不要因为时间或步数预算提前收尾；只有目标已完成并且 update_goal({status:"complete"}) 成功、用户中止、或出现明确阻塞且 update_goal({status:"blocked"}) 在连续阻塞审计达标后成功，才允许结束。',
        '- 结束前必须自查目标是否真正完成；涉及代码或文件改动时，优先运行能证明结果的验证，再调用 update_goal({status:"complete"})。',
        '- 如果发现尚未完成，继续选择下一步工具、读取、修改或验证，而不是给“后续可以”式总结。',
        '- 不要第一次卡住就标记 blocked；同一阻塞条件至少经过多轮目标审计仍无法推进时，才调用 update_goal({status:"blocked"})。',
      ].join('\n'),
    }),
    {
      id: 'runtime.active-context',
      label: 'Active Context',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice - 10,
      when: () => !isEmpty(snapshot.activeContextArtifacts),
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
      id: 'runtime.proposal-mode',
      label: 'Proposal Mode',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice - 2,
      when: () => snapshot.proposalMode,
      render: () =>
        [
          '方案模式已启用：整个对话只允许调研、澄清问题、评审和编写方案，严禁实施、修改产品/项目状态或代表用户执行方案。宿主也会拒绝实施型工具。',
          '先判断是否缺少会改变方案主方向的信息；若缺少，优先调用 ask_user，一次只问 1-3 个真正有决策价值的问题。可合理假设的细节不要反复追问。',
          '需求较复杂时，由主 Agent 先形成草案，再派 1-2 个 readonly 子 Agent 从需求遗漏/矛盾和可行性/风险两个角度找实质问题。优先使用不同 route_category；最多两轮评审，只处理会影响方向、可行性或明显用户体验的问题，不做无休止的挑刺。简单方案不必强行派 Agent。',
          '信息充分后把完整方案写成 Markdown：项目/日常空间优先用 produce_artifact(type:"markdown")，浏览器空间用 browser_files 写入站点私有工作区。然后必须调用 proposal_review，传工具返回的真实 path。',
          '用户退回后按 feedback 修订同一方案并再次 proposal_review；用户批准后方案状态完成且模式自动关闭。本轮只简短收尾，绝不接着实施；后续用户消息走普通模式。',
        ].join('\n'),
    },
    {
      id: 'runtime.plan-maintenance',
      label: 'Plan Maintenance',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice,
      when: () => snapshot.canUpdatePlan && snapshot.userRequestedPlan,
      render: () =>
        [
          '计划模式已启用：允许先做必要的最小探测；拿到足够上下文、开始实质推进前，先调用 update_plan 创建可见 execution plan steps。',
          '创建计划后必须用 show_user_action_cards 展示一张 blocking=true、icon="plan" 的选择卡，title 用“实施此计划？”，actions 至少包含 acknowledge“是，实施此计划”和带 input 的 reject“否，调整计划”。用户确认后才开始实质推进；用户要求调整时先按反馈修订计划，不执行原计划。',
          '执行中每完成一个步骤，立即调用 update_plan({complete_step:"步骤 id/标题/序号"}) 标记完成（可传数组一次完成多步）；收尾前所有步骤都应是 completed，不要留着 pending 直接总结。',
          '如果同时处于目标模式或用户要求 goal+plan，按需 create_goal 记录目标生命周期，但不能只把步骤写进 create_goal.steps；可见执行计划仍用 update_plan。执行过程中只有状态实质变化才更新 steps，完成时给最终状态。',
        ].join('\n'),
    },
    {
      id: 'runtime.execution-plan',
      label: 'Execution Plan',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice + 10,
      when: () =>
        snapshot.canUpdatePlan && snapshot.userRequestedPlan && !!snapshot.executionPlanPreview,
      render: () => `当前计划：${snapshot.executionPlanPreview}`,
    },
    {
      id: 'runtime.execution-advice',
      label: 'Execution Advice',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice + 20,
      when: () =>
        snapshot.canUpdatePlan && snapshot.userRequestedPlan && !!snapshot.currentExecutionAdvice,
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
      // 反虚构统计:马拉松真机取证——压缩后收尾报告里"未显式累计过的聚合量"会被模型用
      // 内部自洽的假数字填空(逐条事实全对,按服务计数全错)。只在已压缩会话注入,不加提示词税。
      id: 'runtime.recompute-statistics',
      label: 'Recompute Statistics',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtimeAdvice + 26,
      when: () => snapshot.hasCompactedContext,
      render: () =>
        '统计红线：本会话早期上下文已被压缩。给出任何数量/计数/分布/排名类结论前,必须从落盘产物' +
        '（本任务写出的文件、工具结果）重新计算,或用 recall_context 取回原始数据核实;禁止凭记忆或摘要补数字。',
    },
  ]
}
