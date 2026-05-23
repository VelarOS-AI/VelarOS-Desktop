const FileChangeToolNames = [
  // @velaros/workspace kernel transaction tools
  'velaros_workspace_apply_edit',
  'velaros_workspace_rollback',
  'velaros_workspace_run_batch',
  // Project-level refactor tools
  'search_replace_in_files',
  'rename_symbol',
  'move_file',
] as const
const CommandToolNames = ['run_command'] as const
const WorkspacePrepareEditToolNames = ['velaros_workspace_prepare_edit'] as const
const PlanToolNames = ['update_plan'] as const
const SearchResultRenderToolNames = ['web_search'] as const
const WebReadRenderToolNames = ['web_read'] as const
const ArtifactRenderToolNames = ['produce_artifact'] as const
const MemoryRecallRenderToolNames = [
  'recall_memory',
  'browse_memory',
  'lookup_entity',
  'get_user_profile',
] as const
const GitCommitsRenderToolNames = ['get_git_commits'] as const
const SystemToolInstallToolNames = ['suggest_system_tool_install'] as const
const WidgetRenderToolNames = ['show_widget'] as const

const DirectFileReadActivityToolNames = ['git_diff'] as const
const DirectFileReadLegacyActivityToolNames = ['read_file'] as const
const MultiFileReadLegacyActivityToolNames = ['read_files'] as const
const SearchActivityToolNames = [
  'global_search',
  'velaros_workspace_list_files',
  'velaros_workspace_search',
] as const
const SearchLegacyActivityToolNames = [
  'analyze_symbol_impact',
  'find_files',
  'find_imports',
  'find_symbols',
  'find_references',
  'find_importers',
  'list_exports',
  'search_in_files',
] as const
const FileMoveLegacyActivityToolNames = ['move_file'] as const
const UserInputActivityToolNames = ['show_user_action_cards'] as const
const UserConfirmationActivityToolNames = ['request_confirmation'] as const
const VerificationCommandActivityToolNames = ['run_verification_plan'] as const

const ToolRenderToolNames = [
  ...FileChangeToolNames,
  ...CommandToolNames,
  ...WorkspacePrepareEditToolNames,
  ...PlanToolNames,
  ...SearchResultRenderToolNames,
  ...WebReadRenderToolNames,
  ...ArtifactRenderToolNames,
  ...MemoryRecallRenderToolNames,
  ...GitCommitsRenderToolNames,
  ...SystemToolInstallToolNames,
  ...WidgetRenderToolNames,
] as const

type FileChangeToolName = (typeof FileChangeToolNames)[number]
type CommandToolName = (typeof CommandToolNames)[number]
type ToolRenderToolName = (typeof ToolRenderToolNames)[number]

const FileChangeToolNameSet = new Set<string>(FileChangeToolNames)
const CommandToolNameSet = new Set<string>(CommandToolNames)
const DirectFileReadActivityToolNameSet = new Set<string>([
  ...DirectFileReadActivityToolNames,
  ...DirectFileReadLegacyActivityToolNames,
])
const MultiFileReadActivityToolNameSet = new Set<string>(MultiFileReadLegacyActivityToolNames)
const SearchActivityToolNameSet = new Set<string>([
  ...SearchActivityToolNames,
  ...SearchLegacyActivityToolNames,
])
const FileMoveLegacyActivityToolNameSet = new Set<string>(FileMoveLegacyActivityToolNames)
const UserInputActivityToolNameSet = new Set<string>(UserInputActivityToolNames)
const UserConfirmationActivityToolNameSet = new Set<string>(UserConfirmationActivityToolNames)
const VerificationCommandActivityToolNameSet = new Set<string>(VerificationCommandActivityToolNames)
const ToolRenderToolNameSet = new Set<string>(ToolRenderToolNames)

function isFileChangeToolName(toolName: string): toolName is FileChangeToolName {
  return FileChangeToolNameSet.has(toolName)
}

function isCommandToolName(toolName: string): toolName is CommandToolName {
  return CommandToolNameSet.has(toolName)
}

function isDirectFileReadActivityToolName(toolName: string): boolean {
  return DirectFileReadActivityToolNameSet.has(toolName)
}

function isMultiFileReadActivityToolName(toolName: string): boolean {
  return MultiFileReadActivityToolNameSet.has(toolName)
}

function isSearchActivityToolName(toolName: string): boolean {
  return SearchActivityToolNameSet.has(toolName)
}

function isFileMoveLegacyActivityToolName(toolName: string): boolean {
  return FileMoveLegacyActivityToolNameSet.has(toolName)
}

function isUserInputActivityToolName(toolName: string): boolean {
  return UserInputActivityToolNameSet.has(toolName)
}

function isUserConfirmationActivityToolName(toolName: string): boolean {
  return UserConfirmationActivityToolNameSet.has(toolName)
}

function isVerificationCommandActivityToolName(toolName: string): boolean {
  return VerificationCommandActivityToolNameSet.has(toolName)
}

function isToolRenderToolName(toolName: string): toolName is ToolRenderToolName {
  return ToolRenderToolNameSet.has(toolName)
}

export {
  ArtifactRenderToolNames,
  CommandToolNames,
  DirectFileReadActivityToolNames,
  DirectFileReadLegacyActivityToolNames,
  FileChangeToolNames,
  FileMoveLegacyActivityToolNames,
  GitCommitsRenderToolNames,
  isCommandToolName,
  isDirectFileReadActivityToolName,
  isFileChangeToolName,
  isFileMoveLegacyActivityToolName,
  isMultiFileReadActivityToolName,
  isSearchActivityToolName,
  isToolRenderToolName,
  isUserConfirmationActivityToolName,
  isUserInputActivityToolName,
  isVerificationCommandActivityToolName,
  MemoryRecallRenderToolNames,
  MultiFileReadLegacyActivityToolNames,
  PlanToolNames,
  SearchActivityToolNames,
  SearchLegacyActivityToolNames,
  SearchResultRenderToolNames,
  SystemToolInstallToolNames,
  ToolRenderToolNames,
  UserConfirmationActivityToolNames,
  UserInputActivityToolNames,
  VerificationCommandActivityToolNames,
  WebReadRenderToolNames,
  WidgetRenderToolNames,
  WorkspacePrepareEditToolNames,
}
export type { CommandToolName, FileChangeToolName, ToolRenderToolName }
