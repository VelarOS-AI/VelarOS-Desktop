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
  'workspace_switch_root',
  'ws_edit',
] as const

const CompactResidentBootstrapToolNames = [
  ...TinyResidentBootstrapToolNames,
  'edit',
  'ps',
  'open',
  'request_confirmation',
  'show_user_action_cards',
  'switch_run_profile',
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
  'request_confirmation',
  'show_user_action_cards',
  'dispatch_agent',
  'workspace_roots',
  'workspace_add_root',
  'workspace_switch_root',
  'switch_run_profile',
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
