import { IpcChannel } from '@velaros/ipc'

const TOOL_RELATED_IPC_CHANNELS = new Set<string>([
  IpcChannel.Tool_GetOverview,
  IpcChannel.System_InstallTool,
  IpcChannel.Project_GetFileChangePreview,
  IpcChannel.Project_RollbackFileChange,
  IpcChannel.Project_RestoreFileChange,
])

export function isToolRelatedIpcChannel(channel: string): boolean {
  if (TOOL_RELATED_IPC_CHANNELS.has(channel)) return true
  return channel.startsWith('tool:')
}
