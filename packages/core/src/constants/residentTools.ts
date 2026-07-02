import type { RunProfileId } from '../types'

const ToolSpaceKernelToolNames = [
  'tool_map',
  'tool_replace',
] as const

const HiddenToolSpaceToolNames = ['tool_read'] as const
const HiddenToolSpaceToolNameSet = new Set<string>(HiddenToolSpaceToolNames)

function isHiddenToolSpaceToolName(toolName: string): boolean {
  return HiddenToolSpaceToolNameSet.has(toolName)
}

const AlwaysResidentGlobalToolNames = [
  'visualize_read_me',
  'show_widget',
  'action_card_read_me',
] as const

const TinyResidentBootstrapToolNames = [
  'read',
  'list',
  'grep',
  'bash',
  'get_goal',
  'create_goal',
  'update_goal',
  'workspace_roots',
  'workspace_add_root',
  'ws_edit',
] as const

const CompactResidentBootstrapToolNames = [
  ...TinyResidentBootstrapToolNames,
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
  tiny: TinyResidentBootstrapToolNames,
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
  'get_goal',
  'create_goal',
  'update_goal',
  'recall_context',
  'distill_context',
  'request_confirmation',
  'show_user_action_cards',
  'ask_user',
  'dispatch_agent',
  'workspace_roots',
  'workspace_add_root',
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

function getResidentBootstrapToolNamesForProfile(
  profile: RunProfileId
): readonly string[] {
  return ResidentBootstrapToolNamesByProfile[profile]
}

export {
  AlwaysResidentGlobalToolNames,
  getResidentBootstrapToolNamesForProfile,
  HiddenToolSpaceToolNames,
  isHiddenToolSpaceToolName,
  ResidentBootstrapToolNames,
  ResidentBootstrapToolNamesByProfile,
  ResidentControlToolNames,
  ToolSpaceKernelToolNames,
}
