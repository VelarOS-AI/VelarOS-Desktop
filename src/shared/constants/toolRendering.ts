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

type FileChangeToolName = (typeof FileChangeToolNames)[number]
type CommandToolName = (typeof CommandToolNames)[number]

const FileChangeToolNameSet = new Set<string>(FileChangeToolNames)
const CommandToolNameSet = new Set<string>(CommandToolNames)

function isFileChangeToolName(toolName: string): toolName is FileChangeToolName {
  return FileChangeToolNameSet.has(toolName)
}

function isCommandToolName(toolName: string): toolName is CommandToolName {
  return CommandToolNameSet.has(toolName)
}

export { CommandToolNames, FileChangeToolNames, isCommandToolName, isFileChangeToolName }
export type { CommandToolName, FileChangeToolName }
