import type { RunProfileId } from '../types'

const ToolSpaceKernelToolNames = ['tool_map', 'tool_replace'] as const

// 「只换入的隐藏 tool-space 工具」层已移除：tool_read 现在与 tool_map/tool_replace 同为常驻。
// 保留空列表与判定函数作为兼容占位（当前无成员，isHiddenToolSpaceToolName 恒为 false）。
const HiddenToolSpaceToolNames = [] as const
const HiddenToolSpaceToolNameSet = new Set<string>(HiddenToolSpaceToolNames)

function isHiddenToolSpaceToolName(toolName: string): boolean {
  return HiddenToolSpaceToolNameSet.has(toolName)
}

// 交付类工具铁常驻:非常驻+需 tool_replace 换入的摩擦会让模型退回裸 write/文本贴聊天,
// 系统性回避正规文件交付(真机马拉松实证)。show_widget/export_workspace_file 都是"用户要交付时"
// 该一步可达的交付出口。export_workspace_file 仅在有 workspaceRoot/proposal 时 isAvailable,常驻只提升
// 已可用工具的优先级、不绕过 isAvailable(纯无根 system 空间仍不出现,那是独立的产物存储决策)。
const AlwaysResidentGlobalToolNames = [
  'show_widget',
  'export_workspace_file',
  'action_card_read_me',
] as const

const MinimalResidentBootstrapToolNames = [
  'read',
  'list',
  'grep',
  'bash',
  'update_plan',
  'get_goal',
  'create_goal',
  'update_goal',
  'get_proposal',
  'proposal_review',
  'workspace_roots',
  'workspace_add_root',
  'workbench_switch_workspace',
  'ws_edit',
] as const

const CompactResidentBootstrapToolNames = [
  ...MinimalResidentBootstrapToolNames,
  'edit',
  'ps',
  'open',
  // recall_context 是高频上下文召回工具：常驻可省去每次 tool_map→tool_replace 发现+换入的仪式开销。
  'recall_context',
  // distill_context 与 recall_context 配对：蒸馏事实并折叠已消化的旧工具结果，越常用越省上下文。
  'distill_context',
  'request_confirmation',
  'show_user_action_cards',
  'ask_user',
  'ws_read',
  'ws_search',
  'git_status',
  'git_diff',
] as const

const BalancedResidentBootstrapToolNames = [
  ...CompactResidentBootstrapToolNames,
  'write',
  'dispatch_agent',
  'ws_run_command',
] as const

const ExpandedResidentBootstrapToolNames = [
  ...BalancedResidentBootstrapToolNames,
  'suggest_system_tool_install',
] as const

const ResidentBootstrapToolNamesByProfile = {
  compact: CompactResidentBootstrapToolNames,
  balanced: BalancedResidentBootstrapToolNames,
  expanded: ExpandedResidentBootstrapToolNames,
} as const satisfies Record<RunProfileId, readonly string[]>

const ResidentBootstrapToolNames = [
  'read',
  'write',
  'edit',
  'list',
  'grep',
  'bash',
  'ps',
  'open',
  'update_plan',
  'get_goal',
  'create_goal',
  'update_goal',
  'get_proposal',
  'proposal_review',
  'recall_context',
  'distill_context',
  'request_confirmation',
  'show_user_action_cards',
  'ask_user',
  'dispatch_agent',
  'workspace_roots',
  'workspace_add_root',
  'workbench_switch_workspace',
  'ws_read',
  'ws_search',
  'ws_edit',
  'ws_run_command',
  'git_status',
  'git_diff',
  'suggest_system_tool_install',
] as const

const ResidentControlToolNames = [
  ...ToolSpaceKernelToolNames,
  ...ResidentBootstrapToolNames,
  ...AlwaysResidentGlobalToolNames,
] as const

/**
 * 浏览器工作区的核心常驻工具。
 *
 * browser space 一进来就该能直接 navigate/observe/interact/script,不必先走
 * tool_map→tool_replace 换页——低推理档会卡在换页里反复深读 schema 空转(见
 * velar-toolmap-read-loop)。这些工具仅在 browser 类别启用(=browser space)时 materialize
 * 成常驻,其余工作区不受影响;全局 bootstrap 列表刻意不含 browser 工具,避免污染别的空间。
 */
// 注意:注册面只暴露聚合器(导航是 browser_act 的 action、正文提取是 browser_extract),
// 别再写细粒度旧名 browser_navigate_page/browser_extract_page_content——那是已收敛进
// 聚合器的内部 dispatch,常驻名单挂旧名会静默 no-op(审计抓出的陈旧指针)。
// enter_browser_site 必须常驻:起始页会话尚未绑定站点时,页面操作聚合器全部被
// isAvailable(browser.isActive) 门隐藏,它是唯一的自举入口(绑定首个站点)。
const BrowserSpaceResidentToolNames = [
  'enter_browser_site',
  'browser_get_page_state',
  'browser_inspect_page',
  'browser_act',
  'browser_evaluate_script',
  'browser_extract',
] as const

/**
 * 项目工作区的核心常驻工具。
 *
 * project space 一进来就该能直接读/搜/列/看/写/跑,不必先 tool_map→tool_replace 换入
 * workspace 能力——读写执行本就是项目空间的本职工作。这些工具仅在 workspace 类别启用
 * (=project space)时 materialize 成常驻,且**不受 run profile 分档限制**(全局 bootstrap 列表
 * 把 ws_run_command 压到 balanced 档、ws_list_files/ws_file_stat 根本不常驻,导致低档项目空间
 * 也要走换入仪式)。这里在项目空间无条件把这套核心工作集拉成常驻,其余工作区不受影响。
 */
const ProjectSpaceResidentToolNames = [
  'run_agent_workflow',
  'ws_read',
  'ws_search',
  'ws_list_files',
  'ws_file_stat',
  'ws_edit',
  'ws_run_command',
  // 实证(288会话审计):code_graph 是 project 空间换入最多且换入后真实使用最重的工具
  // (63 次使用/5 次换入/12 次因跨轮被驱逐产生的 tool_unavailable 废调)。常驻只提升可见性,
  // codegraph 插件未装时 isAvailable=false 不会 materialize(同 export_workspace_file 先例)。
  'code_graph',
] as const

/**
 * browser space 不应把项目工作区的 setup 工具留在常驻集。
 *
 * workspace_roots/workspace_add_root 为了让 system space 能引导建 project root,被显式归入
 * 'general'(shared),这会顺带让它们在 browser space 也常驻可见——在浏览器工作区登记/查看
 * project root 越过空间隔离。这里在 browser space 把它们从默认常驻集剔除;它们仍可被 tool_map
 * 发现、按需 page-in,只是不再默认占用可见工具位。
 */
const BrowserSpaceExcludedResidentToolNames = ['workspace_roots', 'workspace_add_root'] as const

function getResidentBootstrapToolNamesForProfile(profile: RunProfileId): readonly string[] {
  return ResidentBootstrapToolNamesByProfile[profile]
}

export {
  AlwaysResidentGlobalToolNames,
  BrowserSpaceExcludedResidentToolNames,
  BrowserSpaceResidentToolNames,
  getResidentBootstrapToolNamesForProfile,
  HiddenToolSpaceToolNames,
  isHiddenToolSpaceToolName,
  ProjectSpaceResidentToolNames,
  ResidentBootstrapToolNames,
  ResidentBootstrapToolNamesByProfile,
  ResidentControlToolNames,
  ToolSpaceKernelToolNames,
}
