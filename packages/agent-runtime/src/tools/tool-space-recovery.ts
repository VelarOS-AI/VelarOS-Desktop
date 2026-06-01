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
    `先用 tool_map(kind:"all", availability:"all") 查看系统工具地图和 guide.dependencyRules；或用 tool_find(query:"${input.toolName}", availability:"all") 定位目标工具状态、read 指针和功能摘要。`,
    `先满足 ${target} 的 activation.dependencies；例如 workspace.missing_root 必须先加载/调用 manage_workspace_roots，插件缺失必须先请求用户动作，不要重复调用原工具。`,
    `如果 ${target} 是 visible，直接调用真实工具；如果是 loadable，先 tool_read(ids:["tool:${input.toolName}"], detail:"schema_preview")，偶发一次用 tool_reflect 调用，连续使用再 tool_replace(pageIn:["tool:${input.toolName}"]) 后下一轮调用真实工具。`,
    `如果 ${target} 是 requires_approval，可先 tool_read(ids:["tool:${input.toolName}"], detail:"schema_preview") 获取参数契约，再 tool_replace(pageIn:["${capabilityId ?? `tool:${input.toolName}`}"]) 做一类能力激活；如果是 requires_user_action，先按 activation.dependencies 处理工作区、插件或连接器前置步骤。`,
  ]

  if (input.unavailableReason === 'missing-workspace') {
    nextActions.push(
      '如果 reasons 包含 workspace.missing_root，先用 manage_workspace_roots(action:list/add/switch) 进入用户项目 root；不要重复调用原工具。'
    )
  } else if (input.unavailableReason === 'browser-mode-isolation') {
    nextActions.push(
      '如果 reasons 包含 browser_mode.isolated，先退出浏览器隔离或用 manage_workspace_roots 切回项目工作区；不要重复调用被隔离的本地工具。'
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
