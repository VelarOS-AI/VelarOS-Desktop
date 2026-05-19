import type { ToolCategoryId, WorkspaceVerificationStatus } from '@velaros/core/types'

import type { CodingSessionSnapshot, ReminderCapabilityResolver } from './types'

/**
 * 描述某个工具类别在 reminder 文案里的呈现：
 * - label：人类可读类别名（中文），稳定不变。
 * - sampleToolNames：从 ToolCategoryToolNames 派生的示例工具名；reminder 中只挑前若干个做提示。
 * 当 ToolCategory 改名或工具改名时，只需维护 ToolCollections.ts，本文案自动同步。
 */
function renderCategoryReference(args: {
  capabilityToolNames: ReminderCapabilityResolver
  category: ToolCategoryId
  label: string
  /** 至多挑几个示例工具贴在类别后面，0 表示只展示类别名。 */
  maxSamples?: number
}): string {
  const { capabilityToolNames, category, label, maxSamples = 2 } = args
  if (maxSamples <= 0) {
    return label
  }

  const tools = capabilityToolNames(category)
  if (!tools.length) {
    return label
  }

  const samples = tools.slice(0, maxSamples).map((name) => `\`${name}\``)
  return `${label}（例如 ${samples.join('、')}）`
}

/** 收尾"已变更文件 N 个"行。 */
function formatChangedPathsLine(paths: readonly string[], maxItems = 5): LooseOptional<string> {
  if (!paths.length) {
    return null
  }

  const preview = paths.slice(0, maxItems)
  return `已变更文件：${preview.join(', ')}`
}

function formatVerificationStatus(status: WorkspaceVerificationStatus): string {
  switch (status) {
    case 'passed':
      return '通过'
    case 'failed':
      return '失败'
    case 'timed-out':
      return '超时'
    case 'unknown':
      return '未知'
    default:
      return status
  }
}

/**
 * 收尾轮 post-edit 提醒：让模型批量收口，验证只在最终阶段一次性运行。
 *
 * 文案对工具的引用统一使用"分类标签 + 示例"模式；
 * 当 ToolCategory 增删工具或改名时，无需维护 reminder 文本。
 */
