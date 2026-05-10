const FileChangeToolNames = [
  'write_file',
  'edit_file',
  'edit_symbol',
  'batch_edit',
  'replace_lines',
  'add_import',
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
