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

/** 收尾"已变更文件 N 个"行；空数组时返回 null。 */
function formatChangedPathsLine(paths: ReadonlyArray<string>, maxItems = 5): string | null {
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
    .filter((line): line is string => !!line)
    .join('\n')
}

/**
 * 验证失败提醒：告诉模型先检查失败原因再修复。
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

  return [
    '你修改后的最近一次验证没有通过。',
    `- 失败命令：\`${failure.command}\``,
    `- 状态：${formatVerificationStatus(failure.status)}`,
    changedPathLine ? `- ${changedPathLine}` : null,
    ...issuePreview.map((issue) => `- 问题：${issue}`),
    `请使用${inspectReference}检查失败原因。`,
    `然后要么修复问题并重新运行 \`${failure.command}\`，要么在结束前明确说明该失败与本次改动无关。`,
  ]
    .filter((line): line is string => !!line)
    .join('\n')
}

/**
 * 一般性验证提醒：进入收尾阶段但还未运行验证。
 *
 * 不引用具体工具名，由模型按动态能力地图自己选 workspace-execute 类工具。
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
    .filter((line): line is string => !!line)
    .join('\n')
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
    .filter((line): line is string => !!line)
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
    .filter((line): line is string => !!line)
    .join('\n')
}

/** 默认的 capability resolver：按需暴露给外部测试。 */
export type CodingReminderCategoryResolver = ReminderCapabilityResolver

/** 由静态 category -> 工具名 map 构造一个 resolver；用于测试和回退场景。 */
export function buildCategoryResolver(
  map: Partial<Record<ToolCategoryId, ReadonlyArray<string>>>
): ReminderCapabilityResolver {
  return (category) => [...(map[category] ?? [])]
}
export { buildCategoryResolver as buildCategoryResolverFromStaticMap }
export { renderAutoVerificationError as renderAutomaticVerificationErrorReminder }
export { renderPostEditReminder as renderPostEditFinishingReminder }
