import type { ToolExposureProfileId } from '../types'

const ToolSpaceKernelToolNames = [
  'tool_request',
  'tool_list_names',
  'tool_batch',
  'tool_map',
  'tool_find',
  'tool_page',
  'tool_replace',
] as const

const HiddenToolSpaceToolNames = ['tool_read', 'tool_reflect'] as const
const HiddenToolSpaceToolNameSet = new Set<string>(HiddenToolSpaceToolNames)

function isHiddenToolSpaceToolName(toolName: string): boolean {
  return HiddenToolSpaceToolNameSet.has(toolName)
}

const TinyResidentBootstrapToolNames = ['workspace_roots'] as const

const CompactResidentBootstrapToolNames = [
  ...TinyResidentBootstrapToolNames,
  'show_user_action_cards',
  'switch_run_profile',
] as const

const BalancedResidentBootstrapToolNames = [
  ...CompactResidentBootstrapToolNames,
  'run_command',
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
} as const satisfies Record<ToolExposureProfileId, readonly string[]>

const ResidentBootstrapToolNames = [
  'workspace_roots',
  'show_user_action_cards',
  'switch_run_profile',
  'run_command',
  'suggest_system_tool_install',
] as const

const ResidentControlToolNames = [
  ...ToolSpaceKernelToolNames,
  ...ResidentBootstrapToolNames,
] as const

function getResidentBootstrapToolNamesForProfile(
  profile: ToolExposureProfileId
): readonly string[] {
  return ResidentBootstrapToolNamesByProfile[profile]
}

export {
  getResidentBootstrapToolNamesForProfile,
  HiddenToolSpaceToolNames,
  isHiddenToolSpaceToolName,
  ResidentBootstrapToolNames,
  ResidentBootstrapToolNamesByProfile,
  ResidentControlToolNames,
  ToolSpaceKernelToolNames,
}
