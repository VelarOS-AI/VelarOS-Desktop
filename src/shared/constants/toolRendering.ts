// 桌面端兼容出口；工具渲染语义的规范定义来自 @velaros/core/constants/toolMetadataCatalog。
import {
  getDedicatedToolRenderNames,
  getToolNamesByActivityKind,
  getToolNamesByRenderKind,
  hasDedicatedToolRender,
  hasToolActivityKind,
} from '@velaros/core/constants/toolMetadataCatalog'

const FileChangeToolNames = getToolNamesByActivityKind('file-change')
const CommandToolNames = getToolNamesByActivityKind('command')
const LegacyCommandActivityToolNames = ['run_command'] as const
const LegacyCommandActivityToolNameSet = new Set<string>(LegacyCommandActivityToolNames)
const DirectFileReadActivityToolNames = getToolNamesByActivityKind('direct-file-read')
const MultiFileReadLegacyActivityToolNames = getToolNamesByActivityKind('multi-file-read')
const SearchActivityToolNames = getToolNamesByActivityKind('search')
const FileMoveLegacyActivityToolNames = getToolNamesByActivityKind('file-move')
const UserInputActivityToolNames = getToolNamesByActivityKind('user-input')
const UserConfirmationActivityToolNames = getToolNamesByActivityKind('user-confirmation')
const VerificationCommandActivityToolNames = getToolNamesByActivityKind('verification-command')

const WorkspacePrepareEditToolNames = getToolNamesByRenderKind('edit-preview').filter(
  hasDedicatedToolRender
)
const PlanToolNames = getToolNamesByRenderKind('plan').filter(hasDedicatedToolRender)
const GoalToolNames = getToolNamesByRenderKind('goal').filter(hasDedicatedToolRender)
const SearchResultRenderToolNames = getToolNamesByRenderKind('search').filter(hasDedicatedToolRender)
const WebReadRenderToolNames = getToolNamesByRenderKind('browse-remote').filter(hasDedicatedToolRender)
const ArtifactRenderToolNames = getToolNamesByRenderKind('artifact').filter(hasDedicatedToolRender)
const MemoryRecallRenderToolNames = getToolNamesByRenderKind('memory').filter(hasDedicatedToolRender)
const GitCommitsRenderToolNames = getToolNamesByRenderKind('git').filter(hasDedicatedToolRender)
const SystemToolInstallToolNames = getToolNamesByRenderKind('install').filter(hasDedicatedToolRender)
const WidgetRenderToolNames = getToolNamesByRenderKind('widget').filter(hasDedicatedToolRender)

const DirectFileReadLegacyActivityToolNames = DirectFileReadActivityToolNames
const SearchLegacyActivityToolNames = SearchActivityToolNames
const ToolRenderToolNames = getDedicatedToolRenderNames()

type FileChangeToolName = (typeof FileChangeToolNames)[number]
type CommandToolName =
  | (typeof CommandToolNames)[number]
  | (typeof LegacyCommandActivityToolNames)[number]
type ToolRenderToolName = (typeof ToolRenderToolNames)[number]

function isFileChangeToolName(toolName: string): toolName is FileChangeToolName {
  return hasToolActivityKind(toolName, 'file-change')
}

function isCommandToolName(toolName: string): toolName is CommandToolName {
  return hasToolActivityKind(toolName, 'command') || LegacyCommandActivityToolNameSet.has(toolName)
}

function isDirectFileReadActivityToolName(toolName: string): boolean {
  return hasToolActivityKind(toolName, 'direct-file-read')
}

function isMultiFileReadActivityToolName(toolName: string): boolean {
  return hasToolActivityKind(toolName, 'multi-file-read')
}

function isSearchActivityToolName(toolName: string): boolean {
  return hasToolActivityKind(toolName, 'search')
}

function isFileMoveLegacyActivityToolName(toolName: string): boolean {
  return hasToolActivityKind(toolName, 'file-move')
}

function isUserInputActivityToolName(toolName: string): boolean {
  return hasToolActivityKind(toolName, 'user-input')
}

function isUserConfirmationActivityToolName(toolName: string): boolean {
  return hasToolActivityKind(toolName, 'user-confirmation')
}

function isVerificationCommandActivityToolName(toolName: string): boolean {
  return hasToolActivityKind(toolName, 'verification-command')
}

function isToolRenderToolName(toolName: string): toolName is ToolRenderToolName {
  return hasDedicatedToolRender(toolName)
}

export {
  ArtifactRenderToolNames,
  CommandToolNames,
  DirectFileReadActivityToolNames,
  DirectFileReadLegacyActivityToolNames,
  FileChangeToolNames,
  FileMoveLegacyActivityToolNames,
  GitCommitsRenderToolNames,
  GoalToolNames,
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
