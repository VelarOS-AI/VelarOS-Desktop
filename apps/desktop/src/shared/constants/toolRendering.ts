import { WorkspaceKernelToolNames } from '@velaros-ai/workspace/contracts'

/**
 * Desktop 专用的展示分组。
 *
 * 工具执行元数据归各注入能力所有；这些集合只回答渲染问题，因此不进入 Kernel。
 */
const FileChangeToolNames = [
  WorkspaceKernelToolNames.edit,
  WorkspaceKernelToolNames.rollback,
  'edit',
  'write',
  'move_file',
  'search_replace_in_files',
  'rename_symbol',
] as const

const CommandToolNames = [
  'bash',
  WorkspaceKernelToolNames.runCommand,
  // 只用于渲染旧会话记录，不是当前注册能力。
  'run_command',
] as const

const FileChangeToolNameSet = new Set<string>(FileChangeToolNames)
const CommandToolNameSet = new Set<string>(CommandToolNames)

type FileChangeToolName = (typeof FileChangeToolNames)[number]
type CommandToolName = (typeof CommandToolNames)[number]

function isFileChangeToolName(toolName: string): toolName is FileChangeToolName {
  return FileChangeToolNameSet.has(toolName)
}

function isCommandToolName(toolName: string): toolName is CommandToolName {
  return CommandToolNameSet.has(toolName)
}

export { CommandToolNames, FileChangeToolNames, isCommandToolName, isFileChangeToolName }
export type { CommandToolName, FileChangeToolName }
