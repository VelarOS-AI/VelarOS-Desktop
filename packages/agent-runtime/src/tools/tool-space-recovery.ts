import type { ToolCategoryId } from '@velaros/core/types'

interface ToolSpaceRecoveryGuide {
  query: string
  pageId: string
  capabilityId: Nullable<string>
  nextActions: string[]
}

function buildToolSpaceRecoveryGuide(input: {
  toolName: string
  categoryId?: LooseOptional<ToolCategoryId>
  unavailableReason?: LooseOptional<string>
}): ToolSpaceRecoveryGuide {
  const capabilityId = input.categoryId ? `capability:${input.categoryId}` : null
  const target = capabilityId
    ? `tool:${input.toolName} / ${capabilityId}`
    : `tool:${input.toolName}`
  const nextActions = [
    `先用 tool_map(kind:"all") 查看系统工具地图和 guide.dependencyRules；或用 tool_map(op:"find", query:"${input.toolName}") 定位目标工具状态和功能摘要。需要缩小范围时使用 domainIds/toolOsStates。`,
    `先满足 ${target} 的 activation.dependencies；例如 workspace.missing_root 优先用已预驻留的 workspace_roots 确认 roots，必要时用 workspace_add_root 登记目标项目；只在 Project 身份中派 dispatch_agent 进入，System/Browser 需先由用户或 Workbench 切回 Project。插件缺失优先直接用已预驻留的用户动作入口，不要重复调用原工具。`,
    `如果 ${target} 是 visible，直接调用真实工具；如果是 loadable，先 tool_replace(pageIn:["tool:${input.toolName}"])，下一轮通过真实 schema 调用。`,
    `如果 ${target} 是 requires_approval，用 tool_replace(pageIn:["${capabilityId ?? `tool:${input.toolName}`}"]) 做一类能力激活；如果是 requires_user_action，先按 activation.dependencies 处理工作区、插件或连接器前置步骤。`,
  ]

  if (input.unavailableReason === 'missing-workspace') {
    nextActions.push(
      '如果 reasons 包含 workspace.missing_root，先用外层预驻留的 workspace_roots(action:list) 确认当前项目绑定；如果用户已给目标目录，用 workspace_add_root 登记。只在 Project 身份中派 dispatch_agent 进入目标项目，System/Browser 需先切回 Project；不要重复调用原工具。'
    )
  } else if (input.unavailableReason === 'browser-mode-isolation') {
    nextActions.push(
      '如果 reasons 包含 browser_mode.isolated，先请求用户或 Workbench 切回项目空间；Browser 身份不能派 dispatch_agent，不要重复调用被隔离的本地工具。'
    )
  } else if (input.unavailableReason === 'workspace-space-isolation') {
    nextActions.push(
      input.toolName === 'bash'
        ? '当前已激活项目工作区时 bash 会被 workspace-space-isolation 隐藏；项目内命令、测试和文件相关 shell 操作请改用 ws_run_command，不要重复 page-in 或重试 bash。'
        : '当前项目空间会隔离部分系统/外部工具；优先使用 workspace 工具族或切回对应空间，不要重复调用被隔离工具。'
    )
  }

  return {
    query: input.toolName,
    pageId: `tool:${input.toolName}`,
    capabilityId,
    nextActions,
  }
}

export { buildToolSpaceRecoveryGuide }
export type { ToolSpaceRecoveryGuide }
