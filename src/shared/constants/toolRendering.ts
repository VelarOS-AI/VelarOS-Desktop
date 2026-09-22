import { ProjectToolNames } from '@velaros-ai/project/contracts'
import { SystemToolNames } from '@velaros-ai/system/contracts'

/**
 * Desktop 专用的展示分组。
 *
 * 工具执行元数据归各注入能力所有；这些集合只回答渲染问题，因此不进入 Kernel。
 */
const FileChangeToolNames = [
  ProjectToolNames.file,
  ProjectToolNames.edit,
  ProjectToolNames.change,
  // 持久会话保留变更发生时的工具名称，历史卡片仍需按文件变更展示。
  'project:write',
  'project:rollback',
  SystemToolNames.write,
  SystemToolNames.edit,
] as const

const CommandToolNames = [ProjectToolNames.run, SystemToolNames.run] as const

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