export function renderPostEditReminder(args: {
  snapshot: CodingSessionSnapshot
  capabilityToolNames: ReminderCapabilityResolver
}): string {
  const { snapshot, capabilityToolNames } = args
  const changedPathLine = formatChangedPathsLine(snapshot.modifiedPaths)
  const inspectReference = renderCategoryReference({
    capabilityToolNames,
    category: 'workspace-inspect',
    label: '工作区检索类工具',
  })
  const editReference = renderCategoryReference({
    capabilityToolNames,
    category: 'workspace-edit',
    label: '工作区编辑类工具',
  })
  const executeReference = renderCategoryReference({
    capabilityToolNames,
    category: 'workspace-execute',
    label: '工作区执行类工具',
  })

  return [
    '当前任务中你已经修改了工作区文件。',
    changedPathLine ? `当前${changedPathLine}。` : null,
    '现在优先继续完成剩余实现，不要因为这条提醒立刻运行 typecheck/test/lint/build。',
    `下一轮请尽量批量推进：使用${inspectReference}一次读取相关文件，使用${editReference}将同一文件的多个改动合并成一个事务，或在同一轮并行调用多个只读工具。`,
    `准备收尾时，再使用${inspectReference}检查改动结果。`,
    `验证只放在最终收尾阶段运行一次，使用${executeReference}执行。`,
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n')
}

/**
 * 连续验证失败到这个阈值后，failed-verification reminder 升级为"建议停下来问用户"。
 *
 * 经验值——多数实际"模型自己修不了"的场景在 3 次失败时已经能看出来；
 * 再继续硬撞只是在消耗 maxSteps。
 */
const FailedVerificationEscalationThreshold = 3

/**
 * 验证失败提醒：告诉模型先检查失败原因再修复。
 *
 * 当连续失败次数到达 `FailedVerificationEscalationThreshold` 时，文案升级——
 * 不再单纯催"修复→重跑"，而是建议模型停下来拆小步、回滚或询问用户。这是为了避免
 * 模型陷入 edit→verify-fail→edit 的小循环耗尽 maxSteps（详见 docs/agent-role-execution.md）。
 */
export function renderFailedVerificationReminder(args: {
  snapshot: CodingSessionSnapshot
  capabilityToolNames: ReminderCapabilityResolver
}): string {
  const { snapshot, capabilityToolNames } = args
  const failure = snapshot.activeVerificationFailure
  if (!failure) {
    return renderVerificationReminder(args)
  }

  const inspectReference = renderCategoryReference({
    capabilityToolNames,
    category: 'workspace-inspect',
    label: '工作区检索类工具',
  })
  const changedPathLine = formatChangedPathsLine(snapshot.modifiedPaths)
  const issuePreview = failure.issues.slice(0, 3)
  const consecutiveFailures = snapshot.consecutiveVerificationFailures ?? 0
  const escalated = consecutiveFailures >= FailedVerificationEscalationThreshold

  const baseLines = [
    escalated
      ? `已连续 ${consecutiveFailures} 次验证未通过——很可能当前思路不对，继续硬改风险更大。`
      : '你修改后的最近一次验证没有通过。',
    `- 失败命令：\`${failure.command}\``,
    `- 状态：${formatVerificationStatus(failure.status)}`,
    changedPathLine ? `- ${changedPathLine}` : null,
    ...issuePreview.map((issue) => `- 问题：${issue}`),
  ]

  const guidanceLines = escalated
    ? [
        `请使用${inspectReference}重新确认根因（不要重复同样的修改尝试）。`,
        '强烈建议从以下选项里挑一个：',
        '- 把任务拆成更小的步骤，逐步验证；',
        '- 考虑 velaros_workspace_rollback 回到上一个稳定 transaction，换思路重做；',
        '- 在收尾说明里把当前失败、已尝试方案、下一步建议明确写给用户，让用户介入决策。',
      ]
    : [
        `请使用${inspectReference}检查失败原因。`,
        `然后要么修复问题并重新运行 \`${failure.command}\`，要么在结束前明确说明该失败与本次改动无关。`,
      ]

  return [...baseLines, ...guidanceLines]
    .filter((line): line is string => Boolean(line))
    .join('\n')
}

/**
 * 一般性验证提醒：进入收尾阶段但还未运行验证。
 *
 * 不引用具体工具名，由模型按运行态工具索引提示自己选 workspace-execute 类工具。
 */
export function renderVerificationReminder(args: {
  snapshot: CodingSessionSnapshot
  capabilityToolNames: ReminderCapabilityResolver
}): string {
  const { snapshot } = args
  const changedPathLine = formatChangedPathsLine(snapshot.modifiedPaths)

  return [
    '当前任务已经进入收尾检查：你修改了工作区文件，但还没有运行最终验证。',
    changedPathLine,
    '现在请先确认 diff/变更文件，再运行一次合适的最终验证步骤，例如测试、类型检查、lint 或构建。',
    '如果没有适用且有意义的验证，请先检查改动，并明确说明为什么跳过验证。',
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n')
}

/** 收尾轮记忆提醒：只提醒模型自行判断，不由系统后台写入。 */
export function renderMemoryFinishingReminder(args: {
  capabilityToolNames: ReminderCapabilityResolver
}): string {
  const memoryTools = args.capabilityToolNames('memory')
  const hasSearch = memoryTools.includes('search_memories')
  const hasSave = memoryTools.includes('save_memory')
  const toolHint =
    hasSearch && hasSave
      ? 'memory 工具已开放，可直接先用 `search_memories` 查重，再用 `save_memory` 保存或合并。'
      : 'memory 工具已开放；若工具 schema 中可见检索/保存能力，先查重再保存或合并。'

  return [
    '当前任务看起来已经进入收尾阶段。',
    toolHint,
    '如果本轮出现未来会复用的稳定信息，可以在最终答复前选择性沉淀为记忆：用户偏好/profile 用 user，项目事实/长期约束用 project，当前任务决策/路线/验证结论用 task，本会话后续才需要的上下文用 session。',
    '只保存稳定、明确、低敏的信息；不要保存寒暄、一次性过程、未确认猜测、临时状态、密钥/凭据或敏感原文。',
    '没有明显长期价值就不要保存，直接给用户最终答复。',
  ].join('\n')
}

/**
 * 权限不足时的验证提醒：当前角色拿不到 workspace-execute。
 */
export function renderVerificationPermissionReminder(args: {
  snapshot: CodingSessionSnapshot
}): string {
  const { snapshot } = args
  const changedPathLine = formatChangedPathsLine(snapshot.modifiedPaths)

  return [
    '自动验证未能运行，因为当前角色暂时没有工作区执行能力。',
    changedPathLine,
    '请检查这些改动，并明确说明本轮为什么无法执行验证。',
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n')
}

/**
 * 自动验证执行出错时的提醒：和 verification-permission 类似但带上具体 message。
 */
export function renderAutoVerificationError(args: {
  snapshot: CodingSessionSnapshot
  errorMessage: string
}): string {
  const { snapshot, errorMessage } = args
  const changedPathLine = formatChangedPathsLine(snapshot.modifiedPaths)

  return [
    '自动验证未能成功完成。',
    `错误：${errorMessage}`,
    changedPathLine,
    '请检查当前项目状态；如果可以，运行一次聚焦验证命令，或者明确说明为什么当前无法验证。',
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n')
}

/** 默认的 capability resolver：按需暴露给外部测试。 */
export type CodingReminderCategoryResolver = ReminderCapabilityResolver

/** 由静态 category -> 工具名 map 构造一个 resolver；用于测试和回退场景。 */
export function buildCategoryResolver(
  map: Partial<Record<ToolCategoryId, readonly string[]>>
): ReminderCapabilityResolver {
  return (category) => [...(map[category] ?? [])]
}
export { buildCategoryResolver as buildCategoryResolverFromStaticMap }
export { renderAutoVerificationError as renderAutomaticVerificationErrorReminder }
export { renderPostEditReminder as renderPostEditFinishingReminder }
